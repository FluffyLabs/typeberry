import type { MessagePort } from "node:worker_threads";
import { type Decode, Decoder, type Encode, Encoder } from "@typeberry/codec";
import { ChainSpec } from "@typeberry/config";
import {
  type BlocksDb,
  BloodberrySerializedStates,
  InMemoryBlocks,
  InMemorySerializedStates,
  type RootDb,
  type SerializedStatesDb,
} from "@typeberry/database";
import {
  BloodberryHybridStates,
  FjallBlocks,
  HybridSerializedStates as FjallHybridSerializedStates,
  FjallRoot,
  FjallStates,
  FjallValuesSession,
} from "@typeberry/database-fjall";
import { Blake2b } from "@typeberry/hash";
import type { WorkerConfig } from "@typeberry/workers-api";
import { ThreadPort, type TransferablePort } from "./port.js";

// Re-exported so the fuzz target can open one keyspace per run and reuse it
// across resets.
export { FjallRoot, FjallValuesSession };

/** Persistent regular-node backend. */
export type PersistentBackend = "fjall";

/** Transferable worker config for persistent regular-node workers. */
export type PersistentWorkerConfig<T> = FjallWorkerConfig<T>;

/** Worker config for node.js, backed by a shared fjall engine. */
export class FjallWorkerConfig<T = void> implements WorkerConfig<T, BlocksDb, SerializedStatesDb> {
  static new<T>({
    nodeName,
    chainSpec,
    workerParams,
    dbPath,
    blake2b,
    ports = new Map(),
    ephemeral = false,
    cacheSizeBytes,
    sharedFjallKeyspace,
  }: {
    nodeName: string;
    chainSpec: ChainSpec;
    workerParams: T;
    dbPath: string;
    blake2b: Blake2b;
    ports?: Map<string, ThreadPort>;
    ephemeral?: boolean;
    cacheSizeBytes?: number;
    sharedFjallKeyspace?: FjallRoot;
  }) {
    return new FjallWorkerConfig(
      nodeName,
      chainSpec,
      workerParams,
      dbPath,
      blake2b,
      ports,
      ephemeral,
      cacheSizeBytes,
      sharedFjallKeyspace,
    );
  }

  /** Restore node config from a transferable config object. */
  static async fromTransferable<T>(decodeParams: Decode<T>, config: TransferableConfig) {
    if (config.databaseBackend !== "fjall") {
      throw new Error(`Expected fjall worker config, got ${config.databaseBackend}.`);
    }
    const { blake2b, chainSpec, workerParams, ports } = await decodeTransferableConfig(decodeParams, config);

    return FjallWorkerConfig.new({
      nodeName: config.nodeName,
      chainSpec,
      workerParams,
      dbPath: config.dbPath,
      blake2b,
      ports,
      cacheSizeBytes: config.cacheSizeBytes,
    });
  }

  private constructor(
    public readonly nodeName: string,
    public readonly chainSpec: ChainSpec,
    public readonly workerParams: T,
    public readonly dbPath: string,
    public readonly blake2b: Blake2b,
    public readonly ports: Map<string, ThreadPort>,
    // Kept for the fuzz/importer path. When set, persist() is skipped.
    public readonly ephemeral: boolean = false,
    public readonly cacheSizeBytes: number | undefined = undefined,
    private readonly sharedFjallKeyspace: FjallRoot | undefined = undefined,
  ) {}

