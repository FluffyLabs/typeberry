import assert from "node:assert";
import fs from "node:fs";
import { beforeEach, describe, it, mock } from "node:test";
import { parseFromJson } from "@typeberry/utils";
import { JipChainSpec } from "../jip-chain-spec.js";
import { getDefaultConfig, getDevTinyConfig } from "./configs.js";
import { workspacePathFix } from "./dev.js";
import { KnownChainSpec, loadChainSpec, loadConfig, NodeConfiguration } from "./node-config.js";
import { RpcOptions } from "./rpc.js";

const withRelPath = workspacePathFix(`${import.meta.dirname}/../..`);
const defaultConfig = getDefaultConfig();
const devTinyConfig = getDevTinyConfig();
const defaultChainSpec = defaultConfig.chain_spec as Record<string, unknown>;

const NODE_CONFIG_TEST = {
  $schema: "https://typeberry.dev/schemas/config-v1.schema.json",
  version: 1,
  flavor: "tiny",
  chain_spec: {
    bootnodes: [
      "evysk4p563r2kappaebqykryquxw5lfcclvf23dqqhi5n765h4kkb@192.168.50.18:62061",
      "egy5qba5fyjf7hn7bxeroo7ncqfk5otxvo6or77k23o6pjqnxdoxb@192.168.50.20:63747",
    ],
    id: "testnet",
    genesis_header:
      "1ee155ace9c40292074cb6aff8c9ccdd273c81648ff1149ef36bcea6ebb8a3e25bb30a42c1e62f0afda5f0a4e8a562f7a13a24cea00ee81917b86b89e801314aa4aa54d1a89973300d7e2493a1b512fecd848f4e8a63fb3a59d38a6b2c1610d9a2c98544eeb3df",
    genesis_state: {
      "01000000000000000000000000000000000000000000000000000000000000":
        "08b647818aef53ffdf401882ab552f3ea21a57bdfe3fb4554a518a6fea139ca894b0",
      "09000000000000000000000000000000000000000000000000000000000000":
        "4aa54d1a89973300d7e2493a1b512fecd848f4e8a63fb3a59d38a6b2c1610d9a2c98",
    },
  },
  database_base_path: "/tmp/jam-node-db",
  authorship: {},
};

describe("Importing Node Configuration", () => {
  const config = parseFromJson(NODE_CONFIG_TEST, NodeConfiguration.fromJson);

  it("should read the schema", () => {
    assert.deepStrictEqual(config.$schema, "https://typeberry.dev/schemas/config-v1.schema.json");
  });

  it("should read the version", () => {
    assert.deepStrictEqual(config.version, 1);
  });

  it("should read the flavor", () => {
    assert.deepStrictEqual(config.flavor, KnownChainSpec.Tiny);
  });

  it("should read the database base path", () => {
    assert.deepStrictEqual(config.databaseBasePath, "/tmp/jam-node-db");
  });

  it("defaults to no rpc config", () => {
    assert.deepStrictEqual(config.rpc, undefined);
  });

  it("should read rpc config when present", () => {
    const withRpc = parseFromJson({ ...NODE_CONFIG_TEST, rpc: { port: 9999 } }, NodeConfiguration.fromJson);
    assert.deepStrictEqual(withRpc.rpc, RpcOptions.new({ port: 9999 }));
  });

  it("should reject unknown config keys", () => {
    assert.throws(() => parseFromJson({ ...NODE_CONFIG_TEST, state_backend: "fjall" }, NodeConfiguration.fromJson));
  });

  it("should read the chain spec", () => {
    assert.deepStrictEqual(config.chainSpec.id, "testnet");
    assert(config.chainSpec.bootnodes !== undefined);
    assert.deepStrictEqual(config.chainSpec.bootnodes.length, 2);
  });
});

describe("Importing Node Configuration: Error Handling", () => {
  it("should throw an error when version is not 1", () => {
    assert.throws(() => parseFromJson({ ...NODE_CONFIG_TEST, version: 2 }, NodeConfiguration.fromJson));
  });
});

