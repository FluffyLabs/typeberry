// Head-to-head Typeberry StatesDb benchmark:
// Compares InMemorySerializedStates, HybridSerializedStates (Fjall),
// BloodberrySerializedStates (WASM CoW), and BloodberryHybridStates (WASM CoW + Fjall)
// on realistic 2,000-leaf and 10,000-leaf JAM block import + fork + root + lookup + finality + prune workloads.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import { type HeaderHash, tryAsServiceId } from "@typeberry/block";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { tinyChainSpec } from "@typeberry/config";
import * as dbPkg from "@typeberry/database";
import * as fjallPkg from "@typeberry/database-fjall";
import { Blake2b, HASH_SIZE } from "@typeberry/hash";
import { StorageItem, type StorageKey, UpdateStorage } from "@typeberry/state";
import { StateEntries, type StateKey } from "@typeberry/state-merkleization";
import { asOpaqueType } from "@typeberry/utils";

function makeRng(seed: number) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= (s << 13) >>> 0;
    s ^= s >>> 17;
    s ^= (s << 5) >>> 0;
    return s >>> 0;
  };
}

function randBytes(rng: () => number, len: number): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = rng() & 0xff;
  return out;
}

const spec = tinyChainSpec;
const blake2b = await Blake2b.createHasher();
const serviceId = tryAsServiceId(0);

function buildWorkload(numInitialLeaves: number, numBlocks: number, updatesPerBlock: number) {
  const rng = makeRng(0x51a7e001 + numInitialLeaves);
  const initList: [StateKey, BytesBlob][] = [];
  const initKeys: StateKey[] = [];
  for (let i = 0; i < numInitialLeaves; i++) {
    const k: StateKey = Bytes.fromBlob(randBytes(rng, 31), 31).asOpaque();
    // Mix of embedded (<=32B) and external (256B-1536B) values
    const vLen = i % 10 < 7 ? 8 + (rng() % 25) : 256 + (rng() % 1280);
    initKeys.push(k);
    initList.push([k, BytesBlob.blobFrom(randBytes(rng, vLen))]);
  }
  const initEntries = StateEntries.fromEntriesUnsafe(initList);
  const h0: HeaderHash = Bytes.fromBlob(randBytes(rng, HASH_SIZE), HASH_SIZE).asOpaque();

  // Pre-build realistic service storage keys & per-block ServicesUpdate batches
  const storageKeys: StorageKey[] = Array.from({ length: 256 }, (_, i) =>
    asOpaqueType(BytesBlob.blobFrom(randBytes(rng, 16 + (i % 16)))),
  );
  const blocks = [];
  for (let b = 0; b < numBlocks; b++) {
    const hdr: HeaderHash = Bytes.fromBlob(randBytes(rng, HASH_SIZE), HASH_SIZE).asOpaque();
    const items = [];
    for (let k = 0; k < updatesPerBlock; k++) {
      const sk = storageKeys[rng() % storageKeys.length];
      const roll = rng() % 10;
      if (roll === 0) {
        items.push(UpdateStorage.remove({ key: sk }));
      } else {
        const vLen = roll < 7 ? 12 + (rng() % 21) : 256 + (rng() % 1280);
        items.push(
          UpdateStorage.set({
            storage: StorageItem.create({ key: sk, value: BytesBlob.blobFrom(randBytes(rng, vLen)) }),
          }),
        );
      }
    }
    const lookupKeys = Array.from({ length: 50 }, () => initKeys[rng() % numInitialLeaves]);
    blocks.push({
      hdr,
      update: { storage: new Map([[serviceId, items]]) },
      lookupKeys,
      isFork: b % 5 === 2,
    });
  }
  return { h0, initEntries, blocks };
}

