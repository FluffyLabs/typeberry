import assert from "node:assert";
import { before, describe, it } from "node:test";
import { Header } from "@typeberry/block";
import { testBlockView } from "@typeberry/block/test-helpers.js";
import { Bytes } from "@typeberry/bytes";
import { Encoder } from "@typeberry/codec";
import { tinyChainSpec } from "@typeberry/config";
import { Blake2b, HASH_SIZE, WithHash } from "@typeberry/crypto";
import { InMemoryBlocks } from "./index.js";

describe("InMemoryDatabase", () => {
  let blake2b: Blake2b;

  before(async () => {
    blake2b = await Blake2b.createHasher();
  });

  it("should set and retrieve best header hash", () => {
    const db = InMemoryBlocks.new();

    db.setBestHeaderHash(Bytes.fill(HASH_SIZE, 5).asOpaque());

    assert.strictEqual(
      db.getBestHeaderHash().toString(),
      "0x0505050505050505050505050505050505050505050505050505050505050505",
    );
  });

  it("should set and retrieve post state root", () => {
    const db = InMemoryBlocks.new();

    db.setPostStateRoot(Bytes.fill(HASH_SIZE, 5).asOpaque(), Bytes.fill(HASH_SIZE, 10).asOpaque());

    assert.strictEqual(db.getPostStateRoot(Bytes.fill(HASH_SIZE, 1).asOpaque())?.toString(), undefined);
    assert.strictEqual(
      db.getPostStateRoot(Bytes.fill(HASH_SIZE, 5).asOpaque())?.toString(),
      "0x0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a",
    );
  });

  it("should store and retrieve a block", () => {
    const db = InMemoryBlocks.new();
    const block = testBlockView();
    const headerHash = blake2b.hashBytes(Encoder.encodeObject(Header.Codec, block.header, tinyChainSpec)).asOpaque();
    db.insertBlock(WithHash.new(headerHash, block));

    assert.deepStrictEqual(db.getHeader(headerHash), block.header);
    assert.deepStrictEqual(db.getExtrinsic(headerHash), block.extrinsic);
  });
});
