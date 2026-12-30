// biome-ignore-all lint/suspicious/noConsole: bin file

import { loadConfig, NODE_DEFAULTS, workspacePathFix } from "@typeberry/config/node/index.js";
import { importBlocks, JamConfig, main as node } from "@typeberry/node";
import { Level, Logger } from "@typeberry/utils";

Logger.configureAll(process.env.JAM_LOG ?? "", Level.LOG);

const withRelPath = workspacePathFix(`${import.meta.dirname}/../../../..`);

const blocksToImport = Array.from({ length: 100 }, (_, i) =>
  withRelPath(`test-vectors/w3f-davxy_072/traces/storage/${String(i + 1).padStart(8, "0")}.json`),
);

async function main() {
  const nodeConfig = loadConfig([`${import.meta.dirname}/e2e.config.json`], withRelPath);
  const jamConfig = JamConfig.new({
    nodeName: NODE_DEFAULTS.name,
    nodeConfig,
  });
  let api: Awaited<ReturnType<typeof node>> | undefined;
  try {
    api = await node(jamConfig, withRelPath);
    await importBlocks(api, blocksToImport);
  } catch (e) {
    console.error(`${e}`);
    process.exitCode = -1;
  } finally {
    await api?.close();
  }
}

main();
