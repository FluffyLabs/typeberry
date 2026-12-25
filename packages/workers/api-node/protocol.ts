import { EventEmitter } from "node:events";
import { MessageChannel, type MessagePort, parentPort, Worker } from "node:worker_threads";
import type { Decode, Encode } from "@typeberry/codec";
import { assertNever, Level, Logger } from "@typeberry/utils";

/** Minimal listener helper replacing removed `@typeberry/listener` until workers collapse in Phase 6. */
export class Listener<T> {
  private readonly emitter = new EventEmitter();
  emit(data: T) {
    this.emitter.emit("e", data);
  }
  on(listener: (d: T) => void) {
    this.emitter.on("e", listener);
    return this;
  }
  onceDone(listener: () => void) {
    this.emitter.once("d", listener);
    return this;
  }
  markDone() {
    this.emitter.emit("d");
    this.emitter.removeAllListeners();
  }
  callbackHandler(): (req: T) => Promise<void> {
    return async (req) => {
      setImmediate(() => this.emit(req));
    };
  }
}

import { Channel } from "@typeberry/workers-api";
import type { Api, Internal, LousyProtocol } from "@typeberry/workers-api/types.js";
import {
  configTransferList,
  type PersistentWorkerConfig,
  persistentConfigFromTransferable,
  type TransferableConfig,
} from "./config.js";
import { logHeapLimit, workerResourceLimits } from "./host-environment.js";
import { ThreadPort } from "./port.js";

const logger = Logger.new(import.meta.filename, "workers");

/** Type of the control plane message. */
export enum WorkerControlPlaneMsg {
  /** Transfers a communication port to some other thread. */
  CommunicationPort = 0,
  /** Transfers worker configuration. */
  Config = 1,
}

export type ThreadComms = {
  /** Name of the thread we can communicate with. */
  threadName: string;
  /** Communication port. */
  port: MessagePort;
};
/** Control plane message. Received received from parent thread, only on `parentPort`. */
export type WorkerControlPlane =
  | ({
      /** Direct communication port with some other thread. */
      kind: WorkerControlPlaneMsg.CommunicationPort;
    } & ThreadComms)
  | {
      /** Configuration object for a worker and parent-thread communication port. */
      kind: WorkerControlPlaneMsg.Config;
      /** Main thread communication port. */
      parentPort: MessagePort;
      /** Configuration object. */
      config: TransferableConfig;
    };

function isControlPlane(data: unknown): data is WorkerControlPlane {
  const isObject = data !== null && typeof data === "object";
  if (!isObject) {
    return false;
  }

  if ("kind" in data && typeof data.kind === "number" && WorkerControlPlaneMsg[data.kind] !== undefined) {
    return true;
  }

  return false;
}

/**
 * Invoked by the main thread, to spawn a worker thread and initiate communication channel.
 */
export function spawnWorker<To, From, Params>(
  protocol: LousyProtocol<To, From>,
  bootstrapPath: URL,
  config: PersistentWorkerConfig<Params>,
  paramsEncoder: Encode<Params>,
): {
  api: Api<typeof protocol>;
  worker: Worker;
  workerFinished: Promise<void>;
} {
  logger.trace`Spawning ${protocol.name} child worker.`;

  const channel = new MessageChannel();
  const worker = new Worker(bootstrapPath, { resourceLimits: workerResourceLimits() });

  const msg: WorkerControlPlane = {
    kind: WorkerControlPlaneMsg.Config,
    parentPort: channel.port2,
    config: config.intoTransferable(paramsEncoder),
  };

  logger.trace`(${protocol.name}) <-- config`;
  // send the config down to the worker. We need to transfer the parent
  // communication port as well as any inter-worker ports carried in the config,
  // otherwise structured clone fails with a `DataCloneError`.
  worker.postMessage(msg, [msg.parentPort, ...configTransferList(msg.config)]);

  const workerFinished = new Promise<void>((resolve, reject) => {
    worker.once("error", reject);
    worker.once("exit", (exitCode) => {
      if (exitCode === 0) {
        resolve();
      } else {
        reject(new Error(`(${protocol.name}) exit code: ${exitCode}`));
      }
    });
  });

  // now return communication channel with that worker
  const txPort = ThreadPort.new(config.chainSpec, channel.port1);
  return {
    api: Channel.tx(protocol, txPort),
    worker,
    workerFinished,
  };
}

/**
 * Initialize worker thread by awaiting the config message.
 */
export async function initWorker<To, From, Params>(
  protocol: LousyProtocol<To, From>,
  paramsDecoder: Decode<Params>,
): Promise<{
  config: PersistentWorkerConfig<Params>;
  comms: Internal<typeof protocol>;
  threadComms: Listener<ThreadComms>;
}> {
  // configure logger inside a worker thread
  Logger.configureAll(process.env.JAM_LOG ?? "", Level.LOG);

  logger.trace`Worker ${protocol.name} starting.`;
  logHeapLimit(logger, protocol.name);

  return new Promise((resolve, reject) => {
    const workerParentPort = parentPort;
    if (workerParentPort === null) {
      throw new Error(`Unable to start ${protocol.name} worker. Not running in a worker thread!`);
    }

    workerParentPort.once("close", () => reject(new Error(`(${protocol.name}) parent port closed too early`)));

    let isResolved = false;
    const threadComms = new Listener<ThreadComms>();
    workerParentPort.on("message", async (msg) => {
      if (!isControlPlane(msg)) {
        logger.error`--> (${protocol.name}) received unexpected message: ${msg}`;
        return;
      }

      if (msg.kind === WorkerControlPlaneMsg.CommunicationPort) {
        logger.trace`--> (${protocol.name}) received comms port with ${msg.threadName}.`;
        threadComms.emit(msg);
        return;
      }

      if (msg.kind === WorkerControlPlaneMsg.Config) {
        if (isResolved) {
          logger.error`--> (${protocol.name}) ignoring duplicated config message.`;
          return;
        }

        logger.trace`--> (${protocol.name}) received configuration.`;
        isResolved = true;
        try {
          const config = await persistentConfigFromTransferable(paramsDecoder, msg.config);
          const rxPort = ThreadPort.new(config.chainSpec, msg.parentPort);
          const comms = Channel.rx(protocol, rxPort);

          resolve({
            config,
            comms,
            threadComms,
          });
        } catch (e) {
          reject(e);
        }
        return;
      }

      assertNever(msg.kind);
    });
  });
}
