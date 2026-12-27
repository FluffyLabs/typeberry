import { getCodecEngineSync } from "@bloodberry/codec";
import type { StateRootHash } from "@typeberry/block";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { codec, Encoder } from "@typeberry/codec";
import { TruncatedHashDictionary } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import { type Blake2b, HASH_SIZE, TRUNCATED_HASH_SIZE, type TruncatedHash } from "@typeberry/hash";
import type { InMemoryState } from "@typeberry/state";
import { getTrieEngineSync, type IncrementalStateTrie, type TrieBatchOp } from "@typeberry/trie";
import { assertNever, TEST_COMPARE_USING } from "@typeberry/utils";
import type { StateKey } from "./keys.js";
import { type StateCodec, serialize } from "./serialize.js";
import { type StateEntryUpdate, StateEntryUpdateAction } from "./serialize-state-update.js";

const TYPICAL_STATE_ITEMS = 50;
const TYPICAL_STATE_ITEM_LEN = 50;

const stateEntriesSequenceCodec = codec.sequenceVarLen(codec.pair(codec.bytes(TRUNCATED_HASH_SIZE), codec.blob));
/**
 * Full, in-memory state represented as serialized entries dictionary.
 *
 * State entries may be wrapped into `SerializedState` to access the contained values.
 */
export class StateEntries {
  static Codec = codec.custom<StateEntries>(
    {
      name: "StateEntries",
      sizeHint: {
        isExact: false,
        bytes: TYPICAL_STATE_ITEMS * (HASH_SIZE + TYPICAL_STATE_ITEM_LEN),
      },
    },
    (e, v) => {
      const pairs: [Uint8Array, Uint8Array][] = [];
      for (const [k, val] of v.dictionary) {
        pairs.push([k.raw, val.raw]);
      }
      const encoded = getCodecEngineSync().encodeStateEntries(pairs);
      e.bytes(Bytes.fromBlob(encoded, encoded.length));
    },
    (d) => {
      const start = d.bytesRead();
      const rem = d.source.subarray(start);
      try {
        const idx = getCodecEngineSync().indexStateEntries(rem);
        const entries = new Array<[TruncatedHash, BytesBlob]>(idx.count);
        for (let i = 0; i < idx.count; i += 1) {
          const base = i * 3;
          const kOff = idx.triples[base];
          const vOff = idx.triples[base + 1];
          const vLen = idx.triples[base + 2];
          entries[i] = [
            Bytes.fromBlob(rem.subarray(kOff, kOff + TRUNCATED_HASH_SIZE), TRUNCATED_HASH_SIZE),
            BytesBlob.blobFrom(rem.subarray(vOff, vOff + vLen)),
          ];
        }
        d.skip(idx.consumed);
        return StateEntries.fromEntriesUnsafe(entries);
      } catch {
        d.resetTo(start);
        return StateEntries.fromEntriesUnsafe(stateEntriesSequenceCodec.decode(d));
      }
    },
    (s) => stateEntriesSequenceCodec.skip(s),
  );

  /** Turn in-memory state into it's serialized form. */
  static serializeInMemory(spec: ChainSpec, blake2b: Blake2b, state: InMemoryState) {
    return new StateEntries(convertInMemoryStateToDictionary(spec, blake2b, state));
  }

  /**
   * Wrap a collection of truncated state entries and treat it as state.
   *
   * NOTE: There is no verification happening, so the state may be
   * incomplete. Use only if you are sure this is all the entries needed.
   */
  static fromDictionaryUnsafe(data: TruncatedHashDictionary<StateKey, BytesBlob>): StateEntries {
    return new StateEntries(data);
  }

  /**
   * Create a new serialized state from a collection of existing entries.
   *
   * NOTE: There is no verification happening, so the state may be
   * incomplete. Use only if you are sure this is all the entries needed.
   */
  static fromEntriesUnsafe(
    entries: Iterable<[StateKey | TruncatedHash, BytesBlob] | readonly [StateKey | TruncatedHash, BytesBlob]>,
  ) {
    return new StateEntries(TruncatedHashDictionary.fromEntries(entries));
  }

  private wasmTrie: IncrementalStateTrie | null = null;
  private cachedRootHash: StateRootHash | null = null;
  private rootComputedCount = 0;

  private constructor(private readonly dictionary: TruncatedHashDictionary<StateKey, BytesBlob>) {}

  /** When comparing, we can safely ignore `trieCache` and just use entries. */
  [TEST_COMPARE_USING]() {
    return Object.fromEntries(this.dictionary);
  }

  /** Iterator over entries */
  entries(): Generator<[TruncatedHash, BytesBlob]> {
    return this.dictionary.entries();
  }

  /** Iterator over entries keys */
  *keys(): Generator<TruncatedHash> {
    yield* this.dictionary.keys();
  }

  /** Iterator over entries values */
  *values(): Generator<BytesBlob> {
    yield* this.dictionary.values();
  }

  /** Dump state entries to JSON string (format compatible with stf vectors). */
  toString() {
    return JSON.stringify(
      Array.from(this.entries()).map(([key, value]) => ({
        key,
        value,
      })),
      null,
      2,
    );
  }

  [Symbol.iterator]() {
    return this.dictionary[Symbol.iterator]();
  }

