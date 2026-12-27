import assert from "node:assert";
import { describe, it } from "node:test";

describe("Basic Usage Examples", () => {
  it("should demonstrate importing from @typeberry/lib", async () => {
    // <!-- example:basic-import -->
    // Import from @typeberry/lib using subpath imports
    const config = await import("@typeberry/lib/config");
    const { Decoder } = await import("@typeberry/lib/codec");
    const { InMemoryState } = await import("@typeberry/lib/state");
    const { BytesBlob } = await import("@typeberry/lib/bytes");
    const { Block, tryAsServiceId } = await import("@typeberry/lib/block");

    // create empty in-memory state representation
    const state = InMemoryState.empty(config.tinyChainSpec);
    assert.equal(state.entropy.length, 4);
    assert.equal(state.getService(tryAsServiceId(0)), null);

    // attempt to decode block from an empty blob
    assert.throws(() => {
      Decoder.decodeObject(Block.Codec, BytesBlob.empty());
    });
    // <!-- /example:basic-import -->
  });

  it("should demonstrate working with numbers", async () => {
    // <!-- example:numbers -->
    const { tryAsU8, tryAsU32 } = await import("@typeberry/lib/utils");

    // Create typed numbers
    const smallNumber = tryAsU8(42);
    const largeNumber = tryAsU32(1000000);

    assert.strictEqual(smallNumber, 42);
    assert.strictEqual(largeNumber, 1000000);
    // <!-- /example:numbers -->
  });

  it("should export collections, config JipChainSpec, and block/state subpaths", async () => {
    const { FixedSizeArray, HashDictionary, SortedSet } = await import("@typeberry/lib/collections");
    const { JipChainSpec, parseBootnode } = await import("@typeberry/lib/config");
    const { blockFromJson } = await import("@typeberry/lib/block-json");
    const { fullStateDumpFromJson } = await import("@typeberry/lib/state-json");
    const { StateEntries, stateKeys } = await import("@typeberry/lib/state-merkleization");
    const { StateTransition } = await import("@typeberry/lib/state-vectors");

    assert.strictEqual(FixedSizeArray.new([1, 2], 2).fixedLength, 2);
    assert.strictEqual(HashDictionary.new().size, 0);
    assert.deepStrictEqual(SortedSet.fromArray((a: number, b: number) => a - b, [3, 1, 2, 1]).array, [1, 2, 3]);
    assert.strictEqual(typeof JipChainSpec.fromJson, "object");
    assert.strictEqual(typeof parseBootnode, "function");
    assert.strictEqual(typeof blockFromJson, "function");
    assert.strictEqual(typeof fullStateDumpFromJson, "function");
    assert.strictEqual(typeof StateEntries.Codec, "object");
    assert.strictEqual(typeof stateKeys.serviceInfo, "function");
    assert.strictEqual(typeof StateTransition.Codec, "object");
  });
});
