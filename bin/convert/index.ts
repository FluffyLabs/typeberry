// biome-ignore-all lint/suspicious/noConsole: bin file

import { workspacePathFix } from "@typeberry/config/node/index.js";
import { Level, Logger } from "@typeberry/utils";
import { type Arguments, HELP, parseArgs } from "./args.js";
import { main } from "./main.js";

Logger.configureAll(process.env.JAM_LOG ?? "", Level.LOG);
const withRelPath = workspacePathFix(`${import.meta.dirname}/../..`);

let args: Arguments;

try {
  const parsed = parseArgs(process.argv.slice(2), withRelPath);
  if (parsed === null) {
    console.info(HELP);
    process.exit(0);
  }
  args = parsed;
} catch (e) {
  console.error(`\n${e}\n`);
  console.info(HELP);
  process.exit(1);
}

try {
  main(args, withRelPath);
} catch (e) {
  console.error(`${e}`);
  process.exit(-1);
}