  /** Retrieve value of some serialized key (if present). */
  get(key: StateKey): BytesBlob | null {
    return this.dictionary.get(key) ?? null;
  }

  /** Modify underlying entries dictionary with given update. */
  applyUpdate(stateEntriesUpdate: Iterable<StateEntryUpdate>) {
    this.cachedRootHash = null;
    const ops: TrieBatchOp[] | null = this.wasmTrie !== null ? [] : null;
    for (const [action, key, value] of stateEntriesUpdate) {
      if (action === StateEntryUpdateAction.Insert) {
        this.dictionary.set(key, value);
        if (ops !== null) {
          ops.push({ op: 1, key: key.raw, value: value.raw });
        }
      } else if (action === StateEntryUpdateAction.Remove) {
        this.dictionary.delete(key);
        if (ops !== null) {
          ops.push({ op: 0, key: key.raw });
        }
      } else {
        assertNever(action);
      }
    }
    if (this.wasmTrie !== null && ops !== null && ops.length > 0) {
      this.wasmTrie.applyBatch(ops);
    }
  }

  /** https://graypaper.fluffylabs.dev/#/68eaa1f/391600391600?v=0.6.4 */
  getRootHash(_blake2b: Blake2b): StateRootHash {
    if (this.cachedRootHash !== null) {
      return this.cachedRootHash;
    }

    if (this.wasmTrie !== null) {
      this.cachedRootHash = Bytes.fromBlob(this.wasmTrie.rootHash(), HASH_SIZE).asOpaque();
      return this.cachedRootHash;
    }

    if (this.rootComputedCount < 2) {
      // One-shot fast path: avoids allocating a persistent WASM trie handle
      // for short-lived StateEntries (e.g. test vectors pre/post state, genesis, snapshots).
      const entries: [Uint8Array, Uint8Array][] = [];
      for (const [key, value] of this) {
        entries.push([key.raw, value.raw]);
      }
      this.rootComputedCount += 1;
      this.cachedRootHash = Bytes.fromBlob(getTrieEngineSync().computeStateRoot(entries), HASH_SIZE).asOpaque();
      return this.cachedRootHash;
    }

    // Mutated after initial root computation: promote to persistent incremental WASM trie.
    const trie = getTrieEngineSync().createTrie();
    const ops: TrieBatchOp[] = [];
    for (const [key, value] of this) {
      ops.push({ op: 1, key: key.raw, value: value.raw });
    }
    if (ops.length > 0) {
      trie.applyBatch(ops);
    }
    this.wasmTrie = trie;
    this.cachedRootHash = Bytes.fromBlob(trie.rootHash(), HASH_SIZE).asOpaque();
    return this.cachedRootHash;
  }
}

/** https://graypaper.fluffylabs.dev/#/68eaa1f/38a50038a500?v=0.6.4 */
function convertInMemoryStateToDictionary(
  spec: ChainSpec,
  blake2b: Blake2b,
  state: InMemoryState,
): TruncatedHashDictionary<StateKey, BytesBlob> {
  const serialized = TruncatedHashDictionary.fromEntries<StateKey, BytesBlob>([]);
  function doSerialize<T>(codec: StateCodec<T>) {
    serialized.set(codec.key, Encoder.encodeObject(codec.Codec, codec.extract(state), spec));
  }

  doSerialize(serialize.authPools); // C(1)
  doSerialize(serialize.authQueues); // C(2)
  doSerialize(serialize.recentBlocks); // C(3)
  doSerialize(serialize.safrole); // C(4)
  doSerialize(serialize.disputesRecords); // C(5)
  doSerialize(serialize.entropy); // C(6)
  doSerialize(serialize.designatedValidators); // C(7)
  doSerialize(serialize.currentValidators); // C(8)
  doSerialize(serialize.previousValidators); // C(9)
  doSerialize(serialize.availabilityAssignment); // C(10)
  doSerialize(serialize.timeslot); // C(11)
  doSerialize(serialize.privilegedServices); // C(12)
  doSerialize(serialize.statistics); // C(13)
  doSerialize(serialize.accumulationQueue); // C(14)
  doSerialize(serialize.recentlyAccumulated); // C(15)
  doSerialize(serialize.accumulationOutputLog); // C(16)

  // services
  for (const [serviceId, service] of state.services.entries()) {
    // data
    const { key, Codec } = serialize.serviceData(serviceId);
    serialized.set(key, Encoder.encodeObject(Codec, service.getInfo()));

    // preimages
    for (const preimage of service.data.preimages.values()) {
      const { key, Codec } = serialize.servicePreimages(blake2b, serviceId, preimage.hash);
      serialized.set(key, Encoder.encodeObject(Codec, preimage.blob));
    }

    // storage
    for (const storage of service.data.storage.values()) {
      const { key, Codec } = serialize.serviceStorage(blake2b, serviceId, storage.key);
      serialized.set(key, Encoder.encodeObject(Codec, storage.value));
    }

    // lookup history
    for (const lookupHistoryList of service.data.lookupHistory.values()) {
      for (const lookupHistory of lookupHistoryList) {
        const { key, Codec } = serialize.serviceLookupHistory(
          blake2b,
          serviceId,
          lookupHistory.hash,
          lookupHistory.length,
        );
        serialized.set(key, Encoder.encodeObject(Codec, lookupHistory.slots.slice()));
      }
    }
  }

  return serialized;
}
