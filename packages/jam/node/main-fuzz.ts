import { rm } from "node:fs/promises";
import { type Block, Header, type HeaderHash, type StateRootHash, type TimeSlot } from "@typeberry/block";
import { Bytes } from "@typeberry/bytes";
import { Encoder } from "@typeberry/codec";
import { CURRENT_VERSION } from "@typeberry/config";
import { HASH_SIZE } from "@typeberry/crypto";
import { FjallRoot } from "@typeberry/database/fjall/index.js";
import { v1 as fuzzV1 } from "@typeberry/fuzz-proto";
import { startIpcServer } from "@typeberry/fuzz-proto/ipc-server.js";
import { StateEntries } from "@typeberry/state/merkleization/index.js";
import { Logger, Result, tryAsU32, version } from "@typeberry/utils";
import { getChainSpec } from "./common.js";
import { logHostEnvironment } from "./host-environment.js";
import type { JamConfig } from "./jam-config.js";
import { main, type NodeApi, type StateBackend } from "./main.js";

type Closer = () => Promise<void>;

export type FuzzConfig = {
  version: number;
  jamNodeConfig: JamConfig;
  socket: string | null;
  initGenesisFromAncestry: boolean;
};

const logger = Logger.new(import.meta.filename, "fuzztarget");

const FUZZ_DB_SUBDIR = "typeberry-fuzz-db";
const FUZZ_DB_FJALL: StateBackend = "fjall-hybrid";
const FUZZ_DB_OPTIONS: string[] = [FUZZ_DB_FJALL, "fjall"];
const FUZZ_FJALL_PARTITIONS = ["headers", "extrinsics", "postStateRoots", "states", "values"] as const;
const FUZZ_FJALL_CACHE_BYTES = 128 * 1024 * 1024;
const REBUILD_FJALL_KEYSPACE_EVERY = 50;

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
  logHostEnvironment(logger);
  logger.info`🖥️ PVM Backend: Ananas.`;

  const { jamNodeConfig: config } = fuzzConfig;
  const fuzzDbBase = resolveFuzzDbBase(config.node.databaseBasePath);

  const rawFuzzDb = process.env.JAM_FUZZ_DB?.trim() ?? "";
  const stateBackend = rawFuzzDb === "" ? FUZZ_DB_FJALL : rawFuzzDb;
  if (!isValidStateBackend(stateBackend)) {
    throw new Error(`JAM_FUZZ_DB must be one of: ${FUZZ_DB_OPTIONS} (got: "${rawFuzzDb}").`);
  }
  if (fuzzDbBase !== undefined) {
    logger.info`🗄️ Fuzz persistent backend: ${stateBackend}.`;
  }

  let runningNode: NodeApi | null = null;
  let fjallKeyspace: FjallRoot | null = null;
  let resetCount = 0;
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
    async importBlock(blockView: Block): Promise<Result<StateRootHash, fuzzV1.ErrorMessage>> {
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

      resetCount++;

      const buildNode = (databaseBasePath: string | undefined) => {
        const isPersistent = databaseBasePath !== undefined;
        return main(
          {
            ...config,
            isAuthoring: false,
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
            stateBackend: isPersistent ? stateBackend : "fjall",
            sharedFjallKeyspace: fjallKeyspace ?? undefined,
          },
        );
      };

      if (fuzzDbBase !== undefined) {
        try {
          const fjallKeyspacePath = withRelPath(fuzzDbBase);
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
          } else if (stateBackend === "fjall") {
            const keyspace = fjallKeyspace;
            await Promise.all(FUZZ_FJALL_PARTITIONS.map((name) => keyspace.deletePartition(name)));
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
      closeFuzzTarget();
      if (activeReset !== null) {
        await activeReset.catch((e) => logger.error`Error waiting for fuzz reset: ${e}`);
      }
      if (runningNode !== null) {
        const node = runningNode;
        runningNode = null;
        await node.close().catch((e) => logger.error`Error closing fuzz node: ${e}`);
      }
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
