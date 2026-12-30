import { parseArgs as parseCliArgs } from "node:util";
import { DEFAULT_CONFIG, DEV_TINY_CONFIG, KnownChainSpec, NODE_DEFAULTS } from "@typeberry/config/node/index.js";
import { logger } from "@typeberry/node";
import { isU16, type U16, version } from "@typeberry/utils";

export const ARGS = {
  NAME: "name",
  CONFIG: "config",
  FLAVOR: "flavor",
  CHAIN_SPEC: "chain-spec",
  DB_PATH: "db-path",
  IN_MEMORY: "in-memory",
  FAST_FORWARD: "fast-forward",
  INIT_GENESIS_FROM_ANCESTRY: "init-genesis-from-ancestry",
} as const;

export const HELP = `
@typeberry/jam ${version} by Fluffy Labs.

Usage:
  jam [options]
  jam [options] dev <dev-validator-index> [--${ARGS.FAST_FORWARD}]
  jam [options] import <bin-or-json-blocks>
  jam [options] export <output-directory-or-file>
  jam [options] fuzz-target [--${ARGS.INIT_GENESIS_FROM_ANCESTRY}] [socket-path=/tmp/jam_target.sock]

Options:
  --${ARGS.NAME}                Override node name. Affects networking key and db location.
                        [default: ${NODE_DEFAULTS.name}]
  --${ARGS.CONFIG}              Configuration directives. If specified more than once, they are evaluated and merged from left to right.
                        A directive can be a path to a config file, an inline JSON object, or one of predefined configs ['${DEV_TINY_CONFIG}', '${DEFAULT_CONFIG}'].
                        [default: ${NODE_DEFAULTS.config}]
  --${ARGS.FLAVOR}              Override chain spec flavor ('${KnownChainSpec.Tiny}' or '${KnownChainSpec.Full}').
  --${ARGS.CHAIN_SPEC}          Override JIP-4 chain spec from a JSON file.
  --${ARGS.DB_PATH}             Override database base directory.
  --${ARGS.IN_MEMORY}           Use an in-memory database (disables persistent storage).
  --${ARGS.FAST_FORWARD}        (dev mode only) Generate blocks as fast as possible without waiting for real time.
  --${ARGS.INIT_GENESIS_FROM_ANCESTRY}  (fuzz-target only) Skip parent hash and state root verification.
`;

/** Command to execute. */
export enum Command {
  /** Regular node operation. */
  Run = "run",
  /** Run as a development-mode validator. */
  Dev = "dev",
  /** Import the blocks from CLI and finish. */
  Import = "import",
  /** Export blocks to .bin files. */
  Export = "export",
  /** Run as a Fuzz Target. */
  FuzzTarget = "fuzz-target",
}

export type SharedOptions = {
  nodeName: string;
  config: string[];
  flavor?: KnownChainSpec;
  chainSpec?: string;
  dbPath?: string;
  inMemory?: boolean;
};

export type Arguments =
  | CommandArgs<Command.Run, SharedOptions & {}>
  | CommandArgs<
      Command.FuzzTarget,
      SharedOptions & {
        socket: string | null;
        version: 1;
        initGenesisFromAncestry: boolean;
      }
    >
  | CommandArgs<
      Command.Dev,
      SharedOptions & {
        index: U16 | "all";
        isFastForward?: boolean;
      }
    >
  | CommandArgs<
      Command.Import,
      SharedOptions & {
        files: string[];
      }
    >
  | CommandArgs<
      Command.Export,
      SharedOptions & {
        output: string;
      }
    >;

export type CommandArgs<T extends Command, Args> = {
  command: T;
  args: Args;
};

