import { loadConfig, NODE_DEFAULTS, workspacePathFix } from "@typeberry/config/node/index.js";
import { Blake2b } from "@typeberry/crypto";
import { FjallRootDb } from "@typeberry/database/fjall/index.js";
import { getChainSpec, getDatabasePath } from "@typeberry/node";
import { validation } from "@typeberry/rpc-validation";
import { handlers } from "../src/handlers.js";
import { RpcServer } from "../src/server.js";

const DEFAULT_PORT = 19800;

const withRelPath = workspacePathFix(`${import.meta.dirname}/../../../..`);

export async function startTestRpcServer(configPath: string, port = DEFAULT_PORT) {
  const blake2b = await Blake2b.createHasher();
  const nodeName = NODE_DEFAULTS.name;
  const nodeConfig = loadConfig([configPath], withRelPath);
  const spec = getChainSpec(nodeConfig.flavor);
  if (nodeConfig.databaseBasePath === undefined) {
    throw new Error("RPC server requires a persistent database path.");
  }

  const { dbPath } = getDatabasePath(
    blake2b,
    nodeName,
    nodeConfig.chainSpec.genesisHeader,
    withRelPath(nodeConfig.databaseBasePath),
  );

  const rootDb = await FjallRootDb.open({ chainSpec: spec, blake2b, dbPath, readOnly: true });

  return RpcServer.new(port, rootDb, spec, blake2b, handlers, validation.schemas, true);
}
