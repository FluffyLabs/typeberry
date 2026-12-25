import { type BloodberryStateStore, type DeltaOp, getStoreEngineSync } from "@bloodberry/state-store";
import type { HeaderHash, StateRootHash } from "@typeberry/block";
import { HashDictionary } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import {
  BloodberryLeafBackend,
  type InitStatesDb,
  type StatesDb,
  StateUpdateError,
  type ValuesDb,
} from "@typeberry/database";
import type { Blake2b } from "@typeberry/hash";
import { Logger } from "@typeberry/logger";
import type { ServicesUpdate, State } from "@typeberry/state";
import {
  SerializedState,
  type StateEntries,
  StateEntryUpdateAction,
  serializeStateUpdate,
} from "@typeberry/state-merkleization";
import type { ValueHash } from "@typeberry/trie";
import { OK, Result } from "@typeberry/utils";
import { FjallValuesSession } from "./hybrid-states.js";
import { type FjallRoot, type FjallRootOptions, type Partition, toUint8Array } from "./root.js";

const logger = Logger.new(import.meta.filename, "db");

/**
 * Hybrid full-node `StatesDb`:
 * - **Middle persistence layer**: `@bloodberry/state-store` zero-import Blood->WASM engine
 *   (CoW path-copying binary Merkle trie, O(1) snapshots/forks, O(log N) point lookups,
 *   built-in content-addressed value refcounting).
 * - **Disk KV layer**: Fjall LSM-tree `values` partition (content-addressed `ValueHash -> Uint8Array`),
 *   flushed in one batch per block.
 */
export class BloodberryHybridStates
  implements StatesDb<SerializedState<BloodberryLeafBackend>>, InitStatesDb<StateEntries>
{
  static async new({
    spec,
    blake2b,
    dbPath,
    ephemeral,
    cacheSizeBytes,
  }: {
    spec: ChainSpec;
    blake2b: Blake2b;
    dbPath: string;
    ephemeral?: boolean;
    cacheSizeBytes?: number;
  }): Promise<BloodberryHybridStates> {
    const session = await FjallValuesSession.open(dbPath, { ephemeral, cacheSizeBytes });
    return new BloodberryHybridStates(spec, blake2b, session, true);
  }

  static async fromRoot(spec: ChainSpec, blake2b: Blake2b, root: FjallRoot): Promise<BloodberryHybridStates> {
    const session = await FjallValuesSession.fromRoot(root);
    return new BloodberryHybridStates(spec, blake2b, session, true);
  }

  static fromSession(spec: ChainSpec, blake2b: Blake2b, session: FjallValuesSession): BloodberryHybridStates {
    return new BloodberryHybridStates(spec, blake2b, session, false);
  }

  private readonly store: BloodberryStateStore;
  private readonly snaps: HashDictionary<HeaderHash, number> = HashDictionary.new();
  private readonly values: Partition;
  private readonly valuesDb: ValuesDb;
  private pendingCleanup: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly spec: ChainSpec,
    private readonly blake2b: Blake2b,
    private readonly session: FjallValuesSession,
    private readonly ownsSession: boolean,
  ) {
    this.store = getStoreEngineSync().createStore();
    this.values = session.values;
    this.valuesDb = { get: (key: ValueHash) => this.readValue(key) };
  }

  async insertInitialState(headerHash: HeaderHash, entries: StateEntries): Promise<Result<OK, StateUpdateError>> {
    const rawEntries: [Uint8Array, Uint8Array][] = [];
    for (const [k, v] of entries) {
      rawEntries.push([k.raw, v.raw]);
    }
    const { snapId, inserted } = this.store.createInitial(rawEntries);
    const res = await this.writeValues(inserted);
    if (res.isError) {
      this.store.dropSnapshot(snapId);
      return res;
    }
    this.snaps.set(headerHash, snapId);
    return Result.ok(OK);
  }

  async updateAndSetState(
    header: HeaderHash,
    state: SerializedState<BloodberryLeafBackend>,
    update: Partial<State & ServicesUpdate>,
  ): Promise<Result<OK, StateUpdateError>> {
    const updatedValues = serializeStateUpdate(this.spec, this.blake2b, update);
    const ops: DeltaOp[] = [];
    for (const [action, key, value] of updatedValues) {
      ops.push(
        action === StateEntryUpdateAction.Insert
          ? { kind: "insert", key: key.raw, value: value.raw }
          : { kind: "remove", key: key.raw },
      );
    }

    const { snapId, inserted } = this.store.applyDelta(state.backend.snapId, header.raw, ops);
    const res = await this.writeValues(inserted);
    if (res.isError) {
      this.store.dropSnapshot(snapId, header.raw);
      return res;
    }

    state.updateBackend(new BloodberryLeafBackend(this.store, snapId, this.valuesDb));
    this.snaps.set(header, snapId);
    return Result.ok(OK);
  }

  async getStateRoot(state: SerializedState<BloodberryLeafBackend>): Promise<StateRootHash> {
    return state.backend.getStateRoot();
  }

  getState(header: HeaderHash): SerializedState<BloodberryLeafBackend> | null {
    const snapId = this.snaps.get(header);
    if (snapId === undefined) {
      return null;
    }
    return SerializedState.new(this.spec, this.blake2b, new BloodberryLeafBackend(this.store, snapId, this.valuesDb));
  }

  commitFinalized(headers: HeaderHash[]): void {
    const remove = this.store.commitFinalized(headers.map((h) => h.raw));
    this.enqueueRemovals(remove);
  }

  markUnused(header: HeaderHash): void {
    const snapId = this.snaps.get(header);
    if (snapId !== undefined) {
      const remove = this.store.dropSnapshot(snapId, header.raw);
      this.snaps.delete(header);
      this.enqueueRemovals(remove);
    }
  }

  diskSizeInBytes(): number | null {
    return this.session.sizeInBytes();
  }

  stats() {
    return this.store.stats();
  }

  async close() {
    await this.pendingCleanup;
    this.store.dispose();
    if (this.ownsSession) {
      await this.session.close();
    }
  }

  private enqueueRemovals(removeHashes: Uint8Array[]): void {
    if (removeHashes.length === 0) {
      return;
    }
    this.pendingCleanup = this.pendingCleanup
      .then(() => Promise.all(removeHashes.map((h) => this.values.remove(h))))
      .catch((e) => {
        logger.error`Failed to remove unreferenced values: ${e}`;
      });
  }

  private async writeValues(values: Array<[Uint8Array, Uint8Array]>): Promise<Result<OK, StateUpdateError>> {
    if (values.length === 0) {
      return Result.ok(OK);
    }
    try {
      await this.pendingCleanup;
      const entries = values.map(([key, value]) => ({ key, value }));
      await this.values.insertBatch(entries);
      await this.session.persist();
    } catch (e) {
      logger.error`${e}`;
      return Result.error(StateUpdateError.Commit, () => `Failed to commit values: ${e}`);
    }
    return Result.ok(OK);
  }

  private readValue(key: ValueHash): Uint8Array {
    const val = toUint8Array(this.values.get(key.raw));
    if (val === null) {
      throw new Error(`Missing value at key: ${key}`);
    }
    return val;
  }
}
