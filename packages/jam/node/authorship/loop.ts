import { setTimeout } from "node:timers/promises";
import {
  type Block,
  type Epoch,
  type PerValidator,
  type SignedTicket,
  type TimeSlot,
  tryAsTimeSlot,
  tryAsValidatorIndex,
} from "@typeberry/block";
import type { ChainSpec } from "@typeberry/config";
import type { BandersnatchKey, BandersnatchSecretSeed, Blake2b, Ed25519SecretSeed, keccak } from "@typeberry/crypto";
import type { BlocksDb, SerializedStatesDb } from "@typeberry/database";
import { type TicketValidator, VerifiedTicketPool } from "@typeberry/jamnp-s";
import { BandernsatchWasm } from "@typeberry/safrole/bandersnatch-wasm.js";
import type { ValidatorData } from "@typeberry/state";
import { Logger, tryAsU64, type U32 } from "@typeberry/utils";
import { BlockGenerator } from "./block-generator.js";
import { type EpochData, EpochTracker } from "./epoch-tracker.js";
import { TicketGenerator } from "./ticket-generator/index.js";
import { BandersnatchTicketValidator } from "./ticket-validator.js";

const logger = Logger.new(import.meta.filename, "author");

export type AuthorshipCallbacks = {
  onBlock(block: Block): Promise<void>;
  onTickets(epochIndex: Epoch, tickets: SignedTicket[]): void;
  onReplaceTicketPool(epochIndex: Epoch, tickets: SignedTicket[]): void;
};

export type AuthorshipHandle = {
  ticketValidator: TicketValidator;
  stop(): Promise<void>;
};

export async function startAuthorship(params: {
  chainSpec: ChainSpec;
  blake2b: Blake2b;
  keccakHasher: keccak.KeccakHasher;
  blocks: BlocksDb;
  states: SerializedStatesDb;
  keys: { bandersnatch: BandersnatchSecretSeed; ed25519: Ed25519SecretSeed }[];
  isFastForward: boolean;
  callbacks: AuthorshipCallbacks;
}): Promise<AuthorshipHandle> {
  const { chainSpec, blake2b, keccakHasher, blocks, states, keys, isFastForward, callbacks } = params;
  const bandersnatch = await BandernsatchWasm.new();

  const getBestState = () => {
    const state = states.getState(blocks.getBestHeaderHash());
    if (state === null) {
      throw new Error("Authorship: State for the best block is missing. Terminating.");
    }
    return state;
  };

  const epochTracker = await EpochTracker.new(chainSpec, bandersnatch, blake2b, keys);
  logger.info`👛 Authoring with: ${epochTracker.authoring.getBandersnatchPublicKeys().map((bandersnatchPublic, index) => `\n ${index}: ${bandersnatchPublic}`)}`;

  const generator = BlockGenerator.new({
    chainSpec,
    bandersnatch,
    keccakHasher,
    blake2b,
    blocks,
    states,
  });

  const verifiedPool = VerifiedTicketPool.new();
  const ticketValidator = BandersnatchTicketValidator.new(chainSpec, bandersnatch, getBestState);
  const validatorKeys = epochTracker.authoring.getValidatorKeys().map((x) => ({
    public: x.bandersnatchPublic,
    secret: x.bandersnatchSecret,
  }));
  const ticketGenerator = TicketGenerator.new(chainSpec, validatorKeys);

  const onEpochTickets = async (epochIndex: Epoch, tickets: SignedTicket[], source: string) => {
    logger.log`[E${epochIndex}] Received (${tickets.length}) tickets from ${source}`;
    const result = await ticketValidator.validate(epochIndex, tickets);
    if (result.isOk) {
      verifiedPool.add(epochIndex, result.ok);
    }
    return result;
  };

  const sharedValidator: TicketValidator = {
    async validate(epochIndex, tickets) {
      return onEpochTickets(epochIndex, tickets, "network");
    },
  };

  const abortController = new AbortController();
  const initialState = getBestState();
  const timeSlotHandler = TimeSlotHandler.new(isFastForward, chainSpec, initialState.timeslot);
  let epochData: EpochData | null = null;
  let ticketGeneratorDone = Promise.resolve();

  const loop = (async () => {
    while (!abortController.signal.aborted) {
      const state = getBestState();
      const stateTimeSlot = state.timeslot;
      const newTimeSlot = timeSlotHandler.getCurrentTimeSlot(stateTimeSlot);
      const epochPhase = newTimeSlot % chainSpec.epochLength;

      if (epochData === null || epochTracker.isEpochChanged(stateTimeSlot, newTimeSlot)) {
        const oldEpochData = epochData;
        const epochDataResult = await epochTracker.getEpochData(logger, state, newTimeSlot);
        if (epochDataResult.isError) {
          logger.warn`[#${newTimeSlot}] Could not compute epoch data: ${epochDataResult.details()}`;
          await timeSlotHandler.waitForNextSlot(false, epochPhase, ticketGeneratorDone, abortController.signal);
          continue;
        }
        epochData = epochDataResult.ok;
        const epochIndex = epochData.epoch;
        if (oldEpochData === null) {
          logger.info`🎁 [E${epochIndex}#${newTimeSlot}] starting authorship (state at #${stateTimeSlot})`;
        } else {
          logger.info`🎁 [E${oldEpochData.epoch}#${stateTimeSlot} -> E${epochIndex}#${newTimeSlot}] epoch transition`;
        }

        const tickets = verifiedPool.getForEpoch(epochIndex).map((entry) => entry.ticket);
        callbacks.onReplaceTicketPool(epochIndex, tickets);

        if (epochPhase < chainSpec.contestLength) {
          const generatingForEpoch = epochData.epoch;
          const isEpochStart = epochPhase === 0;
          ticketGeneratorDone = ticketGenerator.generateTickets(state, isEpochStart, async (generated) => {
            if (abortController.signal.aborted || generatingForEpoch !== epochData?.epoch) {
              return;
            }
            const res = await onEpochTickets(generatingForEpoch, generated, "generator");
            if (res.isOk) {
              callbacks.onTickets(generatingForEpoch, generated);
            }
          });
        }
      }

      const logPrefix = `[E${epochData.epoch}#${newTimeSlot}]`;
      const currentSlot = epochData.slots[epochPhase];
      if (currentSlot !== null) {
        const { logId, key, sealPayload } = currentSlot;
        const validatorIndex = getValidatorIndex(key.bandersnatchPublic, state.currentValidatorData);
        if (validatorIndex === null) {
          logger.log`${logPrefix} Not currently validator, yet ${currentSlot.logId} is present.`;
          await timeSlotHandler.waitForNextSlot(false, epochPhase, ticketGeneratorDone, abortController.signal);
          continue;
        }

        logger.log`${logPrefix} Creating block using ${logId} (valIdx: ${validatorIndex})`;
        const currentEpochTickets = verifiedPool.getForEpoch(epochData.epoch);
        const newBlock = await generator.nextBlockView(
          validatorIndex,
          key.bandersnatchSecret,
          sealPayload,
          newTimeSlot,
          [...currentEpochTickets],
        );
        if (abortController.signal.aborted) {
          break;
        }
        logger.trace`${logPrefix} sending block`;
        await callbacks.onBlock(newBlock);
      }

      logger.trace`${logPrefix} awaiting next slot`;
      await timeSlotHandler.waitForNextSlot(
        currentSlot !== null,
        epochPhase,
        ticketGeneratorDone,
        abortController.signal,
      );
    }
  })().catch((e) => {
    if (!abortController.signal.aborted) {
      logger.error`Authorship loop failed: ${e}`;
    }
  });

  return {
    ticketValidator: sharedValidator,
    async stop() {
      abortController.abort();
      await ticketGenerator.destroy();
      await loop;
      logger.info`🎁 Block Authorship finished.`;
    },
  };
}

