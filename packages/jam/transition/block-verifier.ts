import type { Block, HeaderHash } from "@typeberry/block";
import { Bytes } from "@typeberry/bytes";
import type { ChainSpec } from "@typeberry/config";
import { HASH_SIZE } from "@typeberry/crypto";
import type { BlocksDb } from "@typeberry/database";
import { Result } from "@typeberry/utils";
import type { TransitionHasher } from "./hasher.js";

export enum BlockVerifierError {
  ParentNotFound = 0,
  InvalidTimeSlot = 1,
  InvalidExtrinsic = 2,
  StateRootNotFound = 3,
  InvalidStateRoot = 4,
  AlreadyImported = 5,
}

const ZERO_HASH: HeaderHash = Bytes.zero(HASH_SIZE).asOpaque();

type BlockVerificationOptions = {
  /** Skip verification of parent (for state-transition vectors) */
  skipParentAndStateRoot: boolean;
};

export class BlockVerifier {
  static new(hasher: TransitionHasher, blocks: BlocksDb, chainSpec: ChainSpec) {
    return new BlockVerifier(hasher, blocks, chainSpec);
  }

  private constructor(
    public readonly hasher: TransitionHasher,
    private readonly blocks: BlocksDb,
    private readonly chainSpec: ChainSpec,
  ) {}

  async verifyBlock(
    block: Block,
    options: BlockVerificationOptions = { skipParentAndStateRoot: false },
  ): Promise<Result<HeaderHash, BlockVerifierError>> {
    const headerView = block.header;
    const headerHash = this.hasher.header(headerView, this.chainSpec);
    // check if current block is already imported
    if (this.blocks.getHeader(headerHash.hash) !== null) {
      return Result.error(BlockVerifierError.AlreadyImported, () => `Block ${headerHash.hash} is already imported.`);
    }

    // Check if parent block exists.
    // https://graypaper.fluffylabs.dev/#/cc517d7/0c82000c8200?v=0.6.5
    // https://graypaper.fluffylabs.dev/#/cc517d7/0c9d000c9d00?v=0.6.5
    const parentHash = headerView.parentHeaderHash;
    // importing genesis block
    if (!parentHash.isEqualTo(ZERO_HASH) && !options.skipParentAndStateRoot) {
      const parentBlock = this.blocks.getHeader(parentHash);
      if (parentBlock === null) {
        return Result.error(BlockVerifierError.ParentNotFound, () => `Parent ${parentHash.toString()} not found`);
      }

      // Check if the time slot index is consecutive and not from future.
      // https://graypaper.fluffylabs.dev/#/cc517d7/0c02010c0201?v=0.6.5
      const timeslot = headerView.timeSlotIndex;
      const parentTimeslot = parentBlock.timeSlotIndex;
      if (timeslot <= parentTimeslot) {
        return Result.error(
          BlockVerifierError.InvalidTimeSlot,
          () => `Invalid time slot index: ${timeslot}, expected > ${parentTimeslot}`,
        );
      }
    }

    // Check if extrinsic is valid.
    // https://graypaper.fluffylabs.dev/#/ab2cdbd/0cba000cba00?v=0.7.2
    const extrinsicHash = headerView.extrinsicHash;
    const extrinsicMerkleCommitment = this.hasher.extrinsic(block.extrinsic, this.chainSpec);
    if (!extrinsicHash.isEqualTo(extrinsicMerkleCommitment.hash)) {
      return Result.error(
        BlockVerifierError.InvalidExtrinsic,
        () =>
          `Invalid extrinsic hash: ${extrinsicHash.toString()}, expected ${extrinsicMerkleCommitment.hash.toString()}`,
      );
    }

    if (!options.skipParentAndStateRoot) {
      // Check if the state root is valid.
      // https://graypaper.fluffylabs.dev/#/ab2cdbd/0c73010c7301?v=0.7.2
      const stateRoot = headerView.priorStateRoot;
      const posteriorStateRoot = this.blocks.getPostStateRoot(parentHash);
      if (posteriorStateRoot === null) {
        return Result.error(
          BlockVerifierError.StateRootNotFound,
          () => `Posterior state root ${parentHash.toString()} not found`,
        );
      }
      if (!stateRoot.isEqualTo(posteriorStateRoot)) {
        return Result.error(
          BlockVerifierError.InvalidStateRoot,
          () => `Invalid prior state root: ${stateRoot.toString()}, expected ${posteriorStateRoot.toString()} (ours)`,
        );
      }
    }

    return Result.ok(headerHash.hash);
  }
}