describe("loadConfig", () => {
  beforeEach(() => {
    mock.restoreAll();
  });

  it("should load default config", () => {
    const config = loadConfig(["default"], withRelPath);
    assert.deepStrictEqual(config, parseFromJson(defaultConfig, NodeConfiguration.fromJson));
    assert.deepStrictEqual(config.rpc, RpcOptions.new({ port: 19800 }));
  });

  it("should load dev config", () => {
    const config = loadConfig(["dev"], withRelPath);
    assert.deepStrictEqual(config, parseFromJson(devTinyConfig, NodeConfiguration.fromJson));
  });

  it("should parse inline json config and deep merge onto previous entries", () => {
    const config = loadConfig(
      ["default", JSON.stringify({ database_base_path: "/test/path", chain_spec: { bootnodes: [] } })],
      withRelPath,
    );
    assert.deepStrictEqual(
      config,
      parseFromJson(
        {
          ...defaultConfig,
          database_base_path: "/test/path",
          chain_spec: { ...defaultChainSpec, bootnodes: [] },
        },
        NodeConfiguration.fromJson,
      ),
    );
  });

  it("should load config from file if a valid file path is specified", () => {
    mock.method(fs, "readFileSync", (src: string) => {
      if (src === withRelPath("file.json")) {
        return JSON.stringify(NODE_CONFIG_TEST);
      }
      throw new Error(`File ${src} not found`);
    });
    const config = loadConfig(["file.json"], withRelPath);
    assert.deepStrictEqual(config, parseFromJson(NODE_CONFIG_TEST, NodeConfiguration.fromJson));
  });

  it("should load config from file and deep merge onto previous entries", () => {
    mock.method(fs, "readFileSync", (src: string) => {
      if (src === withRelPath("file.json")) {
        return JSON.stringify({ chain_spec: { bootnodes: [] } });
      }
      throw new Error(`File ${src} not found`);
    });
    const config = loadConfig(["default", "file.json"], withRelPath);
    assert.deepStrictEqual(
      config,
      parseFromJson(
        {
          ...defaultConfig,
          chain_spec: { ...defaultChainSpec, bootnodes: [] },
        },
        NodeConfiguration.fromJson,
      ),
    );
  });

  it("should throw an error if an invalid json file is provided", () => {
    mock.method(fs, "readFileSync", () => "invalid json");
    assert.throws(
      () => loadConfig(["file.json"], withRelPath),
      new Error(
        `Unable to load config from file.json: SyntaxError: Unexpected token 'i', "invalid json" is not valid JSON`,
      ),
    );
  });

  it("should throw an error if non-existing json file path is provided", () => {
    mock.method(fs, "readFileSync", () => {
      throw new Error("File not found");
    });
    assert.throws(
      () => loadConfig(["file.json"], withRelPath),
      new Error("Unable to load config from file.json: Error: File not found"),
    );
  });

  it("should apply dotted .key=val and .key+=file.json directives", () => {
    mock.method(fs, "readFileSync", (src: string) => {
      if (src === withRelPath("/spec.json")) {
        return JSON.stringify(NODE_CONFIG_TEST.chain_spec);
      }
      throw new Error(`File ${src} not found`);
    });
    const config = loadConfig(
      ["default", '.flavor="full"', '.database_base_path="undefined"', ".chain_spec=/spec.json"],
      withRelPath,
    );
    assert.strictEqual(config.flavor, KnownChainSpec.Full);
    assert.strictEqual(config.databaseBasePath, undefined);
    assert.strictEqual(config.chainSpec.id, "testnet");
  });

  it("should throw an error on unrecognized config directives", () => {
    assert.throws(
      () => loadConfig(["invalid config"], withRelPath),
      new Error("Error while processing 'invalid config': Unrecognized config directive."),
    );
  });

  it("should throw an error if the resulting data is not a valid node config", () => {
    assert.throws(
      () => loadConfig(["default", '{"chain_spec": 1}'], withRelPath),
      new Error(
        "Unable to parse config: Error: [<root>] Error while parsing the value: Error: [<root>.chain_spec] Error while parsing the value: Error: [<root>.chain_spec] Expected complex type but got number",
      ),
    );
  });
});

describe("loadChainSpec", () => {
  beforeEach(() => {
    mock.restoreAll();
  });

  it("should load and parse a JIP-4 chain spec file", () => {
    mock.method(fs, "readFileSync", (src: string) => {
      if (src === "/tmp/spec.json") {
        return JSON.stringify(NODE_CONFIG_TEST.chain_spec);
      }
      throw new Error(`File ${src} not found`);
    });
    const spec = loadChainSpec("/tmp/spec.json");
    assert.deepStrictEqual(spec, parseFromJson(NODE_CONFIG_TEST.chain_spec, JipChainSpec.fromJson));
  });

  it("should throw on invalid chain spec JSON", () => {
    mock.method(fs, "readFileSync", () => '{"id": 123}');
    assert.throws(() => loadChainSpec("/tmp/bad-spec.json"), /Unable to parse chain spec from \/tmp\/bad-spec\.json/);
  });
});
