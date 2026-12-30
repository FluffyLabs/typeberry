import assert from "node:assert";
import { test } from "node:test";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { SortedSet } from "@typeberry/collections";
import {
  Blake2b,
  computeStateRoot,
  constructLeaf,
  getBlake2bTrieHasher,
  leafComparator,
  type StateKey,
  type TrieNodeHash,
} from "@typeberry/crypto";
import { type FromJson, json } from "@typeberry/utils";

export class TrieTest {
  static fromJson: FromJson<TrieTest> = {
    input: json.fromAny((input: unknown, context?: string): Map<StateKey, BytesBlob> => {
      if (input === null) {
        throw new Error(`[${context}] Unexpected 'null'`);
      }
      if (typeof input !== "object") {
        throw new Error(`[${context}] Expected an object.`);
      }

      const output: Map<StateKey, BytesBlob> = new Map();
      for (const [k, v] of Object.entries(input)) {
        const key = Bytes.parseBytesNoPrefix(k, 32).asOpaque<StateKey>();
        const value = BytesBlob.parseBlobNoPrefix(v);
        output.set(key, value);
      }

      return output;
    }),
    output: json.fromString((v) => Bytes.parseBytesNoPrefix(v, 32).asOpaque()),
  };
  input!: Map<StateKey, BytesBlob>;
  output!: TrieNodeHash;
}

export type TrieTestSuite = [TrieTest];
export const trieTestSuiteFromJson: FromJson<TrieTestSuite> = ["array", TrieTest.fromJson];

export async function runTrieTest(testContent: TrieTestSuite) {
  const blake2bTrieHasher = getBlake2bTrieHasher(await Blake2b.createHasher());
  for (const [id, testData] of testContent.entries()) {
    await test(`Trie test ${id}`, () => {
      const leaves = Array.from(testData.input.entries()).map(([key, value]) =>
        constructLeaf(blake2bTrieHasher, key, value),
      );
      const quickStateRoot = computeStateRoot(blake2bTrieHasher, SortedSet.fromArray(leafComparator, leaves));
      assert.deepStrictEqual(quickStateRoot, testData.output);
    });
  }
}
