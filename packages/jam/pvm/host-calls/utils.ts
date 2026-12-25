import { type ServiceId, tryAsServiceId } from "@typeberry/block";
import { Bytes } from "@typeberry/bytes";
import { type Blake2bHash, HASH_SIZE } from "@typeberry/hash";
import { minU64, tryAsU32, tryAsU64, type U32, type U64, u32AsLeBytes, u64IntoParts } from "@typeberry/numbers";
import { check } from "@typeberry/utils";
import { PvmExecution } from "../host-call-handler.js";
import type { HostCallMemory } from "../host-call-memory.js";
import type { HostCallRegisters } from "../host-call-registers.js";
import { HostCallResult } from "./results.js";

const MAX_U32 = tryAsU32(2 ** 32 - 1);
const MAX_U32_BIG_INT = tryAsU64(MAX_U32);
export const SERVICE_ID_BYTES = 4;
export const CURRENT_SERVICE_ID = tryAsServiceId(2 ** 32 - 1);

export function getServiceIdOrCurrent(
  regNumber: number,
  regs: HostCallRegisters,
  currentServiceId: ServiceId,
): ServiceId | null {
  const regValue = regs.get(regNumber);
  if (regValue === 2n ** 64n - 1n) {
    return currentServiceId;
  }
  return getServiceId(regValue);
}

export function getServiceId(serviceId: U64): ServiceId | null {
  const { lower, upper } = u64IntoParts(serviceId);
  return upper === 0 ? tryAsServiceId(lower) : null;
}

export function writeServiceIdAsLeBytes(serviceId: ServiceId, destination: Uint8Array) {
  check`${destination.length >= SERVICE_ID_BYTES} Not enough space in the destination.`;
  destination.set(u32AsLeBytes(serviceId));
}

export function clampU64ToU32(value: U64): U32 {
  return value > MAX_U32_BIG_INT ? MAX_U32 : tryAsU32(Number(value));
}

/** Read a 32-byte hash from guest memory, returning null on page fault. */
export function readHash(memory: HostCallMemory, address: U64): Blake2bHash | null {
  const hash = Bytes.zero(HASH_SIZE);
  const res = memory.loadInto(hash.raw, address);
  return res.isError ? null : hash;
}

/**
 * Shared slice-and-store helper for `fetch`, `info`, `lookup`, `read`, and `historicalLookup`.
 * Writes `data[offset..offset+len]` into guest memory and sets `regs[outReg]` to `data.length` or `NONE`.
 */
export function writeSliceToMemory(
  regs: HostCallRegisters,
  memory: HostCallMemory,
  outReg: number,
  destAddr: U64,
  offsetReg: number,
  lenReg: number,
  data: Uint8Array | null,
): PvmExecution | undefined {
  const totalLen = tryAsU64(data === null ? 0 : data.length);
  const offset = minU64(regs.get(offsetReg), totalLen);
  const length = minU64(regs.get(lenReg), tryAsU64(totalLen - offset));
  const chunk = data === null ? new Uint8Array() : data.subarray(Number(offset), Number(offset + length));
  if (memory.storeFrom(destAddr, chunk).isError) {
    return PvmExecution.Panic;
  }
  regs.set(outReg, data === null ? HostCallResult.NONE : totalLen);
  return undefined;
}