function getValidatorIndex(key: BandersnatchKey, currentValidatorData: PerValidator<ValidatorData>) {
  const index = currentValidatorData.findIndex((data) => data.bandersnatch.isEqualTo(key));
  return index < 0 ? null : tryAsValidatorIndex(index);
}

function ticketInclusionMargin(chainSpec: ChainSpec): number {
  return Math.ceil(chainSpec.epochLength / chainSpec.maxTicketsPerExtrinsic) + 4;
}

function systemTimeMs(): bigint {
  return process.hrtime.bigint() / 1_000_000n;
}

class TimeSlotHandler {
  private readonly systemStartTimeMs: bigint;
  private readonly stateStartTime: bigint;

  static new(isFastForward: boolean, chainSpec: ChainSpec, stateTimeSlot: TimeSlot) {
    const slotDurationMs = BigInt(chainSpec.slotDuration) * 1_000n;
    return new TimeSlotHandler(
      stateTimeSlot,
      slotDurationMs,
      isFastForward,
      chainSpec.contestLength,
      ticketInclusionMargin(chainSpec),
    );
  }

  private constructor(
    public readonly initialStateTimeSlot: TimeSlot,
    private readonly slotDurationMs: bigint,
    private readonly isFastForward: boolean,
    private readonly contestLength: U32,
    private readonly inclusionMargin: number,
  ) {
    this.systemStartTimeMs = systemTimeMs();
    this.stateStartTime = BigInt(initialStateTimeSlot) * slotDurationMs;
  }

  getCurrentTimeSlot(stateTimeSlot: TimeSlot) {
    return this.isFastForward
      ? tryAsTimeSlot(stateTimeSlot + 1)
      : tryAsTimeSlot(Number(this.getVirtualTimeMs() / this.slotDurationMs));
  }

  async waitForNextSlot(
    wasAuthoring: boolean,
    epochPhase: number,
    ticketGeneratorDone: Promise<void>,
    signal: AbortSignal,
  ) {
    if (signal.aborted) {
      return;
    }
    try {
      if (this.isFastForward) {
        if (epochPhase < this.contestLength && epochPhase + this.inclusionMargin > this.contestLength) {
          await ticketGeneratorDone;
        }
        if (wasAuthoring) {
          return;
        }
        await setTimeout(100, undefined, { signal });
        return;
      }
      const elapsedInSlot = this.getVirtualTimeMs() % this.slotDurationMs;
      const waitMs = elapsedInSlot === 0n ? this.slotDurationMs : this.slotDurationMs - elapsedInSlot;
      await setTimeout(Number(waitMs), undefined, { signal });
    } catch {
      // Aborted
    }
  }

  private getVirtualTimeMs() {
    const timeFromStart = systemTimeMs() - this.systemStartTimeMs;
    return tryAsU64(this.stateStartTime + timeFromStart + this.slotDurationMs);
  }
}
