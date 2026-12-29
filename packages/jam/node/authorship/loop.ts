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
import type { ValidatorData } from "@typeberry/state";
import { Logger, tryAsU64, type U32 } from "@typeberry/utils";
import { BlockGenerator } from "./block-generator.js";
import { type EpochData, EpochTracker } from "./epoch-tracker.js";
import { TicketGenerator } from "./ticket-generator.js";
import { BandersnatchTicketValidator } from "./ticket-validator.js";

const logger = Logger.new(import.meta.filename, "author");

export type AuthorshipCallbacks = {
  onBlock(block: Block): Promise<void>;
  onTickets(epochIndex: Epoch, tickets: SignedTicket[]): void;
  onReplaceTicketPool(epochIndex: Epoch, tickets: SignedTicket[]): void;
};

export type AuthorshipHandle = {
  ticketValidator: TicketValidator;
  start(): void;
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

  const getBestState = () => {
    const state = states.getState(blocks.getBestHeaderHash());
    if (state === null) {
      throw new Error("Authorship: State for the best block is missing. Terminating.");
    }
    return state;
  };

  const epochTracker = await EpochTracker.new(chainSpec, blake2b, keys);
  logger.info`👛 Authoring with: ${epochTracker.authoring.getBandersnatchPublicKeys().map((bandersnatchPublic, index) => `\n ${index}: ${bandersnatchPublic}`)}`;

  const generator = BlockGenerator.new({
    chainSpec,
    keccakHasher,
    blake2b,
    blocks,
    states,
  });

  const verifiedPool = VerifiedTicketPool.new();
  const ticketValidator = BandersnatchTicketValidator.new(chainSpec, getBestState);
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
  let loop: Promise<void> = Promise.resolve();
  let started = false;

  const runLoop = async () => {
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
        const newBlock = await generator.nextBlock(validatorIndex, key.bandersnatchSecret, sealPayload, newTimeSlot, [
          ...currentEpochTickets,
        ]);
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
  };

  return {
    ticketValidator: sharedValidator,
    start() {
      if (started || abortController.signal.aborted) {
        return;
      }
      started = true;
      loop = runLoop().catch((e) => {
        if (!abortController.signal.aborted) {
          logger.error`Authorship loop failed: ${e}`;
        }
      });
    },
    async stop() {
      abortController.abort();
      ticketGenerator.destroy();
      await loop;
      await ticketGeneratorDone;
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

export class TimeSlotHandler {
  private readonly systemStartTimeMs: bigint;
  private readonly stateStartTime: bigint;

  static new(
    isFastForward: boolean,
    chainSpec: ChainSpec,
    stateTimeSlot: TimeSlot,
    nowMs: () => bigint = systemTimeMs,
  ) {
    const slotDurationMs = BigInt(chainSpec.slotDuration) * 1_000n;
    return new TimeSlotHandler(
      stateTimeSlot,
      slotDurationMs,
      isFastForward,
      chainSpec.contestLength,
      ticketInclusionMargin(chainSpec),
      nowMs,
    );
  }

  private constructor(
    public readonly initialStateTimeSlot: TimeSlot,
    private readonly slotDurationMs: bigint,
    private readonly isFastForward: boolean,
    private readonly contestLength: U32,
    private readonly inclusionMargin: number,
    private readonly nowMs: () => bigint,
  ) {
    this.systemStartTimeMs = nowMs();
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
    sleep: (ms: number, signal: AbortSignal) => Promise<void> = async (ms, sig) => {
      await setTimeout(ms, undefined, { signal: sig });
    },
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
        await sleep(100, signal);
        return;
      }
      // Compute the exact target boundary for the next slot and loop until
      // virtual time has reached it. Node's `setTimeout` can resolve up to ~1ms
      // early relative to `hrtime`, which would otherwise re-author the same
      // slot and then sleep across the entire next slot.
      const targetVirtualTimeMs = (this.getVirtualTimeMs() / this.slotDurationMs + 1n) * this.slotDurationMs;
      while (!signal.aborted) {
        const remainingMs = targetVirtualTimeMs - this.getVirtualTimeMs();
        if (remainingMs <= 0n) {
          break;
        }
        await sleep(Number(remainingMs), signal);
      }
    } catch {
      // Aborted
    }
  }

  private getVirtualTimeMs() {
    const timeFromStart = this.nowMs() - this.systemStartTimeMs;
    return tryAsU64(this.stateStartTime + timeFromStart + this.slotDurationMs);
  }
}
