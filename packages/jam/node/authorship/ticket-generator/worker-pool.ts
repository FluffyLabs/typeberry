import { Worker } from "node:worker_threads";
import type { EntropyHash } from "@typeberry/block";
import type { SignedTicket } from "@typeberry/block/tickets.js";
import { BytesBlob } from "@typeberry/bytes";
import { type BandersnatchKey, type BandersnatchSecretSeed, SEED_SIZE } from "@typeberry/crypto";
import { buildTicketVrfInputs, parseTicketsBatchOutput } from "@typeberry/transition/safrole/bandersnatch-vrf.js";
import { Logger } from "@typeberry/utils";
import type { TicketGenRequest, TicketGenResponse } from "./protocol.js";

const logger = Logger.new(import.meta.filename, "tickets-pool");

const WORKER_BOOTSTRAP = new URL("./bootstrap-ticket-generator.mjs", import.meta.url);
const TICKET_SHARD_SIZE = 16;

export type ValidatorKey = {
  secret: BandersnatchSecretSeed;
  public: BandersnatchKey;
};

type PendingTask = {
  request: TicketGenRequest;
  resolve: (signatures: Uint8Array) => void;
  reject: (err: Error) => void;
};

/** Fixed-size FIFO worker_threads pool for parallel ring-VRF ticket generation. */
export class TicketGeneratorPool {
  private readonly workers: Worker[];
  private readonly idle: Worker[];
  private readonly queue: PendingTask[] = [];
  private readonly inflight = new Map<number, { worker: Worker; task: PendingTask }>();
  private nextId = 1;
  private destroyed = false;

  private constructor(workers: Worker[]) {
    this.workers = workers;
    this.idle = [...workers];
    for (const worker of workers) {
      worker.on("message", (reply: TicketGenResponse) => {
        const entry = this.inflight.get(reply.id);
        if (entry === undefined) {
          return;
        }
        this.inflight.delete(reply.id);
        if (reply.ok) {
          entry.task.resolve(reply.signatures);
        } else {
          entry.task.reject(new Error(reply.error));
        }
        if (!this.destroyed) {
          this.idle.push(entry.worker);
          this.pump();
        }
      });
      worker.on("error", (err) => {
        for (const [id, entry] of this.inflight) {
          if (entry.worker === worker) {
            this.inflight.delete(id);
            entry.task.reject(err instanceof Error ? err : new Error(String(err)));
          }
        }
      });
    }
  }

  get workerCount(): number {
    return this.workers.length;
  }

  static create(workerCount: number): TicketGeneratorPool {
    const workers = Array.from({ length: workerCount }, () => new Worker(WORKER_BOOTSTRAP));
    return new TicketGeneratorPool(workers);
  }

  private run(params: Omit<TicketGenRequest, "id">): Promise<Uint8Array> {
    if (this.destroyed) {
      return Promise.reject(new Error("TicketGeneratorPool has been destroyed"));
    }
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.queue.push({ request: { ...params, id }, resolve, reject });
      this.pump();
    });
  }

  private pump(): void {
    while (this.idle.length > 0 && this.queue.length > 0) {
      const worker = this.idle.shift();
      const task = this.queue.shift();
      if (worker === undefined || task === undefined) {
        break;
      }
      this.inflight.set(task.request.id, { worker, task });
      worker.postMessage(task.request);
    }
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    const err = new Error("TicketGeneratorPool destroyed");
    while (this.queue.length > 0) {
      this.queue.shift()?.reject(err);
    }
    for (const entry of this.inflight.values()) {
      entry.task.reject(err);
    }
    this.inflight.clear();
    this.idle.length = 0;
    await Promise.all(this.workers.map((w) => w.terminate()));
  }

  async generate(
    ringKeys: BandersnatchKey[],
    validatorKeys: ValidatorKey[],
    entropy: EntropyHash,
    ticketsPerValidator: number,
    onShardTickets: (tickets: SignedTicket[]) => Promise<void>,
  ): Promise<void> {
    const keyToIndex = new Map<string, number>();
    for (let i = 0; i < ringKeys.length; i++) {
      keyToIndex.set(ringKeys[i].toString(), i);
    }
    const resolved: { index: number; secret: BandersnatchSecretSeed }[] = [];
    for (const vk of validatorKeys) {
      const idx = keyToIndex.get(vk.public.toString());
      if (idx !== undefined) {
        resolved.push({ index: idx, secret: vk.secret });
      }
    }
    if (resolved.length === 0) {
      return;
    }

    const { inputsData, vrfInputDataLen } = buildTicketVrfInputs(entropy, ticketsPerValidator);
    const ringKeysData = BytesBlob.blobFromParts(ringKeys.map((k) => k.raw)).raw;

    const runShard = (shard: { index: number; secret: BandersnatchSecretSeed }[]) => {
      const indices = Uint32Array.from(shard.map((r) => r.index));
      const secretSeedsData = BytesBlob.blobFromParts(shard.map((r) => r.secret.raw)).raw;
      return this.run({
        ringKeysData,
        proverKeyIndices: indices,
        secretSeedsData,
        secretSeedDataLen: SEED_SIZE,
        inputsData,
        vrfInputDataLen,
      })
        .then((signatures) => {
          const parsed = parseTicketsBatchOutput(signatures, indices.length, ticketsPerValidator);
          if (parsed.isError) {
            logger.warn`A ticket-generation shard returned an invalid proof: ${parsed.error}`;
            return;
          }
          return onShardTickets(parsed.ok.flat());
        })
        .catch((e) => {
          if (!this.destroyed) {
            logger.warn`A ticket-generation shard failed: ${e}`;
          }
        });
    };

    const shardSize = Math.min(resolved.length, TICKET_SHARD_SIZE);
    const waveSize = shardSize * this.workerCount;
    for (let waveStart = 0; waveStart < resolved.length; waveStart += waveSize) {
      const wave: Promise<void>[] = [];
      const waveEnd = Math.min(waveStart + waveSize, resolved.length);
      for (let start = waveStart; start < waveEnd; start += shardSize) {
        wave.push(runShard(resolved.slice(start, start + shardSize)));
      }
      await Promise.all(wave);
    }
  }
}
