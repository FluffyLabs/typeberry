import type { HeaderHash, StateRootHash } from "@typeberry/block";
import type { BytesBlob } from "@typeberry/bytes";
import { HashDictionary, SortedSet } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import { Blake2b, type LeafNode, leafComparator, type ValueHash } from "@typeberry/crypto";
import {
  SerializedState,
  type StateEntries,
  StateEntryUpdateAction,
  serializeStateUpdate,
} from "@typeberry/state/merkleization/index.js";
import type { State } from "@typeberry/state/state.js";
import type { ServicesUpdate } from "@typeberry/state/state-update.js";
import { OK, Result } from "@typeberry/utils";
import { LeafDb, type ValuesDb } from "./leaf-db.js";
import { updateLeafs } from "./leaf-db-update.js";
import type { InitStatesDb, StatesDb, StateUpdateError } from "./states.js";
import { ValueRefs } from "./value-refs.js";

/** Abstract serialized-states db. */
export type SerializedStatesDb = StatesDb<SerializedState<LeafDb>> & InitStatesDb<StateEntries>;

/** Backing store for content-addressed leaf values shared across states. */
export interface ValuesStore extends ValuesDb {
  insertBatch(values: [ValueHash, BytesBlob][]): Promise<Result<OK, StateUpdateError>>;
  removeValues(hashes: ValueHash[]): void;
  diskSizeInBytes?(): number | null;
  close(): Promise<void>;
}

class InMemoryValuesStore implements ValuesStore {
  private readonly data: HashDictionary<ValueHash, BytesBlob> = HashDictionary.new();

  get(key: ValueHash): Uint8Array {
    const val = this.data.get(key);
    if (val === undefined) {
      throw new Error(`Missing value at key: ${key}`);
    }
    return val.raw;
  }

  async insertBatch(values: [ValueHash, BytesBlob][]): Promise<Result<OK, StateUpdateError>> {
    for (const [hash, val] of values) {
      this.data.set(hash, val);
    }
    return Result.ok(OK);
  }

  removeValues(hashes: ValueHash[]): void {
    for (const hash of hashes) {
      this.data.delete(hash);
    }
  }

  async close(): Promise<void> {}
}

/**
 * Serialized-states db keeping leaf sets in memory and delegating large values
 * to a pluggable {@link ValuesStore} (in-memory by default, or fjall for hybrid mode).
 */
export class InMemorySerializedStates implements StatesDb<SerializedState<LeafDb>>, InitStatesDb<StateEntries> {
  private readonly db: HashDictionary<HeaderHash, SortedSet<LeafNode>> = HashDictionary.new();
  private readonly refs = new ValueRefs();

  static async new({ chainSpec, valuesStore }: { chainSpec: ChainSpec; valuesStore?: ValuesStore }) {
    const blake2b = await Blake2b.createHasher();
    return new InMemorySerializedStates(chainSpec, blake2b, valuesStore);
  }

  static withHasher({
    chainSpec,
    blake2b,
    valuesStore,
  }: {
    chainSpec: ChainSpec;
    blake2b: Blake2b;
    valuesStore?: ValuesStore;
  }) {
    return new InMemorySerializedStates(chainSpec, blake2b, valuesStore);
  }

  private constructor(
    private readonly spec: ChainSpec,
    private readonly blake2b: Blake2b,
    private readonly valuesStore: ValuesStore = new InMemoryValuesStore(),
  ) {}

  async insertInitialState(headerHash: HeaderHash, entries: StateEntries): Promise<Result<OK, StateUpdateError>> {
    const { values, leafs } = updateLeafs(
      SortedSet.fromArray(leafComparator, []),
      this.blake2b,
      Array.from(entries, (x) => [StateEntryUpdateAction.Insert, x[0], x[1]]),
    );

    const res = await this.valuesStore.insertBatch(values);
    if (res.isError) {
      return res;
    }

    this.db.set(headerHash, leafs);
    this.refs.onInitial(values.map((v) => v[0]));
    return Result.ok(OK);
  }

  async getStateRoot(state: SerializedState<LeafDb>): Promise<StateRootHash> {
    return state.backend.getStateRoot(this.blake2b);
  }

  async updateAndSetState(
    header: HeaderHash,
    state: SerializedState<LeafDb>,
    update: Partial<State & ServicesUpdate>,
  ): Promise<Result<OK, StateUpdateError>> {
    const blake2b = this.blake2b;
    const updatedValues = serializeStateUpdate(this.spec, blake2b, update);
    const newLeafs = SortedSet.fromSortedArray(leafComparator, state.backend.leafs.array);
    const { values, removed, leafs } = updateLeafs(newLeafs, blake2b, updatedValues);

    const res = await this.valuesStore.insertBatch(values);
    if (res.isError) {
      return res;
    }

    state.updateBackend(LeafDb.fromLeaves(leafs, this.valuesStore));
    this.db.set(header, leafs);
    this.refs.onImport(header, { inserted: values.map((v) => v[0]), removed });

    return Result.ok(OK);
  }

  getState(header: HeaderHash): SerializedState<LeafDb> | null {
    const leafs = this.db.get(header);
    if (leafs === undefined) {
      return null;
    }
    return SerializedState.new(this.spec, this.blake2b, LeafDb.fromLeaves(leafs, this.valuesStore));
  }

  commitFinalized(headers: HeaderHash[]): void {
    const removable = this.refs.commitFinalized(headers);
    if (removable.length > 0) {
      this.valuesStore.removeValues(removable);
    }
  }

  markUnused(header: HeaderHash): void {
    const removable = this.refs.releaseUnfinalized(header);
    if (removable.length > 0) {
      this.valuesStore.removeValues(removable);
    }
    this.db.delete(header);
  }

  diskSizeInBytes(): number | null {
    return this.valuesStore.diskSizeInBytes?.() ?? null;
  }

  async close() {
    await this.valuesStore.close();
  }
}
