import { Block, type HeaderHash } from "@typeberry/block";
import type { BytesBlob } from "@typeberry/bytes";
import { type CodecRecord, codec, Decoder, Encoder } from "@typeberry/codec";
import type { ChainSpec } from "@typeberry/config";
import { HASH_SIZE } from "@typeberry/crypto";
import type { BlocksDb } from "@typeberry/database";
import { Logger, Result, tryAsU8, type U32, WithDebug } from "@typeberry/utils";
import { type StreamHandler, type StreamId, type StreamMessageSender, tryAsStreamKind } from "./stream.js";

/**
 * JAM-SNP CE-128 stream.
 *
 * https://github.com/zdave-parity/jam-np/blob/main/simple.md#ce-128-block-request
 */

export const STREAM_KIND = tryAsStreamKind(128);

export enum Direction {
  /**
   * Ascending exclusive.
   *
   * The sequence of blocks in the response should start with a child of the given block, followed by a grandchild, and so on.
   */
  AscExcl = 0,
  /**
   * Descending inclusive.
   *
   * The sequence of blocks in the response should start with the given block, followed by its parent, grandparent, and so on.
   */
  DescIncl = 1,
}

export class BlockRequest extends WithDebug {
  static Codec = codec.Class(BlockRequest, {
    headerHash: codec.bytes(HASH_SIZE).asOpaque<HeaderHash>(),
    direction: codec.u8.convert<Direction>(
      (i) => tryAsU8(i),
      (i) => {
        switch (i) {
          case Direction.AscExcl:
            return Direction.AscExcl;
          case Direction.DescIncl:
            return Direction.DescIncl;
          default:
            throw new Error(`Invalid 'Direction' value: ${i}`);
        }
      },
    ),
    maxBlocks: codec.u32,
  });

  static create({ headerHash, direction, maxBlocks }: CodecRecord<BlockRequest>) {
    return new BlockRequest(headerHash, direction, maxBlocks);
  }

  private constructor(
    public readonly headerHash: HeaderHash,
    public readonly direction: Direction,
    public readonly maxBlocks: U32,
  ) {
    super();
  }
}

const logger = Logger.new(import.meta.filename, "protocol/ce-128");

export class ServerHandler implements StreamHandler<typeof STREAM_KIND> {
  kind = STREAM_KIND;

  static new(
    chainSpec: ChainSpec,
    getBlockSequence: (streamId: StreamId, hash: HeaderHash, direction: Direction, maxBlocks: U32) => Block[],
  ) {
    return new ServerHandler(chainSpec, getBlockSequence);
  }

  private constructor(
    private readonly chainSpec: ChainSpec,
    private readonly getBlockSequence: (
      streamId: StreamId,
      hash: HeaderHash,
      direction: Direction,
      maxBlocks: U32,
    ) => Block[],
  ) {}

  onStreamMessage(sender: StreamMessageSender, message: BytesBlob): void {
    const request = Decoder.decodeObject(BlockRequest.Codec, message);
    logger.log`[${sender.streamId}] Client has requested: ${request}`;

    const blocks = this.getBlockSequence(sender.streamId, request.headerHash, request.direction, request.maxBlocks);

    sender.bufferAndSend(
      Encoder.encodeObject(codec.sequenceFixLen(Block.Codec, blocks.length), blocks, this.chainSpec),
    );
    sender.close();
  }

  onClose(_streamId: StreamId) {}
}

export class ClientHandler implements StreamHandler<typeof STREAM_KIND> {
  kind = STREAM_KIND;

  private promiseResolvers: Map<StreamId, (value: Block[]) => void> = new Map();
  private promiseRejectors: Map<StreamId, (reason?: unknown) => void> = new Map();

  static new(chainSpec: ChainSpec) {
    return new ClientHandler(chainSpec);
  }

  private constructor(private readonly chainSpec: ChainSpec) {}

