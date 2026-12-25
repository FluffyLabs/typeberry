import { tryAsU64 } from "@typeberry/numbers";

/**
 * Host call result constants.
 * https://graypaper.fluffylabs.dev/#/85129da/2c7c022c7c02?v=0.6.3
 */
export const HostCallResult = {
  NONE: tryAsU64(0xffff_ffff_ffff_ffffn), // 2**64 - 1
  WHAT: tryAsU64(0xffff_ffff_ffff_fffen), // 2**64 - 2
  OOB: tryAsU64(0xffff_ffff_ffff_fffdn), // 2**64 - 3
  WHO: tryAsU64(0xffff_ffff_ffff_fffcn), // 2**64 - 4
  FULL: tryAsU64(0xffff_ffff_ffff_fffbn), // 2**64 - 5
  CORE: tryAsU64(0xffff_ffff_ffff_fffan), // 2**64 - 6
  CASH: tryAsU64(0xffff_ffff_ffff_fff9n), // 2**64 - 7
  LOW: tryAsU64(0xffff_ffff_ffff_fff8n), // 2**64 - 8
  HUH: tryAsU64(0xffff_ffff_ffff_fff7n), // 2**64 - 9
  OK: tryAsU64(0n),
} as const;
