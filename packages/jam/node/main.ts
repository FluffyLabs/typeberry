import type { Block, HeaderHash, StateRootHash } from "@typeberry/block";
import { Bytes } from "@typeberry/bytes";
import { type ChainSpec, CURRENT_VERSION } from "@typeberry/config";
import { parseBootnode } from "@typeberry/config/node/index.js";
import { Blake2b, ed25519, HASH_SIZE, initWasm, keccak } from "@typeberry/crypto";
import { deriveBandersnatchSecretKey, deriveEd25519SecretKey, trivialSeed } from "@typeberry/crypto/key-derivation.js";
import { type BlocksDb, InMemoryRootDb, type RootDb, type SerializedStatesDb } from "@typeberry/database";
import { type FjallRoot, FjallRootDb } from "@typeberry/database/fjall/index.js";
import { setup as setupNetwork } from "@typeberry/jamnp-s";
import type { StateEntries } from "@typeberry/state/merkleization/index.js";
import { TransitionHasher } from "@typeberry/transition";
import { Result, resultToString, tryAsU32, version } from "@typeberry/utils";
import { startAuthorship } from "./authorship/loop.js";
import { getChainSpec, getDatabasePath, initializeDatabase, logger } from "./common.js";
import { logHostEnvironment } from "./host-environment.js";
import { DummyFinalizer } from "./importer/finality.js";
import { Importer } from "./importer/importer.js";
import type { JamConfig } from "./jam-config.js";

const zeroHash = Bytes.zero(HASH_SIZE).asOpaque<StateRootHash>();

export type StateBackend = "fjall" | "fjall-hybrid";

export type NodeOptions = {
  initGenesisFromAncestry?: boolean;
  dummyFinalityDepth?: number;
  pruneBlocks?: boolean;
  /** Skip fsync on fjall (only safe for throwaway DBs like fuzzing). */
  ephemeral?: boolean;
  /** Persistent backend used when `databaseBasePath` is set. Defaults to fjall. */
  stateBackend?: StateBackend;
  /** Reuse an already-open fjall keyspace (used by fuzz targets). */
  sharedFjallKeyspace?: FjallRoot;
};

export type NodeApi = {
  chainSpec: ChainSpec;
  rootDb: RootDb<BlocksDb, SerializedStatesDb>;
  getStateEntries(hash: HeaderHash): Promise<StateEntries | null>;
  importBlock(block: Block): Promise<Result<StateRootHash, string>>;
  getBestStateRootHash(): Promise<StateRootHash>;
  close(): Promise<void>;
};

