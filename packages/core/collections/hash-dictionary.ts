import { Bytes, type BytesBlob, bytesToHexRaw } from "@typeberry/bytes";
import { type Comparator, TEST_COMPARE_USING } from "@typeberry/utils";

const TRUNCATED_KEY_BYTES = 31;

/** Immutable view of `HashDictionary`. */
export interface ImmutableHashDictionary<K extends BytesBlob, V> extends Iterable<[K, V]> {
  get size(): number;
  has(key: K): boolean;
  get(key: K): V | undefined;
  keys(): IterableIterator<K>;
  values(): IterableIterator<V>;
  toSortedArray(compare: Comparator<K>): V[];
}

/** `Map`-backed dictionary keyed by lowercase hex of a `BytesBlob`. */
export class BlobDictionary<K extends BytesBlob, V> implements ImmutableHashDictionary<K, V> {
  private readonly map = new Map<string, [K, V]>();

  static new<K extends BytesBlob, V>(): BlobDictionary<K, V> {
    return new BlobDictionary<K, V>();
  }

  static fromEntries<K extends BytesBlob, V>(entries: Iterable<readonly [K, V]>): BlobDictionary<K, V> {
    const dict = new BlobDictionary<K, V>();
    for (const [key, value] of entries) {
      dict.set(key, value);
    }
    return dict;
  }

  [TEST_COMPARE_USING]() {
    const vals: [K, V][] = Array.from(this.map.values());
    vals.sort((a, b) => a[0].compare(b[0]));
    return vals;
  }

  get size(): number {
    return this.map.size;
  }

  set(key: K, value: V): void {
    this.map.set(bytesToHexRaw(key.raw), [key, value]);
  }

  get(key: K): V | undefined {
    return this.map.get(bytesToHexRaw(key.raw))?.[1];
  }

  has(key: K): boolean {
    return this.map.has(bytesToHexRaw(key.raw));
  }

  delete(key: K): boolean {
    return this.map.delete(bytesToHexRaw(key.raw));
  }

  *keys(): IterableIterator<K> {
    for (const [k] of this.map.values()) {
      yield k;
    }
  }

  *values(): IterableIterator<V> {
    for (const [, v] of this.map.values()) {
      yield v;
    }
  }

  entries(): IterableIterator<[K, V]> {
    return this.map.values();
  }

  [Symbol.iterator](): IterableIterator<[K, V]> {
    return this.map.values();
  }

  toSortedArray(compare: Comparator<K>): V[] {
    const vals = Array.from(this.map.values());
    vals.sort((a, b) => compare(a[0], b[0]));
    return vals.map(([, v]) => v);
  }

  toJSON() {
    return Object.fromEntries(this.map.values());
  }
}

/** Alias for `BlobDictionary` specialized for fixed-size hashes/blobs. */
export const HashDictionary = BlobDictionary;
export type HashDictionary<K extends BytesBlob, V> = BlobDictionary<K, V>;

/** Dictionary keyed by the first 31 bytes of a hash/key. */
export class TruncatedHashDictionary<T extends BytesBlob, V> {
  private readonly map = new Map<string, [Bytes<31>, V]>();

  static new<T extends BytesBlob, V>(): TruncatedHashDictionary<T, V> {
    return new TruncatedHashDictionary<T, V>();
  }

  static fromEntries<T extends BytesBlob, V>(
    entries: Iterable<readonly [T | Bytes<31>, V]>,
  ): TruncatedHashDictionary<T, V> {
    const dict = new TruncatedHashDictionary<T, V>();
    for (const [key, value] of entries) {
      dict.set(key, value);
    }
    return dict;
  }

  private static toKey(key: BytesBlob): [string, () => Bytes<31>] {
    const slice = key.length === TRUNCATED_KEY_BYTES ? key.raw : key.raw.subarray(0, TRUNCATED_KEY_BYTES);
    return [bytesToHexRaw(slice), () => Bytes.fromBlob(slice, TRUNCATED_KEY_BYTES)];
  }

  [TEST_COMPARE_USING]() {
    return Array.from(this.map.values());
  }

  get size(): number {
    return this.map.size;
  }

  get(key: T | Bytes<31>): V | undefined {
    const [k] = TruncatedHashDictionary.toKey(key);
    return this.map.get(k)?.[1];
  }

  has(key: T | Bytes<31>): boolean {
    const [k] = TruncatedHashDictionary.toKey(key);
    return this.map.has(k);
  }

  set(key: T | Bytes<31>, value: V): void {
    const [k, make] = TruncatedHashDictionary.toKey(key);
    const existing = this.map.get(k);
    this.map.set(k, [existing !== undefined ? existing[0] : make(), value]);
  }

  delete(key: T | Bytes<31>): boolean {
    const [k] = TruncatedHashDictionary.toKey(key);
    return this.map.delete(k);
  }

  *keys(): IterableIterator<Bytes<31>> {
    for (const [k] of this.map.values()) {
      yield k;
    }
  }

  *values(): IterableIterator<V> {
    for (const [, v] of this.map.values()) {
      yield v;
    }
  }

  entries(): IterableIterator<[Bytes<31>, V]> {
    return this.map.values();
  }

  [Symbol.iterator](): IterableIterator<[Bytes<31>, V]> {
    return this.map.values();
  }
}