export function parseArgs(input: string[], withRelPath: (v: string) => string): Arguments | null {
  const { values, positionals } = parseCliArgs({
    args: input,
    options: {
      help: { type: "boolean", short: "h" },
      [ARGS.NAME]: { type: "string" },
      [ARGS.CONFIG]: { type: "string", multiple: true },
      [ARGS.FLAVOR]: { type: "string" },
      [ARGS.CHAIN_SPEC]: { type: "string" },
      [ARGS.DB_PATH]: { type: "string" },
      [ARGS.IN_MEMORY]: { type: "boolean" },
      [ARGS.FAST_FORWARD]: { type: "boolean" },
      [ARGS.INIT_GENESIS_FROM_ANCESTRY]: { type: "boolean" },
    },
    allowPositionals: true,
    strict: true,
  });

  if (values.help === true) {
    return null;
  }

  const command = positionals.shift() ?? Command.Run;
  const isFastForward = values[ARGS.FAST_FORWARD];
  const initGenesisFromAncestry = values[ARGS.INIT_GENESIS_FROM_ANCESTRY];

  const parseFlavor = (): KnownChainSpec | undefined => {
    const raw = values[ARGS.FLAVOR];
    if (raw === undefined || raw === "") {
      return undefined;
    }
    if (raw === KnownChainSpec.Tiny || raw === KnownChainSpec.Full) {
      return raw;
    }
    throw new Error(`Invalid flavor: '${raw}', expected '${KnownChainSpec.Tiny}' or '${KnownChainSpec.Full}'.`);
  };

  const shared = (defaultConfig: string[] = NODE_DEFAULTS.config): SharedOptions => {
    const configVals = values[ARGS.CONFIG]?.filter((v) => v !== "") ?? [];
    const flavor = parseFlavor();
    const rawChainSpec = values[ARGS.CHAIN_SPEC];
    const chainSpec = rawChainSpec !== undefined && rawChainSpec !== "" ? withRelPath(rawChainSpec) : undefined;
    const rawDbPath = values[ARGS.DB_PATH];
    const dbPath = rawDbPath !== undefined && rawDbPath !== "" ? rawDbPath : undefined;
    const inMemory = values[ARGS.IN_MEMORY] === true;
    if (inMemory && dbPath !== undefined) {
      throw new Error(`Cannot specify both --${ARGS.DB_PATH} and --${ARGS.IN_MEMORY}.`);
    }
    return {
      nodeName: values[ARGS.NAME] ?? NODE_DEFAULTS.name,
      config: configVals.length > 0 ? configVals : defaultConfig,
      ...(flavor !== undefined ? { flavor } : {}),
      ...(chainSpec !== undefined ? { chainSpec } : {}),
      ...(dbPath !== undefined ? { dbPath } : {}),
      ...(inMemory ? { inMemory: true } : {}),
    };
  };

  const rejectFlag = (name: string, val: boolean | undefined) => {
    if (val !== undefined) {
      throw new Error(`Unrecognized options: '${name}'`);
    }
  };

  const assertNoPositionals = () => {
    if (positionals.length > 0) {
      throw new Error(`Unexpected command: '${positionals[0]}'`);
    }
  };

  switch (command) {
    case Command.Run: {
      rejectFlag(ARGS.FAST_FORWARD, isFastForward);
      rejectFlag(ARGS.INIT_GENESIS_FROM_ANCESTRY, initGenesisFromAncestry);
      assertNoPositionals();
      return { command: Command.Run, args: shared() };
    }
    case Command.Dev: {
      rejectFlag(ARGS.INIT_GENESIS_FROM_ANCESTRY, initGenesisFromAncestry);
      const indexOrAll = positionals.shift();
      if (indexOrAll === undefined) {
        throw new Error("Missing dev-validator index.");
      }
      assertNoPositionals();
      const ff = isFastForward === true;
      if (indexOrAll === "all") {
        return { command: Command.Dev, args: { ...shared([DEV_TINY_CONFIG]), index: indexOrAll, isFastForward: ff } };
      }
      const numIndex = Number(indexOrAll);
      if (!isU16(numIndex)) {
        throw new Error(`Invalid dev-validator index: ${numIndex}, need U16 or "all"`);
      }
      return { command: Command.Dev, args: { ...shared([DEV_TINY_CONFIG]), index: numIndex, isFastForward: ff } };
    }
    case Command.FuzzTarget: {
      rejectFlag(ARGS.FAST_FORWARD, isFastForward);
      const initFromAncestry = initGenesisFromAncestry === true;
      if (initFromAncestry) {
        logger.warn`Init genesis from ancestry is enabled. Parent hash and state root verification is skipped.`;
      }
      const socket = positionals.shift() ?? null;
      assertNoPositionals();
      return {
        command: Command.FuzzTarget,
        args: {
          ...shared(),
          version: 1,
          socket,
          initGenesisFromAncestry: initFromAncestry,
        },
      };
    }
    case Command.Import: {
      rejectFlag(ARGS.FAST_FORWARD, isFastForward);
      rejectFlag(ARGS.INIT_GENESIS_FROM_ANCESTRY, initGenesisFromAncestry);
      return {
        command: Command.Import,
        args: {
          ...shared(),
          files: positionals.map((f) => withRelPath(f)),
        },
      };
    }
    case Command.Export: {
      rejectFlag(ARGS.FAST_FORWARD, isFastForward);
      rejectFlag(ARGS.INIT_GENESIS_FROM_ANCESTRY, initGenesisFromAncestry);
      const output = positionals.shift();
      if (output === undefined) {
        throw new Error("Missing output directory.");
      }
      assertNoPositionals();
      return {
        command: Command.Export,
        args: {
          ...shared(),
          output: withRelPath(output),
        },
      };
    }
    default: {
      throw new Error(`Unexpected command: '${command}'`);
    }
  }
}