export async function main(
  config: JamConfig,
  withRelPath: (v: string) => string,
  options: NodeOptions = {},
): Promise<NodeApi> {
  await initWasm();

  logger.info`🫐 Typeberry ${version}. GP: ${CURRENT_VERSION}`;
  logger.info`🎸 Starting node: ${config.nodeName}.`;
  logHostEnvironment(logger);
  logger.info`🖥️ PVM Backend: Ananas.`;

  const chainSpec = getChainSpec(config.node.flavor);
  const blake2b = await Blake2b.createHasher();
  const keccakHasher = await keccak.KeccakHasher.create();
  const nodeName = config.nodeName;
  const dbBackend = config.node.databaseBasePath === undefined ? "in-memory" : (options.stateBackend ?? "fjall");
  logger.info`🗄️ States DB: ${dbBackend}.`;

  const { dbPath, genesisHeaderHash } = getDatabasePath(
    blake2b,
    nodeName,
    config.node.chainSpec.genesisHeader,
    withRelPath(config.node.databaseBasePath ?? "<in-memory>"),
  );

  logger.info`🛢️ Opening database at ${dbPath}`;
  const rootDb: RootDb<BlocksDb, SerializedStatesDb> =
    dbBackend === "in-memory"
      ? InMemoryRootDb.open(chainSpec, blake2b)
      : await FjallRootDb.open({
          chainSpec,
          blake2b,
          dbPath,
          ephemeral: options.ephemeral,
          hybrid: dbBackend === "fjall-hybrid",
          sharedRoot: options.sharedFjallKeyspace,
        });

  try {
    await initializeDatabase(chainSpec, blake2b, genesisHeaderHash, rootDb, config.node.chainSpec, config.ancestry, {
      initGenesisFromAncestry: options.initGenesisFromAncestry,
    });
  } catch (e) {
    await rootDb.close().catch((closeError) => {
      logger.warn`Failed to close database after initialization error: ${closeError}`;
    });
    throw e;
  }

  const blocks = rootDb.getBlocksDb();
  const states = rootDb.getStatesDb();

  const dummyFinalityDepth = options.dummyFinalityDepth ?? (config.devValidatorIndex !== null ? 100 : 0);
  const finalizer = dummyFinalityDepth > 0 ? DummyFinalizer.create(blocks, dummyFinalityDepth) : undefined;
  const hasher = TransitionHasher.new(keccakHasher, blake2b);

  const importer = Importer.open({
    spec: chainSpec,
    hasher,
    logger,
    blocks,
    states,
    options: {
      initGenesisFromAncestry: options.initGenesisFromAncestry,
      finalizer,
      pruneBlocks: options.pruneBlocks ?? false,
    },
  });
  await importer.prepareForNextEpoch();

  // Serialize block imports so concurrent callers (network, authorship, CLI) never race.
  let importQueue: Promise<unknown> = Promise.resolve();
  let onBestHeader: ((header: { hash: HeaderHash; data: Block["header"] }) => void) | null = null;

  const importBlockSerialized = (block: Block): Promise<Result<StateRootHash, string>> => {
    const run = importQueue.then(async () => {
      const res = await importer.importBlockWithStateRoot(block);
      if (res.isError) {
        const errMsg = resultToString(res);
        return Result.error(errMsg, () => errMsg);
      }
      const bestHash = blocks.getBestHeaderHash();
      const bestHeader = blocks.getHeader(bestHash);
      if (bestHeader !== null && onBestHeader !== null) {
        onBestHeader({ hash: bestHash, data: bestHeader });
      }
      return res;
    });
    importQueue = run.catch(() => {});
    return run;
  };

  // Start networking if configured.
  const networkConfig = config.network;
  const networkHandle =
    networkConfig !== null
      ? await (async () => {
          const { key: keySeed, host, port, bootnodes } = networkConfig;
          const key = await ed25519.privateKey(keySeed);
          logger.info`🛜 Listening at ${host}:${port}`;
          const net = await setupNetwork(
            { host, port },
            genesisHeaderHash,
            key,
            bootnodes
              .map((b) => parseBootnode(b.toString()))
              .filter((node) => node.host !== host || node.port !== port),
            chainSpec,
            blocks,
            async (newBlocks) => {
              for (const block of newBlocks) {
                await importBlockSerialized(block);
              }
            },
          );
          onBestHeader = (header) => {
            net.syncTask.broadcastHeader(header);
          };
          return net;
        })()
      : (() => {
          logger.log`🛜 Networking off: no config`;
          return null;
        })();

  // Start authorship only when enabled, deriving dev validator keys lazily.
  const authorshipHandle = config.isAuthoring
    ? await (async () => {
        logger.info`✍️  Starting block generator.`;
        const validatorIndex = config.devValidatorIndex ?? "all";
        const keys =
          validatorIndex === "all"
            ? Array.from({ length: chainSpec.validatorsCount }, (_, i) => {
                const seed = trivialSeed(tryAsU32(i));
                return {
                  bandersnatch: deriveBandersnatchSecretKey(seed, blake2b),
                  ed25519: deriveEd25519SecretKey(seed, blake2b),
                };
              })
            : [
                (() => {
                  const seed = trivialSeed(tryAsU32(validatorIndex));
                  return {
                    bandersnatch: deriveBandersnatchSecretKey(seed, blake2b),
                    ed25519: deriveEd25519SecretKey(seed, blake2b),
                  };
                })(),
              ];
        return startAuthorship({
          chainSpec,
          blake2b,
          keccakHasher,
          blocks,
          states,
          keys,
          isFastForward: config.isFastForward,
          callbacks: {
            onBlock: async (block) => {
              logger.log`✍️  Produced block at ${block.header.timeSlotIndex}`;
              await importBlockSerialized(block);
            },
            onTickets: (epochIndex, tickets) => {
              if (networkHandle !== null) {
                for (const ticket of tickets) {
                  networkHandle.ticketTask.addTicket(epochIndex, ticket);
                }
              }
            },
            onReplaceTicketPool: (epochIndex, tickets) => {
              if (networkHandle !== null) {
                networkHandle.ticketTask.replacePool(epochIndex, tickets);
              }
            },
          },
        });
      })()
    : (() => {
        logger.log`✍️  Authorship off: disabled`;
        return null;
      })();

  if (networkHandle !== null) {
    if (authorshipHandle !== null) {
      networkHandle.ticketTask.setTicketValidator(authorshipHandle.ticketValidator);
    }
    try {
      await networkHandle.start();
    } catch (e) {
      await authorshipHandle?.stop().catch(() => {});
      await importer.close().catch(() => {});
      await rootDb.close().catch(() => {});
      throw e;
    }
  }
  authorshipHandle?.start();

  return {
    chainSpec,
    rootDb,
    importBlock: importBlockSerialized,
    async getStateEntries(hash: HeaderHash) {
      return importer.getStateEntries(hash);
    },
    async getBestStateRootHash() {
      return importer.getBestStateRootHash() ?? zeroHash;
    },
    async close() {
      if (authorshipHandle !== null) {
        logger.log`[main] ☠️  Closing the authorship module`;
        await authorshipHandle.stop();
      }
      onBestHeader = null;
      if (networkHandle !== null) {
        logger.log`[main] ☠️  Closing the networking module`;
        await networkHandle.stop();
      }
      logger.log`[main] ☠️ Closing the importer`;
      await importQueue;
      await importer.close();
      logger.log`[main] 🛢️ Closing the database`;
      await rootDb.close();
      logger.info`[main] ✅ Done.`;
    },
  };
}
