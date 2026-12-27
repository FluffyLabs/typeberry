import os from "node:os";
import { type SignedTicket, tryAsEpoch } from "@typeberry/block";
import { HashSet } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import type { BandersnatchKey, BandersnatchSecretSeed } from "@typeberry/crypto";
import type { State } from "@typeberry/state";
import bandersnatchVrf from "@typeberry/transition/safrole/bandersnatch-vrf.js";
import { Logger, measure } from "@typeberry/utils";

export type ValidatorKey = {
  secret: BandersnatchSecretSeed;
  public: BandersnatchKey;
};

const TICKET_GENERATION_VALIDATOR_MARGIN = 8;
const TICKET_POOL_RESERVED_CORES = 4;
const TICKET_POOL_MAX_THREADS = 8;
const TICKET_SHARD_SIZE = 16;

const logger = Logger.new(import.meta.filename, "tickets");
const measureTicketGen = measure("ticket:gen");

function ticketMaxThreads(validators: number): number {
  const cores = os.availableParallelism?.() ?? os.cpus().length;
  const availableCores = Math.min(cores - TICKET_POOL_RESERVED_CORES, TICKET_POOL_MAX_THREADS);
  return Math.max(1, Math.min(validators, availableCores));
}

export class TicketGenerator {
  private abortController: AbortController | null = null;
  private destroyed = false;

  static new(chainSpec: ChainSpec, keys: ValidatorKey[]) {
    return new TicketGenerator(chainSpec, keys, ticketMaxThreads(keys.length));
  }

  private constructor(
    private readonly chainSpec: ChainSpec,
    private readonly keys: ValidatorKey[],
    private readonly maxThreads: number,
  ) {}

  async generateTickets(state: State, isEpochStart: boolean, onTickets: (tickets: SignedTicket[]) => Promise<void>) {
    if (this.destroyed) {
      return;
    }

    this.abortController?.abort();
    const controller = new AbortController();
    this.abortController = controller;
    const { signal } = controller;

    const validators = isEpochStart ? state.designatedValidatorData : state.nextValidatorData;
    const entropy = isEpochStart ? state.entropy[1] : state.entropy[2];

    const epoch = tryAsEpoch(Math.floor(state.timeslot / this.chainSpec.epochLength));
    const ringKeys = validators.map((d) => d.bandersnatch);
    const nextKeySet = HashSet.from(ringKeys);
    const validatorKeys = this.keys.filter((k) => nextKeySet.has(k.public));

    const needed =
      Math.ceil(this.chainSpec.epochLength / this.chainSpec.ticketsPerValidator) + TICKET_GENERATION_VALIDATOR_MARGIN;
    const selected = validatorKeys.slice(0, Math.min(validatorKeys.length, needed));

    const keyToIndex = new Map<string, number>();
    for (let i = 0; i < ringKeys.length; i++) {
      keyToIndex.set(ringKeys[i].toString(), i);
    }
    const resolved: { index: number; secret: BandersnatchSecretSeed }[] = [];
    for (const vk of selected) {
      const idx = keyToIndex.get(vk.public.toString());
      if (idx !== undefined) {
        resolved.push({ index: idx, secret: vk.secret });
      }
    }
    if (resolved.length === 0) {
      return;
    }

    const ticketGen = measureTicketGen();
    logger.info`🎫 [E${epoch}] generating tickets for ${resolved.length} validators across ${this.maxThreads} native threads…`;

    try {
      for (let start = 0; start < resolved.length; start += TICKET_SHARD_SIZE) {
        if (signal.aborted) {
          return;
        }
        const shard = resolved.slice(start, start + TICKET_SHARD_SIZE);
        const result = await bandersnatchVrf.generateTickets(
          ringKeys,
          shard.map((r) => r.index),
          shard.map((r) => r.secret),
          entropy,
          this.chainSpec.ticketsPerValidator,
          { maxThreads: this.maxThreads, signal },
        );
        if (signal.aborted) {
          return;
        }
        if (result.isError) {
          logger.warn`A ticket-generation shard returned an invalid proof: ${result.error}`;
          continue;
        }
        await onTickets(result.ok.flat());
      }
      logger.info`🎫 [E${epoch}] ${ticketGen}`;
    } catch (e) {
      if (!signal.aborted) {
        logger.warn`🎫 [E${epoch}] ticket generation failed: ${e}`;
      }
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.abortController?.abort();
    this.abortController = null;
  }
}