  async openDatabase(
    options: { readonly: boolean } = { readonly: true },
  ): Promise<RootDb<BlocksDb, SerializedStatesDb>> {
    if (this.sharedFjallKeyspace !== undefined && options.readonly) {
      throw new Error("Cannot open a read-only fjall database from a shared writable keyspace.");
    }
    const fjall =
      this.sharedFjallKeyspace ??
      (await FjallRoot.open(this.dbPath, {
        readOnly: options.readonly,
        ephemeral: this.ephemeral,
        cacheSizeBytes: this.cacheSizeBytes,
      }));
    const ownsFjall = this.sharedFjallKeyspace === undefined;
    let blocks: FjallBlocks | null = null;
    let states: FjallStates | null = null;
    try {
      [blocks, states] = await Promise.all([
        FjallBlocks.open(this.chainSpec, fjall),
        FjallStates.open(this.chainSpec, this.blake2b, fjall),
      ]);
    } catch (e) {
      if (ownsFjall) {
        await fjall.close();
      }
      throw e;
    }

    return {
      getBlocksDb: () => {
        if (blocks === null) {
          throw new Error("Fjall database is closed.");
        }
        return blocks;
      },
      getStatesDb: () => {
        if (states === null) {
          throw new Error("Fjall database is closed.");
        }
        return states;
      },
      close: async () => {
        blocks = null;
        states = null;
        if (ownsFjall) {
          await fjall.close();
        }
      },
    };
  }

  /** Convert this config into a thread-transferable object. */
  intoTransferable(paramsCodec: Encode<T>): TransferableConfig {
    return {
      databaseBackend: "fjall",
      nodeName: this.nodeName,
      chainSpec: this.chainSpec,
      workerParams: Encoder.encodeObject(paramsCodec, this.workerParams, this.chainSpec).raw,
      dbPath: this.dbPath,
      workerPorts: Array.from(this.ports.entries()).map(([name, port]) => [name, port.intoTransferable()]),
      cacheSizeBytes: this.cacheSizeBytes,
    };
  }
}

/** Config that's safe to transfer between worker threads. */
export type TransferableConfig = {
  databaseBackend: PersistentBackend;
  nodeName: string;
  chainSpec: ChainSpec;
  workerParams: Uint8Array;
  dbPath: string;
  workerPorts: [string, TransferablePort][];
  cacheSizeBytes?: number;
};

async function decodeTransferableConfig<T>(decodeParams: Decode<T>, config: TransferableConfig) {
  const blake2b = await Blake2b.createHasher();
  const chainSpec = ChainSpec.new(config.chainSpec);
  const workerParams = Decoder.decodeObject(decodeParams, config.workerParams, chainSpec);
  const ports = new Map(config.workerPorts.map(([name, port]) => [name, ThreadPort.fromTransferable(chainSpec, port)]));

  return {
    blake2b,
    chainSpec,
    workerParams,
    ports,
  };
}

/** Restore a persistent worker config from its transferable form. */
export async function persistentConfigFromTransferable<T>(
  decodeParams: Decode<T>,
  config: TransferableConfig,
): Promise<PersistentWorkerConfig<T>> {
  return FjallWorkerConfig.fromTransferable(decodeParams, config);
}

/**
 * Collect the transferable objects (communication ports) embedded in a config.
 *
 * `MessagePort`s can only be transferred, not structurally cloned, so they have to
 * be listed in the `postMessage` transfer list. Omitting them results in a
 * `DataCloneError`.
 */
export function configTransferList(config: TransferableConfig): MessagePort[] {
  return config.workerPorts.map(([, transferable]) => transferable.port);
}

/**
 * In-memory (direct) worker using serialized state database.
 *
 * Note the database is always empty, and needs to be initialized.
 */
export class InMemWorkerConfig<T = undefined> implements WorkerConfig<T, BlocksDb, SerializedStatesDb> {
  static new<T>({
    nodeName,
    chainSpec,
    workerParams,
    blake2b,
  }: {
    nodeName: string;
    chainSpec: ChainSpec;
    workerParams: T;
    blake2b: Blake2b;
  }) {
    return new InMemWorkerConfig(nodeName, chainSpec, workerParams, blake2b);
  }

  private readonly blocks: InMemoryBlocks;
  private readonly states: SerializedStatesDb;

  private constructor(
    public readonly nodeName: string,
    public readonly chainSpec: ChainSpec,
    public readonly workerParams: T,
    public readonly blake2b: Blake2b,
  ) {
    this.blocks = InMemoryBlocks.new();
    this.states =
      process.env.BLOODBERRY_STATE_STORE === "0"
        ? InMemorySerializedStates.withHasher({ chainSpec, blake2b })
        : BloodberrySerializedStates.withHasher({ chainSpec, blake2b });
  }

