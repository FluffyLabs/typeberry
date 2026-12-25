import assert from "node:assert";
import { describe, it } from "node:test";
import { SortedArray, SortedSet } from "./sorted-array.js";

const numCmp = (a: number, b: number) => a - b;

describe("SortedArray & SortedSet", () => {
  it("keeps SortedArray ordered with duplicates", () => {
    const arr = SortedArray.fromArray(numCmp, [3, 1, 2, 1]);
    assert.deepStrictEqual(arr.array, [1, 1, 2, 3]);
    arr.insert(2);
    assert.deepStrictEqual(arr.array, [1, 1, 2, 2, 3]);
    assert.strictEqual(arr.removeOne(2), 2);
    assert.strictEqual(arr.has(3), true);
    assert.strictEqual(arr.has(9), false);
    const merged = SortedArray.fromTwoSortedCollections(arr, SortedArray.fromSortedArray(numCmp, [0, 4]));
    assert.deepStrictEqual(merged.array, [0, 1, 1, 2, 3, 4]);
  });

  it("keeps SortedSet unique and supports replace", () => {
    const set = SortedSet.fromArray(numCmp, [3, 1, 2, 1]);
    assert.deepStrictEqual(set.array, [1, 2, 3]);
    set.insert(2);
    assert.deepStrictEqual(set.array, [1, 2, 3]);
    assert.strictEqual(set.replace(2), 2);
    assert.strictEqual(set.replace(4), undefined);
    assert.deepStrictEqual(set.array, [1, 2, 3, 4]);
    const merged = SortedSet.fromTwoSortedCollections(set, SortedSet.fromSortedArray(numCmp, [2, 5]));
    assert.deepStrictEqual(merged.array, [1, 2, 3, 4, 5]);
  });
});
