import fs from "node:fs";
import path from "node:path";

const CONFIG_DIR = import.meta.dirname;
const DEFAULT_ADDITIONAL_BOOTNODE = "e3r2oc62zwfj3crnuifuvsxvbtlzetk4o5qyhetkhagsc2fgl2oka@127.0.0.1:40000";

let cachedDevTiny: Record<string, unknown> | null = null;

function loadDevTiny(): Record<string, unknown> {
  if (cachedDevTiny === null) {
    const raw = fs.readFileSync(path.join(CONFIG_DIR, "typeberry-dev-tiny.json"), "utf8");
    cachedDevTiny = JSON.parse(raw) as Record<string, unknown>;
  }
  return structuredClone(cachedDevTiny);
}

/** Lazily load the default config, derived from `typeberry-dev-tiny.json`. */
export function getDefaultConfig(): Record<string, unknown> {
  const base = loadDevTiny();
  const chainSpec = base.chain_spec as Record<string, unknown>;
  const bootnodes = Array.isArray(chainSpec.bootnodes) ? (chainSpec.bootnodes as string[]) : [];
  return {
    ...base,
    database_base_path: "./database",
    chain_spec: {
      ...chainSpec,
      id: "typeberry-default",
      bootnodes: [DEFAULT_ADDITIONAL_BOOTNODE, ...bootnodes],
    },
  };
}

/** Lazily load the tiny dev config. */
export function getDevTinyConfig(): Record<string, unknown> {
  return loadDevTiny();
}