  onStreamMessage(sender: StreamMessageSender, message: BytesBlob): void {
    const { streamId } = sender;
    if (!this.promiseResolvers.has(streamId)) {
      throw new Error("Received an unexpected message from the server.");
    }
    const blocks = Decoder.decodeSequence(Block.Codec, message, this.chainSpec);
    logger.log`[${streamId}] Server returned ${blocks.length} blocks in ${message.length} bytes of data.`;
    this.promiseResolvers.get(streamId)?.(blocks);
    this.promiseResolvers.delete(streamId);
  }

  onClose(streamId: StreamId) {
    this.promiseRejectors.get(streamId)?.("Stream closed.");

    this.promiseResolvers.delete(streamId);
    this.promiseRejectors.delete(streamId);
  }

  async requestBlockSequence(
    sender: StreamMessageSender,
    headerHash: HeaderHash,
    direction: Direction,
    maxBlocks: U32,
  ): Promise<Block[]> {
    const { streamId } = sender;
    if (this.promiseResolvers.has(streamId)) {
      throw new Error("It is disallowed to use the same stream for multiple requests.");
    }

    return new Promise((resolve, reject) => {
      this.promiseResolvers.set(streamId, resolve);
      this.promiseRejectors.set(streamId, reject);

      sender.bufferAndSend(
        Encoder.encodeObject(BlockRequest.Codec, BlockRequest.create({ headerHash, direction, maxBlocks })),
      );
      sender.close();
    });
  }
}

/** Error when querying blocks from DB. */
export enum BlockSequenceError {
  /** We don't have the start block in our db. */
  NoStartBlock = 0,
  /** When looking up the start block from the tip of the chain it wasn't found. */
  BlockOnFork = 1,
}

/** Handle request for block sequence by looking them up in the db. */
export function handleGetBlockSequence(
  _chainSpec: ChainSpec,
  blocks: BlocksDb,
  startHash: HeaderHash,
  direction: Direction,
  limit: U32,
): Result<Block[], BlockSequenceError> {
  const getBlock = (hash: HeaderHash): Block | null => {
    const header = blocks.getHeader(hash);
    const extrinsic = blocks.getExtrinsic(hash);
    if (header === null || extrinsic === null) {
      return null;
    }
    return Block.create({ header, extrinsic });
  };

  const startBlock = getBlock(startHash);
  if (startBlock === null) {
    return Result.error(
      BlockSequenceError.NoStartBlock,
      () => `Block sequence error: start block ${startHash} not found`,
    );
  }

  if (direction === Direction.AscExcl) {
    // Since we don't have an index of all blocks, we need to start from
    // the last block and reach the `startBlock`.
    const response: HeaderHash[] = [];
    const startIndex = startBlock.header.timeSlotIndex;
    let currentHash = blocks.getBestHeaderHash();
    for (;;) {
      const currentHeader = blocks.getHeader(currentHash);
      // some errornuous situation, we didn't really reach the block?
      if (currentHeader === null || currentHeader.timeSlotIndex < startIndex) {
        return Result.error(
          BlockSequenceError.BlockOnFork,
          () => `Block sequence error: start block ${startHash} appears to be on a fork`,
        );
      }
      // we have everything we need, let's return it now
      if (startHash.isEqualTo(currentHash)) {
        return Result.ok(
          response
            .reverse()
            .slice(0, limit)
            .flatMap((hash) => {
              const view = getBlock(hash);
              return view === null ? [] : [view];
            }),
        );
      }
      // otherwise include current hash in potential response and move further down.
      response.push(currentHash);
      currentHash = currentHeader.parentHeaderHash;
    }
  }

  if (limit === 0) {
    return Result.ok([]);
  }

  const response = [startBlock];
  let currentBlock = startBlock;

  // now iterate over ancestor blocks (at most `limit` total including startBlock)
  for (let i = 1; i < limit; i++) {
    const parent = getBlock(currentBlock.header.parentHeaderHash);
    if (parent === null) {
      break;
    }

    response.push(parent);
    currentBlock = parent;
  }

  return Result.ok(response);
}
