import assert from "node:assert";
import { before, describe, it } from "node:test";
import { Block, type HeaderHash } from "@typeberry/block";
import { testBlockView } from "@typeberry/block/test-helpers.js";
import { Encoder } from "@typeberry/codec";
import { tinyChainSpec } from "@typeberry/config";
import { Blake2b } from "@typeberry/crypto";
import { OK, tryAsU32, type U32 } from "@typeberry/utils";
import { ClientHandler, Direction, ServerHandler, STREAM_KIND } from "./ce-128-block-request.js";
import type { StreamId } from "./stream.js";
import { testClientServer } from "./test-utils.js";

let HEADER_HASH: HeaderHash;

before(async () => {
  const blake2b = await Blake2b.createHasher();
  HEADER_HASH = blake2b.hashString("0x7e1b07b8039cf840d51c4825362948c8ecb8fce1d290f705c269b6bcc7992731").asOpaque();
});

const MAX_BLOCKS = tryAsU32(10);
const TEST_BLOCK_VIEW = testBlockView();

describe("CE 128: Block Request", () => {
  it("sends a block request and receives a sequence of blocks", async () => {
    const handlers = testClientServer();

    handlers.server.registerHandlers(ServerHandler.new(tinyChainSpec, getBlockSequence));
    handlers.client.registerHandlers(ClientHandler.new(tinyChainSpec));

    const receivedData: Block[] = await new Promise((resolve) => {
      handlers.client.withNewStream(STREAM_KIND, (handler: ClientHandler, sender) => {
        (async () => {
          const blocks = await handler.requestBlockSequence(sender, HEADER_HASH, Direction.DescIncl, MAX_BLOCKS);
          resolve(blocks);
        })();
        return OK;
      });
    });

    assert.deepStrictEqual(
      `${receivedData.map((x) => Encoder.encodeObject(Block.Codec, x, tinyChainSpec))}`,
      `${[TEST_BLOCK_VIEW, TEST_BLOCK_VIEW].map((x) => Encoder.encodeObject(Block.Codec, x, tinyChainSpec))}`,
    );
  });
});

const getBlockSequence = (_streamId: StreamId, _hash: HeaderHash, _direction: Direction, _maxBlocks: U32): Block[] => {
  return [TEST_BLOCK_VIEW, TEST_BLOCK_VIEW];
};
