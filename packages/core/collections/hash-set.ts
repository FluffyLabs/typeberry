import type { BytesBlob } from "@typeberry/bytes";
import { HashDictionary } from "./hash-dictionary.js";

export interface ImmutableHashSet<V extends BytesBlob> extends Iterable<V> {
  get size(): number;
  has(value: V): boolean;
  intersection(other: ImmutableHashSet<V>): Generator<V>;
}

/** A set specialized for storing byte blobs / hashes. */
export class HashSet<V extends BytesBlob> implements ImmutableHashSet<V> {
  static viewDictionaryKeys<V extends BytesBlob>(dict: HashDictionary<V, unknown>): HashSet<V> {
    return new HashSet(dict);
  }

  static from<V extends BytesBlob>(values: readonly V[]): HashSet<V> {
    const set = HashSet.new<V>();
    set.insertAll(values);
    return set;
  }

  static new<V extends BytesBlob>(): HashSet<V> {
    return new HashSet();
  }

  private constructor(private readonly map = HashDictionary.new<V, unknown>()) {}

  get size(): number {
    return this.map.size;
  }

  has(value: V): boolean {
    return this.map.has(value);
  }

  *intersection(other: ImmutableHashSet<V>): Generator<V> {
    const iterate = this.size < other.size ? this : other;
    const second = iterate === this ? other : this;
    for (const elem of iterate) {
      if (second.has(elem)) {
        yield elem;
      }
    }
  }

  *[Symbol.iterator]() {
    for (const [k] of this.map) {
      yield k;
    }
  }

  insert(value: V) {
    this.map.set(value, true);
  }

  insertAll(values: readonly V[]) {
    for (const v of values) {
      this.map.set(v, true);
    }
  }

  delete(value: V) {
    return this.map.delete(value);
  }
}
