import devTinyJson from "./typeberry-dev-tiny.json" with { type: "json" };

const DEFAULT_ADDITIONAL_BOOTNODE = "e3r2oc62zwfj3crnuifuvsxvbtlzetk4o5qyhetkhagsc2fgl2oka@127.0.0.1:40000";

/** Return a fresh copy of the default config, derived from `typeberry-dev-tiny.json`. */
export function getDefaultConfig(): Record<string, unknown> {
  const base = structuredClone(devTinyJson) as Record<string, unknown>;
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

/** Return a fresh copy of the tiny dev config. */
export function getDevTinyConfig(): Record<string, unknown> {
  return structuredClone(devTinyJson) as Record<string, unknown>;
}
