import type { U32, U64 } from "@typeberry/numbers";

export interface IoTracker {
  setReg(idx: number, val: U64): void;
  memRead(address: U32, data: Uint8Array): void;
  memWrite(address: U32, data: Uint8Array): void;
  clear(): void;
}
