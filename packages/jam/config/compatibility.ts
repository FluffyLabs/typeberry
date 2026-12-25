export enum GpVersion {
  V0_7_2 = "0.7.2",
  V0_8_0 = "0.8.0",
}

// NOTE: Also acts as supported versions in order.
const ALL_VERSIONS_IN_ORDER = [GpVersion.V0_7_2, GpVersion.V0_8_0];

export const DEFAULT_VERSION = GpVersion.V0_7_2;

export let CURRENT_VERSION =
  parseCurrentVersion(typeof process === "undefined" ? undefined : process.env.GP_VERSION) ?? DEFAULT_VERSION;

function parseCurrentVersion(raw?: string): GpVersion | undefined {
  if (raw === undefined) {
    return undefined;
  }
  for (const v of Object.values(GpVersion)) {
    if (raw === v) {
      return v;
    }
  }
  throw new Error(
    `Configured environment variable GP_VERSION is unknown: '${raw}'. Use one of: ${ALL_VERSIONS_IN_ORDER}`,
  );
}

export class Compatibility {
  static override(version?: GpVersion) {
    CURRENT_VERSION = version ?? DEFAULT_VERSION;
  }

  static is(...version: GpVersion[]) {
    if (CURRENT_VERSION === undefined) {
      return version.includes(DEFAULT_VERSION);
    }
    return version.includes(CURRENT_VERSION);
  }

  static isGreaterOrEqual(version: GpVersion) {
    const index = ALL_VERSIONS_IN_ORDER.indexOf(version);
    if (index === -1) {
      throw new Error(`Invalid version: ${version}. Not found amongst supported versions: ${ALL_VERSIONS_IN_ORDER}`);
    }
    return Compatibility.is(...ALL_VERSIONS_IN_ORDER.slice(index));
  }
}