  async openDatabase(
    _options: { readonly: boolean } = { readonly: true },
  ): Promise<RootDb<BlocksDb, SerializedStatesDb>> {
    // opening/closing db doesn't do anything, we persist the state.
    return {
      getBlocksDb: () => this.blocks,
      getStatesDb: () => this.states,
      close: async () => {},
    };
  }
}

/** Persistent values store backing the hybrid config. */
export type HybridBackend = "fjall";

/**
 * Hybrid worker config for the fuzz target: in-memory blocks and leaf sets,
 * but large values persisted to disk via fjall.
 *
 * fjall opens its keyspace asynchronously, that is why `new` here is async.
 *
 * Like `InMemWorkerConfig`, the blocks and leaf sets are shared across the
 * open/close/reopen dance that genesis init performs, so `openDatabase`
 * returns the same instances and a no-op close. The values store is opened once
 * here and closed by `HybridSerializedStates.close()` at importer teardown.
 *
 * In-process only: it holds shared mutable state (the in-memory leaf
 * dictionary) and so is not thread-transferable. The fuzz target runs the
 * importer in-process via `createImporter`, not in a spawned worker.
 */
export class HybridWorkerConfig<T = undefined> implements WorkerConfig<T, BlocksDb, SerializedStatesDb> {
  static async new<T>({
    nodeName,
    chainSpec,
    workerParams,
    blake2b,
    dbPath,
    ephemeral = false,
    compression = true,
    sharedFjallKeyspace,
  }: {
    nodeName: string;
    chainSpec: ChainSpec;
    workerParams: T;
    blake2b: Blake2b;
    dbPath: string;
    ephemeral?: boolean;
    compression?: boolean;
    /**
     * Reuse an already-open fjall keyspace instead of opening a fresh keyspace.
     * The fuzz target opens one per run and passes it on every reset, so only
     * the in-memory blocks/leaf sets are rebuilt per vector.
     */
    sharedFjallKeyspace?: FjallRoot;
  }): Promise<HybridWorkerConfig<T>> {
    // The values store is created once here and shared across reopen. When a
    // keyspace is given (fuzz reset reuse) we wrap it instead of opening a new one.
    const useBloodberry = process.env.BLOODBERRY_STATE_STORE !== "0";
    const states: SerializedStatesDb = useBloodberry
      ? sharedFjallKeyspace !== undefined
        ? await BloodberryHybridStates.fromRoot(chainSpec, blake2b, sharedFjallKeyspace)
        : await BloodberryHybridStates.new({ spec: chainSpec, blake2b, dbPath, ephemeral })
      : sharedFjallKeyspace !== undefined
        ? await FjallHybridSerializedStates.fromRoot(chainSpec, blake2b, sharedFjallKeyspace)
        : await FjallHybridSerializedStates.new({ spec: chainSpec, blake2b, dbPath, ephemeral });
    return new HybridWorkerConfig(nodeName, chainSpec, workerParams, blake2b, dbPath, ephemeral, compression, states);
  }

  private readonly blocks: InMemoryBlocks;

  private constructor(
    public readonly nodeName: string,
    public readonly chainSpec: ChainSpec,
    public readonly workerParams: T,
    public readonly blake2b: Blake2b,
    public readonly dbPath: string,
    public readonly ephemeral: boolean,
    public readonly compression: boolean,
    private readonly states: SerializedStatesDb,
  ) {
    this.blocks = InMemoryBlocks.new();
  }

  async openDatabase(
    _options: { readonly: boolean } = { readonly: true },
  ): Promise<RootDb<BlocksDb, SerializedStatesDb>> {
    return {
      getBlocksDb: () => this.blocks,
      getStatesDb: () => this.states,
      // Leaf sets and blocks live in memory; the values store is closed via
      // states.close() at importer teardown, so this is a no-op.
      close: async () => {},
    };
  }
}
