import { check } from "@typeberry/utils";
import type { Comparator } from "./bytes.js";

export interface ImmutableSortedArray<V> extends Iterable<V> {
  get array(): readonly V[];
  get comparator(): Comparator<V>;
  findIndex(v: V): number;
  findExact(v: V): V | undefined;
  has(v: V): boolean;
  get length(): number;
  slice(start?: number, end?: number): V[];
}

export interface ImmutableSortedSet<V> extends ImmutableSortedArray<V> {}

/**
 * Sorted array using a standard JS comparator `(a, b) => number`.
 * Lookups are O(log N); insertions and removals are O(N) due to array splicing.
 */
export class SortedArray<V> implements ImmutableSortedArray<V> {
  static fromArray<V>(comparator: Comparator<V>, array: readonly V[] = []) {
    return new SortedArray(array.toSorted(comparator), comparator);
  }

  static fromSortedArray<V>(comparator: Comparator<V>, array: readonly V[] = []) {
    const data = array.slice();
    for (let i = 1; i < data.length; i++) {
      if (comparator(data[i - 1], data[i]) > 0) {
        throw new Error(`Expected sorted array, got: ${data}`);
      }
    }
    return new SortedArray(data, comparator);
  }

  static fromTwoSortedCollections<V>(first: ImmutableSortedArray<V>, second: ImmutableSortedArray<V>) {
    check`${first.comparator === second.comparator} Cannot merge arrays if they do not use the same comparator`;
    const cmp = first.comparator;
    const a = first.array;
    const b = second.array;
    const result: V[] = new Array(a.length + b.length);
    let i = 0;
    let j = 0;
    let k = 0;

    while (i < a.length && j < b.length) {
      const c = cmp(a[i], b[j]);
      if (c < 0) {
        result[k++] = a[i++];
      } else if (c > 0) {
        result[k++] = b[j++];
      } else {
        result[k++] = a[i++];
        result[k++] = b[j++];
      }
    }
    while (i < a.length) {
      result[k++] = a[i++];
    }
    while (j < b.length) {
      result[k++] = b[j++];
    }
    return new SortedArray(result, cmp);
  }

  protected constructor(
    public readonly array: V[],
    public readonly comparator: Comparator<V>,
  ) {}

  insert(v: V) {
    const { idx } = this.binarySearch(v);
    this.array.splice(idx, 0, v);
  }

  pop(): V | undefined {
    return this.array.pop();
  }

  findIndex(v: V) {
    const { idx, isEqual } = this.binarySearch(v);
    return isEqual ? idx : -1;
  }

  findExact(v: V): V | undefined {
    const { idx, isEqual } = this.binarySearch(v);
    return isEqual ? this.array[idx] : undefined;
  }

  removeOne(v: V): V | undefined {
    const { idx, isEqual } = this.binarySearch(v);
    if (isEqual) {
      return this.array.splice(idx, 1)[0];
    }
    return undefined;
  }

  has(v: V) {
    return this.binarySearch(v).isEqual;
  }

  get length(): number {
    return this.array.length;
  }

  slice(start?: number, end?: number): V[] {
    return this.array.slice(start, end);
  }

  protected binarySearch(v: V) {
    const arr = this.array;
    const cmp = this.comparator;
    let low = 0;
    let high = arr.length;

    while (low < high) {
      const mid = (high + low) >> 1;
      const r = cmp(arr[mid], v);
      if (r === 0) {
        return { idx: mid, isEqual: true };
      }
      if (r < 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return { idx: low, isEqual: false };
  }

  *[Symbol.iterator]() {
    yield* this.array;
  }
}

/**
 * Sorted unique set using a standard JS comparator `(a, b) => number`.
 * Lookups are O(log N); insertions and removals are O(N) due to array splicing.
 */
export class SortedSet<V> extends SortedArray<V> implements ImmutableSortedSet<V> {
  static fromArray<V>(comparator: Comparator<V>, array: readonly V[] = []) {
    if (array.length === 0) {
      return new SortedSet([], comparator);
    }
    const data = array.toSorted(comparator);
    const unique = [data[0]];
    for (let i = 1; i < data.length; i++) {
      if (comparator(data[i - 1], data[i]) !== 0) {
        unique.push(data[i]);
      }
    }
    return new SortedSet(unique, comparator);
  }

  static fromArrayUnique<V>(comparator: Comparator<V>, array: readonly V[]) {
    const data = array.toSorted(comparator);
    for (let i = 1; i < data.length; i++) {
      if (comparator(data[i - 1], data[i]) === 0) {
        throw new Error(`Expected array without duplicates, got: ${array}`);
      }
    }
    return new SortedSet(data, comparator);
  }

  static fromSortedArray<V>(comparator: Comparator<V>, array: readonly V[] = []) {
    const data = array.slice();
    for (let i = 1; i < data.length; i++) {
      if (comparator(data[i - 1], data[i]) >= 0) {
        throw new Error(`Expected sorted array without duplicates, got: ${data}`);
      }
    }
    return new SortedSet(data, comparator);
  }

  static fromTwoSortedCollections<V>(first: ImmutableSortedArray<V>, second: ImmutableSortedArray<V>) {
    check`${first.comparator === second.comparator} Cannot merge arrays if they do not use the same comparator`;
    const cmp = first.comparator;
    if (first.length === 0) {
      return SortedSet.fromSortedArray(cmp, second.array);
    }
    if (second.length === 0) {
      return SortedSet.fromSortedArray(cmp, first.array);
    }
    const merged = SortedArray.fromTwoSortedCollections(first, second).array;
    let j = 1;
    for (let i = 1; i < merged.length; i++) {
      if (cmp(merged[i - 1], merged[i]) !== 0) {
        merged[j++] = merged[i];
      }
    }
    merged.length = j;
    return new SortedSet(merged, cmp);
  }

  insert(v: V) {
    const { idx, isEqual } = this.binarySearch(v);
    if (!isEqual) {
      this.array.splice(idx, 0, v);
    }
  }

  replace(v: V): V | undefined {
    const { idx, isEqual } = this.binarySearch(v);
    if (isEqual) {
      return this.array.splice(idx, 1, v)[0];
    }
    this.array.splice(idx, 0, v);
    return undefined;
  }
}
