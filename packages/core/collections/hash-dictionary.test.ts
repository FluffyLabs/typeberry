import assert from "node:assert";
import { describe, it } from "node:test";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { BlobDictionary, HashDictionary, TruncatedHashDictionary } from "./hash-dictionary.js";
import { HashSet } from "./hash-set.js";

describe("HashDictionary / BlobDictionary / TruncatedHashDictionary / HashSet", () => {
  it("supports set, get, has, delete, iteration, and sorting", () => {
    const dict = HashDictionary.new<BytesBlob, number>();
    const k1 = BytesBlob.parseBlob("0x0202");
    const k2 = BytesBlob.parseBlob("0x0101");
    dict.set(k1, 2);
    dict.set(k2, 1);
    assert.strictEqual(dict.size, 2);
    assert.strictEqual(dict.get(BytesBlob.parseBlob("0x0101")), 1);
    assert.strictEqual(dict.has(BytesBlob.parseBlob("0x0202")), true);
    assert.strictEqual(dict.has(BytesBlob.parseBlob("0x9999")), false);
    assert.deepStrictEqual(
      dict.toSortedArray((a, b) => a.compare(b)),
      [1, 2],
    );
    assert.strictEqual(dict.delete(k1), true);
    assert.strictEqual(dict.delete(k1), false);
    assert.strictEqual(dict.size, 1);
  });

  it("handles BlobDictionary keys longer than 6 bytes without radix bugs", () => {
    const a = BytesBlob.parseBlob("0x0102030405060708");
    const b = BytesBlob.parseBlob("0x0102030405060709");
    const missing = BytesBlob.parseBlob("0x01020304050607ff");
    const dict = BlobDictionary.fromEntries([
      [a, "a"],
      [b, "b"],
    ]);
    assert.strictEqual(dict.get(a), "a");
    assert.strictEqual(dict.get(b), "b");
    assert.strictEqual(dict.get(missing), undefined);
  });

  it("TruncatedHashDictionary ignores the 32nd byte", () => {
    const k1 = Bytes.fill(32, 0xaa);
    const k2 = Bytes.fill(32, 0xaa);
    k2.raw[31] = 0xbb;
    const dict = TruncatedHashDictionary.fromEntries([[k1, 42]]);
    assert.strictEqual(dict.get(k2), 42);
    assert.strictEqual(dict.has(k2), true);
    dict.set(k2, 99);
    assert.strictEqual(dict.size, 1);
    assert.strictEqual(dict.get(k1), 99);
    dict.delete(k1);
    assert.strictEqual(dict.size, 0);
  });

  it("HashSet supports insert, has, intersection, delete", () => {
    const a = Bytes.fill(4, 1);
    const b = Bytes.fill(4, 2);
    const c = Bytes.fill(4, 3);
    const s1 = HashSet.from([a, b]);
    const s2 = HashSet.from([b, c]);
    assert.deepStrictEqual(
      Array.from(s1.intersection(s2)).map((x) => x.toString()),
      [b.toString()],
    );
    assert.strictEqual(s1.delete(a), true);
    assert.strictEqual(s1.size, 1);
  });
});
