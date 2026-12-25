import { type BloodberryStateStore, type DeltaOp, getStoreEngineSync } from "@bloodberry/state-store";
import type { HeaderHash, StateRootHash } from "@typeberry/block";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { HashDictionary } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import { Blake2b, HASH_SIZE } from "@typeberry/hash";
import type { ServicesUpdate, State } from "@typeberry/state";
import {
  SerializedState,
  type SerializedStateBackend,
  StateEntries,
  StateEntryUpdateAction,
  type StateKey,
  serializeStateUpdate,
} from "@typeberry/state-merkleization";
import type { ValueHash } from "@typeberry/trie";
import { OK, Result } from "@typeberry/utils";
import type { SerializedStateDbBackend, ValuesDb } from "./leaf-db.js";
import type { InitStatesDb, StatesDb, StateUpdateError } from "./states.js";

/**
 * O(1)-constructed SerializedStateBackend backed by a Bloodberry CoW WASM snapshot.
 *
 * Unlike `LeafDb`, constructing this backend copies ZERO leaves and builds ZERO JS maps:
 * point lookups walk the flat binary trie in WASM linear memory in O(log N) (~14 hops),
 * and `getStateRoot()` hashes only newly copied path nodes in O(K log N).
 */
export class BloodberryLeafBackend implements SerializedStateDbBackend {
  constructor(
    public readonly store: BloodberryStateStore,
    public readonly snapId: number,
    public readonly valuesDb: ValuesDb,
  ) {}

  get(key: StateKey): BytesBlob | null {
    const res = this.store.get(this.snapId, key.raw);
    if (res.kind === "missing") {
      return null;
    }
    if (res.kind === "embedded") {
      return BytesBlob.blobFrom(res.value);
    }
    const vh: ValueHash = Bytes.fromBlob(res.valueHash, HASH_SIZE).asOpaque();
    return BytesBlob.blobFrom(this.valuesDb.get(vh));
  }

  getStateRoot(_blake2b?: Blake2b): StateRootHash {
    return Bytes.fromBlob(this.store.rootHash(this.snapId), HASH_SIZE).asOpaque();
  }

  intoStateEntries(): StateEntries {
    const rawLeaves = this.store.exportLeaves(this.snapId);
    const count = rawLeaves.length / 64;
    const entries: [StateKey, BytesBlob][] = new Array(count);
    for (let i = 0; i < count; i++) {
      const off = i * 64;
      const tag = rawLeaves[off];
      const key: StateKey = Bytes.fromBlob(rawLeaves.slice(off + 1, off + 32), 31).asOpaque();
      if ((tag & 0x40) !== 0) {
        const vh: ValueHash = Bytes.fromBlob(rawLeaves.slice(off + 32, off + 64), HASH_SIZE).asOpaque();
        entries[i] = [key, BytesBlob.blobFrom(this.valuesDb.get(vh))];
      } else {
        const len = tag & 0x3f;
        entries[i] = [key, BytesBlob.blobFrom(rawLeaves.slice(off + 32, off + 32 + len))];
      }
    }
    return StateEntries.fromEntriesUnsafe(entries);
  }
}

/**
 * Zero-dependency in-memory `StatesDb` backed by `@bloodberry/state-store` WASM.
 *
 * Works identically in browsers (light node) and Node.js:
 * - O(K log N) CoW block transitions (no O(N) `SortedSet` clone, no O(N) `TruncatedHashDictionary` rebuild)
 * - O(K log N) incremental StateRootHash
 * - Built-in WASM content-addressed value refcounting & zero-leak fork pruning
 */
export class BloodberrySerializedStates
  implements StatesDb<SerializedState<BloodberryLeafBackend>>, InitStatesDb<StateEntries>
{
  private readonly store: BloodberryStateStore;
  private readonly snaps: HashDictionary<HeaderHash, number> = HashDictionary.new();
  private readonly values: HashDictionary<ValueHash, Uint8Array> = HashDictionary.new();
  private readonly valuesDb: ValuesDb;

  static async new({ chainSpec }: { chainSpec: ChainSpec }) {
    const blake2b = await Blake2b.createHasher();
    return new BloodberrySerializedStates(chainSpec, blake2b);
  }

  static withHasher({ chainSpec, blake2b }: { chainSpec: ChainSpec; blake2b: Blake2b }) {
    return new BloodberrySerializedStates(chainSpec, blake2b);
  }

  private constructor(
    private readonly spec: ChainSpec,
    private readonly blake2b: Blake2b,
  ) {
    this.store = getStoreEngineSync().createStore();
    this.valuesDb = {
      get: (key: ValueHash) => {
        const val = this.values.get(key);
        if (val === undefined) {
          throw new Error(`Missing value at key: ${key}`);
        }
        return val;
      },
    };
  }

  async insertInitialState(headerHash: HeaderHash, entries: StateEntries): Promise<Result<OK, StateUpdateError>> {
    const rawEntries: [Uint8Array, Uint8Array][] = [];
    for (const [k, v] of entries) {
      rawEntries.push([k.raw, v.raw]);
    }
    const { snapId, inserted } = this.store.createInitial(rawEntries);
    for (let i = 0; i < inserted.length; i++) {
      const [vh, val] = inserted[i];
      this.values.set(Bytes.fromBlob(vh, HASH_SIZE).asOpaque(), val);
    }
    this.snaps.set(headerHash, snapId);
    return Result.ok(OK);
  }

  async getStateRoot(state: SerializedState<BloodberryLeafBackend>): Promise<StateRootHash> {
    return state.backend.getStateRoot();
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
    for (let i = 0; i < inserted.length; i++) {
      const [vh, val] = inserted[i];
      this.values.set(Bytes.fromBlob(vh, HASH_SIZE).asOpaque(), val);
    }

    state.updateBackend(new BloodberryLeafBackend(this.store, snapId, this.valuesDb));
    this.snaps.set(header, snapId);
    return Result.ok(OK);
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
    for (let i = 0; i < remove.length; i++) {
      this.values.delete(Bytes.fromBlob(remove[i], HASH_SIZE).asOpaque());
    }
  }

  markUnused(header: HeaderHash): void {
    const snapId = this.snaps.get(header);
    if (snapId !== undefined) {
      const remove = this.store.dropSnapshot(snapId, header.raw);
      for (let i = 0; i < remove.length; i++) {
        this.values.delete(Bytes.fromBlob(remove[i], HASH_SIZE).asOpaque());
      }
      this.snaps.delete(header);
    }
  }

  stats() {
    return this.store.stats();
  }

  async close() {
    this.store.dispose();
  }
}
