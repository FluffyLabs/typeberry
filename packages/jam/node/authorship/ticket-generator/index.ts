import os from "node:os";
import { type SignedTicket, tryAsEpoch } from "@typeberry/block";
import { HashSet } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import type { State } from "@typeberry/state";
import { Logger, measure } from "@typeberry/utils";
import { TicketGeneratorPool, type ValidatorKey } from "./worker-pool.js";

export type { ValidatorKey };

const TICKET_GENERATION_VALIDATOR_MARGIN = 8;
const TICKET_POOL_RESERVED_CORES = 4;
const TICKET_POOL_MAX_WORKERS = 8;

const logger = Logger.new(import.meta.filename, "tickets");
const measureTicketGen = measure("ticket:gen");

function ticketPoolWorkerCount(validators: number): number {
  const cores = os.availableParallelism?.() ?? os.cpus().length;
  const availableCores = Math.min(cores - TICKET_POOL_RESERVED_CORES, TICKET_POOL_MAX_WORKERS);
  const requiredCores = Math.min(validators, availableCores);
  return Math.max(1, requiredCores);
}

export class TicketGenerator {
  static new(chainSpec: ChainSpec, keys: ValidatorKey[]) {
    const pool = TicketGeneratorPool.create(ticketPoolWorkerCount(keys.length));
    return new TicketGenerator(chainSpec, keys, pool);
  }

  private constructor(
    private readonly chainSpec: ChainSpec,
    private readonly keys: ValidatorKey[],
    private readonly pool: TicketGeneratorPool,
  ) {}

  async generateTickets(state: State, isEpochStart: boolean, onTickets: (tickets: SignedTicket[]) => Promise<void>) {
    const validators = isEpochStart ? state.designatedValidatorData : state.nextValidatorData;
    const entropy = isEpochStart ? state.entropy[1] : state.entropy[2];

    const epoch = tryAsEpoch(Math.floor(state.timeslot / this.chainSpec.epochLength));
    const ringKeys = validators.map((d) => d.bandersnatch);
    const nextKeySet = HashSet.from(ringKeys);
    const validatorKeys = this.keys.filter((k) => nextKeySet.has(k.public));

    const needed =
      Math.ceil(this.chainSpec.epochLength / this.chainSpec.ticketsPerValidator) + TICKET_GENERATION_VALIDATOR_MARGIN;
    const selected = validatorKeys.slice(0, Math.min(validatorKeys.length, needed));

    const ticketGen = measureTicketGen();
    logger.info`🎫 [E${epoch}] generating tickets for ${selected.length} validators across ${this.pool.workerCount} worker threads…`;

    try {
      await this.pool.generate(ringKeys, selected, entropy, this.chainSpec.ticketsPerValidator, onTickets);
      logger.info`🎫 [E${epoch}] ${ticketGen}`;
    } catch (e) {
      logger.warn`🎫 [E${epoch}] ticket generation failed: ${e}`;
    }
  }

  async destroy(): Promise<void> {
    await this.pool.destroy();
  }
}
