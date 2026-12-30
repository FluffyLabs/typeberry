import { type Block, type Header, type HeaderHash, type StateRootHash, tryAsTimeSlot } from "@typeberry/block";
import type { ChainSpec } from "@typeberry/config";
import { WithHash } from "@typeberry/crypto";
import type { BlocksDb, LeafDb, StatesDb, StateUpdateError } from "@typeberry/database";
import type { SerializedState } from "@typeberry/state/merkleization/index.js";
import type { TransitionHasher } from "@typeberry/transition";
import { BlockVerifier, BlockVerifierError } from "@typeberry/transition/block-verifier.js";
import { DbHeaderChain, OnChain, type StfError } from "@typeberry/transition/chain-stf.js";
import type { Logger } from "@typeberry/utils";
import { type ErrorResult, measure, Result, resultToString, type TaggedError } from "@typeberry/utils";
import type { Finalizer } from "./finality.js";
import { type ImporterEventsListener, ImporterStats } from "./stats.js";

export enum ImporterErrorKind {
  Verifier = 0,
  Stf = 1,
  Update = 2,
}

export type ImporterError =
  | TaggedError<ImporterErrorKind.Verifier, BlockVerifierError>
  | TaggedError<ImporterErrorKind.Stf, StfError>
  | TaggedError<ImporterErrorKind.Update, StateUpdateError>;

type ImportedBlock = {
  header: WithHash<HeaderHash, Header>;
  stateRoot: StateRootHash;
};

const importerError = <Kind extends ImporterErrorKind, Err extends ImporterError["error"]>(
  kind: Kind,
  nested: ErrorResult<Err>,
) => Result.taggedError<ImportedBlock, Kind, Err>(ImporterErrorKind, kind, nested);

export type ImporterOptions = {
  initGenesisFromAncestry?: boolean;
  finalizer?: Finalizer;
  pruneBlocks?: boolean;
};

/** Construction arguments for `Importer`. */
export type ImporterArgs = {
  spec: ChainSpec;
  hasher: TransitionHasher;
  logger: Logger;
  blocks: BlocksDb;
  states: StatesDb<SerializedState<LeafDb>>;
  options?: ImporterOptions;
  events?: ImporterEventsListener;
};

const MEASURE = {
  importVerify: measure("import:verify"),
  importStf: measure("import:stf"),
  importState: measure("import:state"),
  importDb: measure("import:db"),
};
export class Importer {
  private readonly verifier: BlockVerifier;
  private readonly stf: OnChain;

  // TODO [ToDr] we cannot assume state reference does not change.
  private readonly state: SerializedState<LeafDb>;
  // Hash of the block that we have the posterior state for in `state`.
  private currentHash: HeaderHash;

  private readonly hasher: TransitionHasher;
  private readonly logger: Logger;
  private readonly blocks: BlocksDb;
  private readonly states: StatesDb<SerializedState<LeafDb>>;
  private readonly options: ImporterOptions;
  private readonly events: ImporterEventsListener;

  /**
   * Build an `Importer` connected to the best state loaded from `states`.
   *
   * Throws if the best state cannot be loaded — callers are expected to treat that
   * as a programmer error (the DB should be initialized before reaching here).
   */
  static open(args: ImporterArgs): Importer {
    const currentBestHeaderHash = args.blocks.getBestHeaderHash();
    const state = args.states.getState(currentBestHeaderHash);
    if (state === null) {
      throw new Error(`Unable to load best state from header hash: ${currentBestHeaderHash}.`);
    }
    return new Importer(args, state, currentBestHeaderHash);
  }

  private constructor(args: ImporterArgs, state: SerializedState<LeafDb>, currentBestHeaderHash: HeaderHash) {
    this.hasher = args.hasher;
    this.logger = args.logger;
    this.blocks = args.blocks;
    this.states = args.states;
    this.options = args.options ?? {};
    this.events = args.events ?? ImporterStats.new(() => this.states.diskSizeInBytes?.() ?? null);

    this.verifier = BlockVerifier.new(args.hasher, args.blocks, args.spec);
    this.stf = OnChain.assemble({
      chainSpec: args.spec,
      state,
      hasher: args.hasher,
      headerChain: DbHeaderChain.new(args.blocks),
    });
    this.state = state;
    this.currentHash = currentBestHeaderHash;
    this.prepareForNextEpoch();

    this.events.onStart(currentBestHeaderHash, state);
  }

  /** Do some extra work for preparation for the next epoch. */
  public async prepareForNextEpoch() {
    try {
      await this.stf.prepareForNextEpoch();
    } catch (e) {
      this.logger.error`Unable to prepare for next epoch: ${e}`;
    }
  }

  public async importBlockWithStateRoot(block: Block): Promise<Result<StateRootHash, ImporterError>> {
    const res = await this.importBlockWithResult(block);
    if (res.isOk) {
      return Result.ok(res.ok.stateRoot);
    }
    return res;
  }

  public async importBlock(block: Block): Promise<Result<WithHash<HeaderHash, Header>, ImporterError>> {
    const res = await this.importBlockWithResult(block);
    if (res.isOk) {
      return Result.ok(res.ok.header);
    }
    return res;
  }

