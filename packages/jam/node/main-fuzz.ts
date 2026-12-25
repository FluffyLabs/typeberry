import { rm } from "node:fs/promises";
import { type BlockView, Header, type HeaderHash, type StateRootHash, type TimeSlot } from "@typeberry/block";
import { Bytes } from "@typeberry/bytes";
import { Encoder } from "@typeberry/codec";
import { PvmBackend } from "@typeberry/config";
import { v1 as fuzzV1 } from "@typeberry/fuzz-proto";
import { startIpcServer } from "@typeberry/fuzz-proto/ipc-server.js";
import { HASH_SIZE } from "@typeberry/hash";
import { Logger } from "@typeberry/logger";
import { tryAsU32 } from "@typeberry/numbers";
import { StateEntries } from "@typeberry/state-merkleization";
import { type Closer, CURRENT_VERSION, Result, version } from "@typeberry/utils";
import { FjallRoot, logHostEnvironment } from "@typeberry/workers-api-node";
import { getChainSpec } from "./common.js";
import type { JamConfig } from "./jam-config.js";
import type { NodeApi } from "./main.js";
import { mainImporter, type StateBackend } from "./main-importer.js";

export type FuzzConfig = {
  version: number;
  jamNodeConfig: JamConfig;
  socket: string | null;
  initGenesisFromAncestry: boolean;
};

const logger = Logger.new(import.meta.filename, "fuzztarget");

/** Dedicated subdirectory under the configured base path that the fuzzer owns and wipes. */
const FUZZ_DB_SUBDIR = "typeberry-fuzz-db";

const FUZZ_DB_FJALL: StateBackend = "fjall-hybrid";
const FUZZ_DB_OPTIONS: string[] = [FUZZ_DB_FJALL, "fjall"];

/** The partitions used by FjallBlocks and FjallStates in the full-fjall backend. */
const FUZZ_FJALL_PARTITIONS = ["headers", "extrinsics", "postStateRoots", "states", "values"] as const;
/**
 * Size of the fjall block-cache for the fuzz session. The keyspace stays open
 * across resets, so this cache is what keeps the resident memory bounded.
 */
const FUZZ_FJALL_CACHE_BYTES = 128 * 1024 * 1024;
/** Rebuild reused fjall keyspaces every N resets to limit LSM write/read amplification. */
const REBUILD_FJALL_KEYSPACE_EVERY = 50;

/**
 * Resolve the directory the fuzzer should use for its on-disk database, or
 * `undefined` for an in-memory database. The dedicated `FUZZ_DB_SUBDIR` is
 * appended so we only ever wipe a directory the fuzzer owns, never the base
 * path the harness handed us.
 *
 * The empty / "undefined" guards are defensive: the env flow already normalizes via fuzzDatabaseBasePath,
 * but the CLI fuzz-target path can set databaseBasePath directly without going through fuzz-env's normalization.
 */
export function resolveFuzzDbBase(configured: string | undefined): string | undefined {
  if (configured === undefined) {
    return undefined;
  }
  const trimmed = configured.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "undefined") {
    return undefined;
  }
  return `${trimmed}/${FUZZ_DB_SUBDIR}`;
}

/** Recursively remove the fuzzer's database directory. No-op if it is absent. */
export async function wipeFuzzDb(base: string): Promise<void> {
  await rm(base, { recursive: true, force: true });
}

export function getFuzzDetails() {
  return {
    nodeName: "@typeberry/jam",
    nodeVersion: fuzzV1.Version.tryFromString(version),
    gpVersion: fuzzV1.Version.tryFromString(CURRENT_VERSION),
  };
}

