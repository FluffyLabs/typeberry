import assert from "node:assert";
import * as fs from "node:fs";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import { type HeaderHash, tryAsServiceId } from "@typeberry/block";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { tinyChainSpec } from "@typeberry/config";
import { BloodberrySerializedStates, InMemorySerializedStates } from "@typeberry/database";
import { Blake2b, HASH_SIZE } from "@typeberry/hash";
import { InMemoryState, StorageItem, type StorageKey, UpdateStorage } from "@typeberry/state";
import { testState } from "@typeberry/state/test.utils.js";
import { StateEntries, type StateKey } from "@typeberry/state-merkleization";
import { asOpaqueType, deepEqual, OK, Result } from "@typeberry/utils";
import { BloodberryHybridStates } from "./bloodberry-hybrid-states.js";
import { FjallValuesSession, HybridSerializedStates } from "./hybrid-states.js";

let blake2b: Blake2b;
before(async () => {
  blake2b = await Blake2b.createHasher();
});

function createTempDir(suffix = "bb-hybrid"): string {
  return fs.mkdtempSync(`typeberry-${suffix}`);
}

describe("Bloodberry CoW state storage (in-memory & Fjall hybrid)", () => {
  const spec = tinyChainSpec;
  const h0: HeaderHash = Bytes.fill(HASH_SIZE, 0).asOpaque();
  const h1: HeaderHash = Bytes.fill(HASH_SIZE, 1).asOpaque();
  const h2: HeaderHash = Bytes.fill(HASH_SIZE, 2).asOpaque();
  const hFork: HeaderHash = Bytes.fill(HASH_SIZE, 99).asOpaque();
  let dbPath = "";

  beforeEach(() => {
    dbPath = createTempDir();
  });
  afterEach(() => {
    fs.rmSync(dbPath, { recursive: true });
  });

  it("matches InMemorySerializedStates and HybridSerializedStates across forks, finality, and pruning", async () => {
    const initial = testState();
    const initEntries = StateEntries.serializeInMemory(spec, blake2b, initial);
    const serviceId = tryAsServiceId(0);

    const jsMem = InMemorySerializedStates.withHasher({ chainSpec: spec, blake2b });
    const bbMem = BloodberrySerializedStates.withHasher({ chainSpec: spec, blake2b });
    const fjallOrig = await HybridSerializedStates.new({ spec, blake2b, dbPath: `${dbPath}/orig`, ephemeral: true });
    const bbFjall = await BloodberryHybridStates.new({ spec, blake2b, dbPath: `${dbPath}/bb`, ephemeral: true });

    try {
      for (const db of [jsMem, bbMem, fjallOrig, bbFjall]) {
        deepEqual(await db.insertInitialState(h0, initEntries), Result.ok(OK));
      }

      const mkUpdate = (tag: string, len: number) => ({
        storage: new Map([
          [
            serviceId,
            [
              UpdateStorage.set({
                storage: StorageItem.create({
                  key: asOpaqueType(BytesBlob.blobFromString(`k-${tag}`)),
                  value: BytesBlob.blobFromString(tag.repeat(len)),
                }),
              }),
            ],
          ],
        ]),
      });

      // Block 1 (embedded + large external value)
      const u1 = mkUpdate("a", 80);
      const u2 = mkUpdate("b", 120);
      const uFork = mkUpdate("f", 150);

      const roots: string[] = [];
      async function runScenario<T extends { getStateRoot(s: never): Promise<unknown>; getState(h: HeaderHash): unknown; updateAndSetState(h: HeaderHash, s: never, u: unknown): Promise<unknown>; commitFinalized(hs: HeaderHash[]): void; markUnused(h: HeaderHash): void }>(db: T) {
        const s0 = db.getState(h0);
        assert.ok(s0 !== null);
        const r0 = await db.getStateRoot(s0 as never);

        deepEqual(await db.updateAndSetState(h1, s0 as never, u1), Result.ok(OK));
        const s1 = db.getState(h1);
        assert.ok(s1 !== null);
        const r1 = await db.getStateRoot(s1 as never);

        // Fork from h1
        const s1Copy = db.getState(h1);
        assert.ok(s1Copy !== null);
        deepEqual(await db.updateAndSetState(hFork, s1Copy as never, uFork), Result.ok(OK));
        const sFork = db.getState(hFork);
        assert.ok(sFork !== null);
        const rFork = await db.getStateRoot(sFork as never);

        // Continue canonical chain h1 -> h2
        deepEqual(await db.updateAndSetState(h2, s1 as never, u2), Result.ok(OK));
        const s2 = db.getState(h2);
        assert.ok(s2 !== null);
        const r2 = await db.getStateRoot(s2 as never);

        // Finalize h1, h2 and prune h0 & dead fork hFork
        db.commitFinalized([h1, h2]);
        db.markUnused(h0);
        db.markUnused(h1);
        db.markUnused(hFork);

        // Surviving state h2 still produces identical root and full state entries
        const s2After = db.getState(h2);
        assert.ok(s2After !== null);
        const r2After = await db.getStateRoot(s2After as never);
        assert.strictEqual(`${r2After}`, `${r2}`);

        roots.push([`${r0}`, `${r1}`, `${rFork}`, `${r2}`].join("|"));
      }
      for (const db of [jsMem, bbMem, fjallOrig, bbFjall]) {
        await runScenario(db);
      }

      // All 4 backends must agree on every single root hash byte-for-byte!
      assert.strictEqual(roots[1], roots[0], "BloodberrySerializedStates root mismatch");
      assert.strictEqual(roots[2], roots[0], "HybridSerializedStates root mismatch");
      assert.strictEqual(roots[3], roots[0], "BloodberryHybridStates root mismatch");

      // Verify zero leaked snapshots after dropping h2
      bbMem.markUnused(h2);
      bbFjall.markUnused(h2);
      assert.strictEqual(bbMem.stats().liveNodes, 0);
      assert.strictEqual(bbFjall.stats().liveNodes, 0);
    } finally {
      await jsMem.close();
      await bbMem.close();
      await fjallOrig.close();
      await bbFjall.close();
    }
  });

  it("reuses a shared FjallValuesSession across resets", async () => {
    const session = await FjallValuesSession.open(dbPath, { ephemeral: true });
    try {
      const big = BytesBlob.blobFromString("z".repeat(120));
      const key: StateKey = Bytes.fill(31, 7).asOpaque();
      const entries = StateEntries.fromEntriesUnsafe([[key, big]]);

      const first = BloodberryHybridStates.fromSession(spec, blake2b, session);
      deepEqual(await first.insertInitialState(h0, entries), Result.ok(OK));
      await first.close();

      const second = BloodberryHybridStates.fromSession(spec, blake2b, session);
      assert.strictEqual(second.getState(h0), null);
      deepEqual(await second.insertInitialState(h0, entries), Result.ok(OK));
      const state = second.getState(h0);
      assert.ok(state !== null);
      assert.strictEqual(`${state.backend.get(key)}`, `${big}`);
      await second.close();
    } finally {
      await session.close();
    }
  });
});