  private async importBlockWithResult(block: Block): Promise<Result<ImportedBlock, ImporterError>> {
    const timeSlot = extractTimeSlot(block);

    const onEnd = this.events.onBlockImportingStarted(timeSlot);

    let maybeImported: Result<ImportedBlock, ImporterError> | null = null;
    try {
      maybeImported = await this.importBlockInternal(block);
      return maybeImported;
    } finally {
      const isOk = maybeImported?.isOk ?? false;
      onEnd(isOk);

      if (maybeImported?.isOk) {
        const bestHeader = maybeImported.ok.header;
        this.logger.info`🧊 Best: #${timeSlot} (${bestHeader.hash.toStringTruncated()})`;
      } else {
        this.logger
          .log`❌ Rejected #${timeSlot}: ${maybeImported !== null ? resultToString(maybeImported) : "exception"}`;
      }
    }
  }

  private async importBlockInternal(block: Block): Promise<Result<ImportedBlock, ImporterError>> {
    const logger = this.logger;
    logger.log`🧱 Attempting to import a new block`;

    const timerVerify = MEASURE.importVerify();
    const hash = await this.verifier.verifyBlock(block, {
      skipParentAndStateRoot: this.options.initGenesisFromAncestry ?? false,
    });
    if (hash.isError) {
      logger.log`${timerVerify}`;
      return importerError(ImporterErrorKind.Verifier, hash);
    }
    logger.log`${hash.ok} ${timerVerify}`;

    // TODO [ToDr] This is incomplete/temporary fork support!
    const parentHash = block.header.parentHeaderHash;
    if (!this.currentHash.isEqualTo(parentHash)) {
      const state = this.states.getState(parentHash);
      if (state === null) {
        const e = Result.error(
          BlockVerifierError.StateRootNotFound,
          () => `State not found for parent block ${parentHash}`,
        );
        if (!e.isError) {
          throw new Error("unreachable, just adding to make compiler happy");
        }
        return importerError(ImporterErrorKind.Verifier, e);
      }
      this.state.updateBackend(state?.backend);
      this.prepareForNextEpoch();
      this.currentHash = parentHash;
    }

    const timeSlot = block.header.timeSlotIndex;
    const headerHash = hash.ok;
    logger.log`🧱 Verified block: Got hash ${headerHash} for block at slot ${timeSlot}.`;
    const timerStf = MEASURE.importStf();
    const res = await this.stf.transition(block, headerHash);
    logger.log`${headerHash} ${timerStf}`;
    if (res.isError) {
      return importerError(ImporterErrorKind.Stf, res);
    }
    // modify the state
    const update = res.ok;
    const timerState = MEASURE.importState();
    const updateResult = await this.states.updateAndSetState(headerHash, this.state, update);
    if (updateResult.isError) {
      logger.error`🧱 Unable to update state: ${resultToString(updateResult)}`;
      return importerError(ImporterErrorKind.Update, updateResult);
    }

    this.prepareForNextEpoch();
    this.currentHash = headerHash;
    logger.log`${timerState}`;

    // insert new state and the block to DB.
    const timerDb = MEASURE.importDb();
    const writeBlocks = this.blocks.insertBlock(WithHash.new(headerHash, block));

    // Computation of the state root may happen asynchronously,
    // but we still need to wait for it before next block can be imported
    const stateRoot = await this.states.getStateRoot(this.state);
    logger.log`🧱 Storing post-state-root for ${headerHash}: ${stateRoot}.`;
    const writeStateRoot = this.blocks.setPostStateRoot(headerHash, stateRoot);

    await Promise.all([writeBlocks, writeStateRoot]);
    logger.log`${headerHash} ${timerDb}`;
    // finally update the best block
    await this.blocks.setBestHeaderHash(headerHash);

    // check for finality and prune old states (and optionally blocks)
    const finality = this.options.finalizer?.onBlockImported(headerHash) ?? null;
    if (finality !== null) {
      const pruneBlocks = this.options.pruneBlocks ?? false;
      this.logger
        .info`🦭 Finalized: ${finality.finalizedHash.toStringTruncated()} (${finality.prunableStateHashes.length} to prune, blocks: ${pruneBlocks})`;
      // Commit the finalized blocks BEFORE pruning: `markUnused` treats states
      // with a pending value delta as dead forks and releases their values.
      this.states.commitFinalized(finality.newlyFinalizedHeaders);
      for (const hash of finality.prunableStateHashes) {
        this.states.markUnused(hash);
        if (pruneBlocks) {
          this.blocks.markUnused(hash);
        }
      }
    }

    return Result.ok({ header: WithHash.new(headerHash, block.header), stateRoot });
  }

  getBestStateRootHash() {
    const bestHeaderHash = this.blocks.getBestHeaderHash();
    const stateRoot = this.blocks.getPostStateRoot(bestHeaderHash);
    return stateRoot;
  }

  getBestBlockHash() {
    return this.blocks.getBestHeaderHash();
  }

  getStateEntries(headerHash: HeaderHash) {
    const state = this.states.getState(headerHash);
    const stateEntries = state?.backend.intoStateEntries();
    return stateEntries ?? null;
  }
  async close() {
    await this.blocks.close();
    await this.states.close();
  }
}

/**
 * Attempt to safely extract timeslot of a block.
 *
 * NOTE: it may fail if encoding is invalid.
 */
function extractTimeSlot(block: Block) {
  try {
    return block.header.timeSlotIndex;
  } catch {
    return tryAsTimeSlot(2 ** 32 - 1);
  }
}
