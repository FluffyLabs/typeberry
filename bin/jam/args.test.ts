import assert from "node:assert";
import { describe, it } from "node:test";
import { KnownChainSpec, NODE_DEFAULTS } from "@typeberry/config/node/index.js";
import { tryAsU16 } from "@typeberry/utils";
import { deepEqual } from "@typeberry/utils/test.js";
import { Command, parseArgs, type SharedOptions } from "./args.js";

describe("CLI", () => {
  const parse = (args: string[]) => parseArgs(args, (v) => `../${v}`);
  const defaultOptions: SharedOptions = {
    nodeName: NODE_DEFAULTS.name,
    config: NODE_DEFAULTS.config,
  };

  it("should start with default arguments", () => {
    const args = parse([]);

    deepEqual(args, {
      command: Command.Run,
      args: defaultOptions,
    });
  });

  it("should parse name option", () => {
    const args = parse(["--name=my silly name"]);

    deepEqual(args, {
      command: Command.Run,
      args: {
        ...defaultOptions,
        nodeName: "my silly name",
      },
    });
  });

  it("should parse single config option as array", () => {
    const args = parse(["--config=./config.json"]);

    deepEqual(args, {
      command: Command.Run,
      args: {
        ...defaultOptions,
        config: ["./config.json"],
      },
    });
  });

  it("should parse dev config option as array", () => {
    const args = parse(["--config=dev"]);

    deepEqual(args, {
      command: Command.Run,
      args: {
        ...defaultOptions,
        config: ["dev"],
      },
    });
  });

  it("should parse multiple config options as array", () => {
    const args = parse(["--config=dev", "--config=./config.json"]);
    deepEqual(args, {
      command: Command.Run,
      args: {
        ...defaultOptions,
        config: ["dev", "./config.json"],
      },
    });
  });

  it("should parse db-path option", () => {
    const args = parse(["--db-path=/tmp/jam-db"]);
    deepEqual(args, {
      command: Command.Run,
      args: {
        ...defaultOptions,
        dbPath: "/tmp/jam-db",
      },
    });
  });

  it("should parse in-memory option", () => {
    const args = parse(["--in-memory"]);
    deepEqual(args, {
      command: Command.Run,
      args: {
        ...defaultOptions,
        inMemory: true,
      },
    });
  });

  it("should reject combining db-path and in-memory", () => {
    assert.throws(
      () => {
        parse(["--db-path=/tmp/jam-db", "--in-memory"]);
      },
      {
        message: "Cannot specify both --db-path and --in-memory.",
      },
    );
  });

  it("should parse flavor option", () => {
    const args = parse(["--flavor=full"]);
    deepEqual(args, {
      command: Command.Run,
      args: {
        ...defaultOptions,
        flavor: KnownChainSpec.Full,
      },
    });
  });

  it("should reject invalid flavor option", () => {
    assert.throws(
      () => {
        parse(["--flavor=huge"]);
      },
      {
        message: "Invalid flavor: 'huge', expected 'tiny' or 'full'.",
      },
    );
  });

  it("should parse chain-spec option with rel path", () => {
    const args = parse(["--chain-spec=./chain-spec.json"]);
    deepEqual(args, {
      command: Command.Run,
      args: {
        ...defaultOptions,
        chainSpec: ".././chain-spec.json",
      },
    });
  });

  it("should return null for --help", () => {
    assert.strictEqual(parse(["--help"]), null);
  });

  it("should parse import command and add rel path to files", () => {
    const args = parse(["import", "./file1.json", "./file2.json"]);

    deepEqual(args, {
      command: Command.Import,
      args: {
        ...defaultOptions,
        files: [".././file1.json", ".././file2.json"],
      },
    });
  });

  it("should parse export command and add rel path to output path", () => {
    const args = parse(["export", "./output"]);

    deepEqual(args, {
      command: Command.Export,
      args: {
        ...defaultOptions,
        output: ".././output",
      },
    });
  });

  it("should throw on missing output path", () => {
    assert.throws(
      () => {
        const _args = parse(["export"]);
      },
      {
        message: "Missing output directory.",
      },
    );
  });

  it("should parse dev-validator index", () => {
    const args = parse(["dev", "0xa"]);

    deepEqual(args, {
      command: Command.Dev,
      args: {
        ...defaultOptions,
        config: ["dev"],
        index: tryAsU16(10),
        isFastForward: false,
      },
    });
  });

  it("should throw on unexpected command", () => {
    assert.throws(
      () => {
        parse(["unknown"]);
      },
      {
        message: "Unexpected command: 'unknown'",
      },
    );
  });

  it("should throw on missing dev-validator index", () => {
    assert.throws(
      () => {
        const _args = parse(["dev"]);
      },
      {
        message: "Missing dev-validator index.",
      },
    );
  });

  it("should throw on invalid dev-validator index", () => {
    assert.throws(
      () => {
        const _args = parse(["dev", "1.5"]);
      },
      {
        message: 'Invalid dev-validator index: 1.5, need U16 or "all"',
      },
    );
  });

  it("should throw on unexpected options", () => {
    assert.throws(() => {
      parse(["run", "--myoption", "x"]);
    }, /Unknown option '--myoption'/);
  });

  it("should throw on unexpected run args", () => {
    assert.throws(
      () => {
        parse(["run", "x"]);
      },
      {
        message: "Unexpected command: 'x'",
      },
    );
  });

  it("should throw on unexpected extra args", () => {
    assert.throws(
      () => {
        parse(["run", "--", "x"]);
      },
      {
        message: "Unexpected command: 'x'",
      },
    );
  });

  it("should parse fuzz-target command", () => {
    const args = parse(["fuzz-target"]);

    deepEqual(args, {
      command: Command.FuzzTarget,
      args: {
        ...defaultOptions,
        version: 1,
        socket: null,
        initGenesisFromAncestry: false,
      },
    });
  });

  it("should parse fuzz-target with init-genesis-from-ancestry", () => {
    const args = parse(["fuzz-target", "--init-genesis-from-ancestry"]);

    deepEqual(args, {
      command: Command.FuzzTarget,
      args: {
        ...defaultOptions,
        version: 1,
        socket: null,
        initGenesisFromAncestry: true,
      },
    });
  });

  it("should parse fuzz-target with flags before command", () => {
    const args = parse(["--init-genesis-from-ancestry", "fuzz-target"]);

    deepEqual(args, {
      command: Command.FuzzTarget,
      args: {
        ...defaultOptions,
        version: 1,
        socket: null,
        initGenesisFromAncestry: true,
      },
    });
  });

  it("should parse fuzz-target with socket positional", () => {
    const args = parse(["--init-genesis-from-ancestry", "fuzz-target", "/tmp/custom.sock"]);

    deepEqual(args, {
      command: Command.FuzzTarget,
      args: {
        ...defaultOptions,
        version: 1,
        socket: "/tmp/custom.sock",
        initGenesisFromAncestry: true,
      },
    });
  });
});
