import fs from "node:fs";
import os from "node:os";
import { type FromJson, json, Logger, parseFromJson } from "@typeberry/utils";
import { JipChainSpec } from "../jip-chain-spec.js";
import { getDefaultConfig, getDevTinyConfig } from "./configs.js";
import { RpcOptions } from "./rpc.js";

const logger = Logger.new(import.meta.filename, "config");

export const DEV_TINY_CONFIG = "dev";
export const DEFAULT_CONFIG = "default";

export const NODE_DEFAULTS = {
  name: os.hostname(),
  config: [DEFAULT_CONFIG],
};

export enum KnownChainSpec {
  Tiny = "tiny",
  Full = "full",
}

export const knownChainSpecFromJson = json.fromString((input, ctx): KnownChainSpec => {
  switch (input) {
    case KnownChainSpec.Tiny:
      return KnownChainSpec.Tiny;
    case KnownChainSpec.Full:
      return KnownChainSpec.Full;
    default:
      throw Error(`unknown network flavor: ${input} at ${ctx}`);
  }
}) as FromJson<KnownChainSpec>;

type NodeConfigurationJson = {
  $schema: string;
  version: number;
  flavor: KnownChainSpec;
  chain_spec: JipChainSpec;
  database_base_path?: string;
  authorship?: Record<string, never>;
  rpc?: RpcOptions;
};

export class NodeConfiguration {
  static fromJson = json.object<NodeConfigurationJson, NodeConfiguration>(
    {
      $schema: "string",
      version: "number",
      flavor: knownChainSpecFromJson,
      chain_spec: JipChainSpec.fromJson,
      database_base_path: json.optional("string"),
      authorship: json.optional(json.object<Record<string, never>, Record<string, never>>({}, () => ({}))),
      rpc: json.optional(RpcOptions.fromJson),
    },
    NodeConfiguration.new,
  );

  static new({ $schema, version, flavor, chain_spec, database_base_path, rpc }: NodeConfigurationJson) {
    if (version !== 1) {
      throw new Error("Only version=1 config is supported.");
    }
    return new NodeConfiguration(
      $schema,
      version,
      flavor,
      chain_spec,
      database_base_path ?? undefined,
      rpc ?? undefined,
    );
  }

  private constructor(
    public readonly $schema: string,
    public readonly version: number,
    public readonly flavor: KnownChainSpec,
    public readonly chainSpec: JipChainSpec,
    public readonly databaseBasePath: string | undefined,
    public readonly rpc: RpcOptions | undefined,
  ) {}
}

export function loadConfig(config: string[], withRelPath: (p: string) => string): NodeConfiguration {
  logger.log`🔧 Loading config`;
  let mergedJson: AnyJsonObject = {};

  for (const entry of config) {
    logger.log`🔧 Applying '${entry}'`;

    if (entry === DEV_TINY_CONFIG) {
      mergedJson = getDevTinyConfig() as AnyJsonObject;
      continue;
    }

    if (entry === DEFAULT_CONFIG) {
      mergedJson = getDefaultConfig() as AnyJsonObject;
      continue;
    }

    try {
      const parsed = JSON.parse(entry);
      deepMerge(mergedJson, parsed);
      continue;
    } catch {}

    if (entry.startsWith(".")) {
      applyDottedDirective(mergedJson, entry, withRelPath);
      continue;
    }

    if (entry.endsWith(".json")) {
      try {
        const configFile = fs.readFileSync(withRelPath(entry), "utf8");
        const parsed = JSON.parse(configFile);
        deepMerge(mergedJson, parsed);
      } catch (e) {
        throw new Error(`Unable to load config from ${entry}: ${e}`);
      }
      continue;
    }

    throw new Error(`Error while processing '${entry}': Unrecognized config directive.`);
  }

  try {
    const parsed = parseFromJson(mergedJson, NodeConfiguration.fromJson);
    logger.log`🔧 Config ready`;
    return parsed;
  } catch (e) {
    throw new Error(`Unable to parse config: ${e}`);
  }
}

export function loadChainSpec(filePath: string): JipChainSpec {
  let rawJson: unknown;
  try {
    const content = fs.readFileSync(filePath, "utf8");
    rawJson = JSON.parse(content);
  } catch (e) {
    throw new Error(`Unable to load chain spec from ${filePath}: ${e}`);
  }

  try {
    return parseFromJson(rawJson, JipChainSpec.fromJson);
  } catch (e) {
    throw new Error(`Unable to parse chain spec from ${filePath}: ${e}`);
  }
}

function applyDottedDirective(target: AnyJsonObject, entry: string, withRelPath: (p: string) => string): void {
  const match = /^\.([a-zA-Z0-9_]+)(\+?=)(.+)$/.exec(entry);
  if (match === null) {
    throw new Error(`Error while processing '${entry}': Unrecognized config directive.`);
  }
  const [, key, op, rawValue] = match;
  if (op === "=" && (rawValue === "undefined" || rawValue === '"undefined"')) {
    delete target[key];
    return;
  }

  let value: JsonValue;
  if (rawValue.endsWith(".json")) {
    try {
      value = JSON.parse(fs.readFileSync(withRelPath(rawValue), "utf8")) as JsonValue;
    } catch (e) {
      throw new Error(`Unable to load config from ${rawValue}: ${e}`);
    }
  } else {
    try {
      value = JSON.parse(rawValue) as JsonValue;
    } catch (e) {
      throw new Error(`Error while processing '${entry}': ${e}`);
    }
  }

  if (op === "+=" && isJsonObject(value)) {
    if (!isJsonObject(target[key])) {
      target[key] = {};
    }
    deepMerge(target[key], value);
  } else {
    target[key] = value;
  }
}

function deepMerge(target: AnyJsonObject, source: JsonValue): void {
  if (!isJsonObject(source)) {
    throw new Error(`Expected object, got ${source}`);
  }
  for (const key in source) {
    if (isJsonObject(source[key])) {
      if (!isJsonObject(target[key])) {
        target[key] = {};
      }
      deepMerge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
}

type JsonValue = string | number | boolean | null | AnyJsonObject | JsonArray;

interface AnyJsonObject {
  [key: string]: JsonValue;
}

interface JsonArray extends Array<JsonValue> {}

function isJsonObject(value: JsonValue): value is AnyJsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