export async function mainFuzz(fuzzConfig: FuzzConfig, withRelPath: (v: string) => string): Promise<{ close: Closer }> {
  logger.info`💨 Fuzzer V${fuzzConfig.version} starting up.`;
  logger.info`🖥️ PVM Backend: ${PvmBackend[fuzzConfig.jamNodeConfig.pvmBackend]}.`;
  logHostEnvironment(logger);

  const { jamNodeConfig: config } = fuzzConfig;

  const fuzzDbBase = resolveFuzzDbBase(config.node.databaseBasePath);

  const rawFuzzDb = process.env.JAM_FUZZ_DB?.trim() ?? "";
  const hybridStateBackend = rawFuzzDb === "" ? FUZZ_DB_FJALL : rawFuzzDb;
  if (!isValidStateBackend(hybridStateBackend)) {
    throw new Error(`JAM_FUZZ_DB must be one of: ${FUZZ_DB_OPTIONS} (got: "${rawFuzzDb}").`);
  }
  if (fuzzDbBase !== undefined) {
    logger.info`🗄️ Fuzz persistent backend: ${hybridStateBackend}.`;
  }

  let runningNode: NodeApi | null = null;
  // The fjall keyspace is opened once per fuzz session and reused on every
  // reset, because opening it is the slow part.
  let fjallKeyspace: FjallRoot | null = null;
  // Track how many times resetState has been called for periodic fjall keyspace rebuilds.
  let resetCount = 0;
  // Set when close() starts. Guards resetState so a fuzz command arriving
  // mid-shutdown can't build a fresh node that close() then orphans.
  let isClosing = false;
  let activeReset: Promise<StateRootHash> | null = null;

  const chainSpec = getChainSpec(config.node.flavor);
  const details = getFuzzDetails();

  const handler: fuzzV1.FuzzMessageHandler = {
    async getSerializedState(hash: HeaderHash): Promise<fuzzV1.KeyValue[]> {
      if (runningNode === null) {
        logger.warn`Fuzzer requested non-existing state for: ${hash}`;
        return [];
      }
      const state = await runningNode.getStateEntries(hash);
      if (state === null) {
        logger.warn`Fuzzer requested non-existing state for: ${hash}`;
        return [];
      }
      return Array.from(state).map(([key, value]) => ({ key, value }));
    },
    initialize(value: fuzzV1.Initialize): Promise<StateRootHash> {
      const { keyvals, header, ancestry } = value;
      const entries = StateEntries.fromEntriesUnsafe(keyvals.map(({ key, value }) => [key.asOpaque(), value]));
      return resetState(
        header,
        entries,
        ancestry.map((x) => [x.headerHash, x.slot]),
      );
    },
    async importBlock(blockView: BlockView): Promise<Result<StateRootHash, fuzzV1.ErrorMessage>> {
      if (runningNode === null) {
        return Result.error(
          fuzzV1.ErrorMessage.create({ message: "node not running" }),
          () => "Fuzzer: node not running when importing block",
        );
      }
      const res = await runningNode.importBlock(blockView);
      if (res.isOk) {
        return res;
      }
      logger.log`Rejecting block with error: ${res.error}. ${res.details()}`;
      return Result.error(fuzzV1.ErrorMessage.create({ message: res.error }), res.details);
    },
    async getPeerInfo(value: fuzzV1.PeerInfo): Promise<fuzzV1.PeerInfo> {
      logger.info`Fuzzer ${value} connected.`;
      return fuzzV1.PeerInfo.create({
        name: details.nodeName,
        appVersion: details.nodeVersion,
        jamVersion: details.gpVersion,
        fuzzVersion: value.fuzzVersion,
        features: tryAsU32(fuzzV1.Features.Ancestry | fuzzV1.Features.Fork),
      });
    },
  };

  const resetState = (
    header: Header,
    state: StateEntries,
    ancestry: [HeaderHash, TimeSlot][],
  ): Promise<StateRootHash> => {
    const reset = (async () => {
      if (isClosing) {
        return Bytes.zero(HASH_SIZE).asOpaque();
      }
      if (runningNode !== null) {
        const finish = runningNode.close();
        runningNode = null;
        await finish;
      }

      // Increment reset counter for periodic fjall session rebuilds.
      resetCount++;

      const buildNode = (databaseBasePath: string | undefined) => {
        const isPersistent = databaseBasePath !== undefined;
        return mainImporter(
          {
            ...config,
            node: {
              ...config.node,
              databaseBasePath,
              chainSpec: {
                ...config.node.chainSpec,
                genesisHeader: Encoder.encodeObject(Header.Codec, header, chainSpec),
                genesisState: new Map(state),
              },
            },
            ancestry,
            network: null,
          },
          withRelPath,
          {
            initGenesisFromAncestry: fuzzConfig.initGenesisFromAncestry,
            dummyFinalityDepth: 20,
            pruneBlocks: true,
            ephemeral: isPersistent,
            stateBackend: isPersistent ? hybridStateBackend : "fjall",
            sharedFjallKeyspace: fjallKeyspace ?? undefined,
          },
        );
      };

      if (fuzzDbBase !== undefined) {
        try {
          const fjallKeyspacePath = withRelPath(fuzzDbBase);
          if (hybridStateBackend === FUZZ_DB_FJALL) {
            if (resetCount === 1 || fjallKeyspace === null) {
              await wipeFuzzDb(fuzzDbBase);
              fjallKeyspace = await FjallRoot.open(fjallKeyspacePath, {
                ephemeral: true,
                cacheSizeBytes: FUZZ_FJALL_CACHE_BYTES,
              });
              logger.info`🗄️ Opened reusable fjall keyspace at ${fjallKeyspacePath}`;
            } else if (resetCount % REBUILD_FJALL_KEYSPACE_EVERY === 0) {
              const keyspace = fjallKeyspace;
              fjallKeyspace = null;
              await keyspace.close().catch(() => {});
              await wipeFuzzDb(fuzzDbBase).catch(() => {});
              fjallKeyspace = await FjallRoot.open(fjallKeyspacePath, {
                ephemeral: true,
                cacheSizeBytes: FUZZ_FJALL_CACHE_BYTES,
              });
              logger.info`🗄️ Rebuilt reusable fjall keyspace at ${fjallKeyspacePath}`;
            }
          } else {
            if (resetCount === 1 || fjallKeyspace === null) {
              await wipeFuzzDb(fuzzDbBase);
              fjallKeyspace = await FjallRoot.open(fjallKeyspacePath, {
                ephemeral: true,
                cacheSizeBytes: FUZZ_FJALL_CACHE_BYTES,
              });
              logger.info`🗄️ Opened reusable fjall keyspace at ${fjallKeyspacePath}`;
            } else if (resetCount % REBUILD_FJALL_KEYSPACE_EVERY === 0) {
              const keyspace = fjallKeyspace;
              fjallKeyspace = null;
              await keyspace.close().catch(() => {});
              await wipeFuzzDb(fuzzDbBase).catch(() => {});
              fjallKeyspace = await FjallRoot.open(fjallKeyspacePath, {
                ephemeral: true,
                cacheSizeBytes: FUZZ_FJALL_CACHE_BYTES,
              });
              logger.info`🗄️ Rebuilt reusable fjall keyspace at ${fjallKeyspacePath}`;
            } else if (fjallKeyspace !== null) {
              const keyspace = fjallKeyspace;
              await Promise.all(FUZZ_FJALL_PARTITIONS.map((name) => keyspace.deletePartition(name)));
            }
          }
          runningNode = await buildNode(fuzzDbBase);
          return await runningNode.getBestStateRootHash();
        } catch (e) {
          logger.warn`Failed to open persistent fuzz db at ${fuzzDbBase}, falling back to in-memory: ${e}`;
          runningNode = null;
        }
      }

      runningNode = await buildNode(undefined);
      return await runningNode.getBestStateRootHash();
    })();
    activeReset = reset;
    const clearActiveReset = () => {
      if (activeReset === reset) {
        activeReset = null;
      }
    };
    reset.then(clearActiveReset, clearActiveReset);
    return reset;
  };

  if (fuzzConfig.version !== 1) {
    throw new Error(`Unsupported fuzz protocol version: ${fuzzConfig.version}`);
  }
  const socketName = fuzzConfig.socket ?? "jam_target.sock";
  const closeFuzzTarget = startIpcServer(socketName, (sender) => fuzzV1.FuzzTarget.new(handler, sender, chainSpec));

  return {
    close: async () => {
      isClosing = true;
      // Stop accepting connections + unlink the socket.
      closeFuzzTarget();
      // Drain the active reset (flush + close DB). Swallow errors so a
      // failing close still lets the process exit 0; the db is wiped next.
      // The node references the shared fjall keyspace, so it must close first.
      if (activeReset !== null) {
        await activeReset.catch((e) => logger.error`Error waiting for fuzz reset: ${e}`);
      }
      if (runningNode !== null) {
        const node = runningNode;
        runningNode = null;
        await node.close().catch((e) => logger.error`Error closing fuzz node: ${e}`);
      }
      // Release the reused fjall keyspace before wiping its files.
      if (fjallKeyspace !== null) {
        const keyspace = fjallKeyspace;
        fjallKeyspace = null;
        await keyspace.close().catch((e) => logger.error`Error closing fjall keyspace: ${e}`);
      }
      if (fuzzDbBase !== undefined) {
        await wipeFuzzDb(fuzzDbBase).catch(() => {});
      }
    },
  };
}

function isValidStateBackend(val: string): val is StateBackend {
  return FUZZ_DB_OPTIONS.indexOf(val) !== -1;
}