async function benchDb(
  label: string,
  createDb: () => Promise<any>,
  workload: ReturnType<typeof buildWorkload>,
) {
  const db = await createDb();
  try {
    const tInit0 = performance.now();
    await db.insertInitialState(workload.h0, workload.initEntries);
    const s0 = db.getState(workload.h0);
    const root0 = await db.getStateRoot(s0);
    const initMs = performance.now() - tInit0;

    let tip = workload.h0;
    const unfin: HeaderHash[] = [];
    const forks: HeaderHash[] = [];
    const oldFin: HeaderHash[] = [workload.h0];

    let updateMs = 0;
    let rootMs = 0;
    let getStateMs = 0;
    let lookupMs = 0;
    let finMs = 0;
    let lastRoot = `${root0}`;
    let hits = 0;

    const tStart = performance.now();
    for (let i = 0; i < workload.blocks.length; i++) {
      const blk = workload.blocks[i];
      const parentHdr = blk.isFork && unfin.length > 0 ? unfin[unfin.length - 1] : tip;

      const t0 = performance.now();
      const st = db.getState(parentHdr);
      const t1 = performance.now();
      getStateMs += t1 - t0;

      await db.updateAndSetState(blk.hdr, st, blk.update);
      const t2 = performance.now();
      updateMs += t2 - t1;

      const r = await db.getStateRoot(st);
      lastRoot = `${r}`;
      const t3 = performance.now();
      rootMs += t3 - t2;

      for (let q = 0; q < blk.lookupKeys.length; q++) {
        if (st.backend.get(blk.lookupKeys[q]) !== null) hits++;
      }
      const t4 = performance.now();
      lookupMs += t4 - t3;

      if (blk.isFork) {
        forks.push(blk.hdr);
      } else {
        tip = blk.hdr;
        unfin.push(blk.hdr);
      }

      if (unfin.length >= 6) {
        const tf0 = performance.now();
        const toFin = unfin.splice(0, 3);
        db.commitFinalized(toFin);
        while (oldFin.length > 0) db.markUnused(oldFin.shift()!);
        for (let j = 0; j < toFin.length - 1; j++) db.markUnused(toFin[j]);
        oldFin.push(toFin[toFin.length - 1]);
        while (forks.length > 0) db.markUnused(forks.pop()!);
        finMs += performance.now() - tf0;
      }
    }
    const totalMs = performance.now() - tStart;
    console.log(
      `${label.padEnd(36)} | init=${initMs.toFixed(1).padStart(6)} ms | 100 blks=${totalMs.toFixed(1).padStart(7)} ms (${(totalMs / 100).toFixed(3)} ms/blk) | getState=${getStateMs.toFixed(1)} update=${updateMs.toFixed(1)} root=${rootMs.toFixed(1)} gets=${lookupMs.toFixed(1)} fin=${finMs.toFixed(1)} | root=${lastRoot.slice(0, 14)} hits=${hits}`,
    );
    return { totalMs, lastRoot };
  } finally {
    await db.close();
  }
}

const mode = process.argv[2] || "bloodberry";
for (const numLeaves of [2000, 10000, 50000]) {
  console.log(`\n=== [${mode}] N=${numLeaves} initial leaves, 100 blocks x 32 storage updates (20% forks, finality, prune, root, 50 gets/blk) ===`);
  const wl = buildWorkload(numLeaves, 100, 32);

  let r1: { totalMs: number; lastRoot: string } | null = null;
  if (numLeaves <= 10000) {
    r1 = await benchDb(
      `InMemorySerializedStates (${mode === "upstream" ? "JS" : "bb-trie"})`,
      async () => dbPkg.InMemorySerializedStates.withHasher({ chainSpec: spec, blake2b }),
      wl,
    );
  }

  let r2: { totalMs: number; lastRoot: string } | null = null;
  if ("BloodberrySerializedStates" in dbPkg) {
    r2 = await benchDb(
      "BloodberrySerializedStates (WASM)",
      async () => (dbPkg as any).BloodberrySerializedStates.withHasher({ chainSpec: spec, blake2b }),
      wl,
    );
    if (r1 && r2.lastRoot !== r1.lastRoot) throw new Error(`Root mismatch: ${r2.lastRoot} vs ${r1.lastRoot}`);
  }

  if (numLeaves <= 10000) {
    const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), "tb-fjall-orig-"));
    try {
      const r3 = await benchDb(
        `HybridSerializedStates+Fjall (${mode === "upstream" ? "JS" : "bb-trie"})`,
        async () =>
          fjallPkg.HybridSerializedStates.new({ spec, blake2b, dbPath: tmp1, ephemeral: true }),
        wl,
      );
      if (r1 && r3.lastRoot !== r1.lastRoot) throw new Error(`Root mismatch: ${r3.lastRoot} vs ${r1.lastRoot}`);
    } finally {
      fs.rmSync(tmp1, { recursive: true, force: true });
    }
  }

  if ("BloodberryHybridStates" in fjallPkg) {
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "tb-fjall-bb-"));
    try {
      const r4 = await benchDb(
        "BloodberryHybridStates+Fjall (WASM)",
        async () =>
          (fjallPkg as any).BloodberryHybridStates.new({ spec, blake2b, dbPath: tmp2, ephemeral: true }),
        wl,
      );
      if (r2 && r4.lastRoot !== r2.lastRoot) throw new Error(`Root mismatch: ${r4.lastRoot} vs ${r2.lastRoot}`);
    } finally {
      fs.rmSync(tmp2, { recursive: true, force: true });
    }
  }
}
