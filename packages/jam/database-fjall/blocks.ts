import { type Block, Extrinsic, Header, type HeaderHash, type StateRootHash } from "@typeberry/block";
import { Bytes } from "@typeberry/bytes";
import { Decoder, Encoder } from "@typeberry/codec";
import type { ChainSpec } from "@typeberry/config";
import { HASH_SIZE, type WithHash } from "@typeberry/crypto";
import type { BlocksDb } from "@typeberry/database/blocks.js";
import { Logger } from "@typeberry/utils";
import { type FjallPartition, type FjallRoot, type Partition, toUint8Array } from "./root.js";

const BEST_BLOCK = new TextEncoder().encode("best hash and posterior state root");
const logger = Logger.new(import.meta.filename, "db");

/** fjall-backed block storage. */
export class FjallBlocks implements BlocksDb {
  static async open(chainSpec: ChainSpec, root: FjallRoot): Promise<FjallBlocks> {
    const [headers, extrinsics, postStateRoots] = await Promise.all([
      root.partition("headers"),
      root.partition("extrinsics"),
      root.partition("postStateRoots"),
    ]);
    return new FjallBlocks(chainSpec, root, headers, extrinsics, postStateRoots);
  }

  private constructor(
    private readonly chainSpec: ChainSpec,
    private readonly root: FjallRoot,
    private readonly headers: FjallPartition,
    private readonly extrinsics: FjallPartition,
    private readonly postStateRoots: FjallPartition,
  ) {}

  private pendingPrune: Promise<unknown> = Promise.resolve();

  async setPostStateRoot(hash: HeaderHash, postStateRoot: StateRootHash): Promise<void> {
    await writable(this.postStateRoots, this.root).insert(hash.raw, postStateRoot.raw);
  }

  getPostStateRoot(hash: HeaderHash): StateRootHash | null {
    const postStateRoot = toUint8Array(this.postStateRoots.get(hash.raw));
    if (postStateRoot === null) {
      return null;
    }
    return Bytes.fromBlob(postStateRoot, HASH_SIZE).asOpaque();
  }

  async insertBlock(block: WithHash<HeaderHash, Block>): Promise<void> {
    await Promise.all([
      writable(this.headers, this.root).insert(
        block.hash.raw,
        Encoder.encodeObject(Header.Codec, block.data.header, this.chainSpec).raw,
      ),
      writable(this.extrinsics, this.root).insert(
        block.hash.raw,
        Encoder.encodeObject(Extrinsic.Codec, block.data.extrinsic, this.chainSpec).raw,
      ),
    ]);
  }

  async setBestHeaderHash(hash: HeaderHash): Promise<void> {
    await writable(this.headers, this.root).insert(BEST_BLOCK, hash.raw);
    await this.root.persist();
  }

  getBestHeaderHash(): HeaderHash {
    const bestHeaderHash = toUint8Array(this.headers.get(BEST_BLOCK));
    if (bestHeaderHash === null) {
      return Bytes.zero(HASH_SIZE).asOpaque();
    }
    return Bytes.fromBlob(bestHeaderHash, HASH_SIZE).asOpaque();
  }

  getHeader(hash: HeaderHash): Header | null {
    const data = toUint8Array(this.headers.get(hash.raw));
    if (data === null) {
      return null;
    }
    return Decoder.decodeObject(Header.Codec, data, this.chainSpec);
  }

  getExtrinsic(hash: HeaderHash): Extrinsic | null {
    const data = toUint8Array(this.extrinsics.get(hash.raw));
    if (data === null) {
      return null;
    }
    return Decoder.decodeObject(Extrinsic.Codec, data, this.chainSpec);
  }

  markUnused(hash: HeaderHash): void {
    this.pendingPrune = this.pendingPrune
      .then(() =>
        Promise.all([
          writable(this.headers, this.root).remove(hash.raw),
          writable(this.extrinsics, this.root).remove(hash.raw),
          writable(this.postStateRoots, this.root).remove(hash.raw),
        ]),
      )
      .catch((e) => logger.warn`Failed to prune block ${hash}: ${e}`);
  }

  async close() {
    await this.pendingPrune;
  }
}

function writable(partition: FjallPartition, root: FjallRoot): Partition {
  if (root.readOnly) {
    throw new Error("Cannot write through a read-only fjall partition.");
  }
  return partition as Partition;
}
