import { Bytes } from "@typeberry/bytes";
import { WithDebug } from "@typeberry/utils";

/** Size of hash outputs in bytes. */
export const HASH_SIZE = 32;
export type HASH_SIZE = typeof HASH_SIZE;

/** A hash without its last byte (used for trie keys). */
export const TRUNCATED_HASH_SIZE = 31;
export type TRUNCATED_HASH_SIZE = typeof TRUNCATED_HASH_SIZE;

export type OpaqueHash = Bytes<HASH_SIZE>;
export type Blake2bHash = Bytes<HASH_SIZE>;
export type KeccakHash = Bytes<HASH_SIZE>;
export type TruncatedHash = Bytes<TRUNCATED_HASH_SIZE>;

export const ZERO_HASH = Bytes.zero(HASH_SIZE);

/** Container pairing an object with its precomputed hash. */
export class WithHash<THash extends OpaqueHash, TData> extends WithDebug {
  static new<THash extends OpaqueHash, TData>(hash: THash, data: TData) {
    return new WithHash(hash, data);
  }

  protected constructor(
    public readonly hash: THash,
    public readonly data: TData,
  ) {
    super();
  }
}
