import { tryAsU32, type U32 } from "@typeberry/numbers";
import { asOpaqueType, type Opaque } from "@typeberry/utils";
import type { HostCallMemory } from "./host-call-memory.js";
import type { HostCallRegisters } from "./host-call-registers.js";
import { type IGasCounter, type RegisterIndex, type SmallGas, tryAsRegisterIndex, tryAsSmallGas } from "./interface.js";

/** Strictly-typed host call index. */
export type HostCallIndex = Opaque<U32, "HostCallIndex[U32]">;
export const tryAsHostCallIndex = (v: number): HostCallIndex => asOpaqueType(tryAsU32(v));

/** Host-call exit reason. https://graypaper.fluffylabs.dev/#/ab2cdbd/24a30124a501?v=0.7.2 */
export enum PvmExecution {
  Halt = 0,
  Panic = 1,
  OOG = 2,
}

export function traceRegisters(...regs: number[]): RegisterIndex[] {
  return regs.map(tryAsRegisterIndex);
}

export type HostCallExit = PvmExecution | undefined;

export interface HostCallHandler {
  readonly name: string;
  readonly index: HostCallIndex;
  readonly basicGasCost: SmallGas;
  readonly currentServiceId: U32;
  readonly tracedRegisters: RegisterIndex[];
  execute(gas: IGasCounter, regs: HostCallRegisters, memory: HostCallMemory): HostCallExit | Promise<HostCallExit>;
}

export const DEFAULT_HOST_CALL_GAS = tryAsSmallGas(10);

export function defineHostCall(
  name: string,
  index: number,
  currentServiceId: U32,
  tracedRegs: number[],
  execute: HostCallHandler["execute"],
  basicGasCost: SmallGas = DEFAULT_HOST_CALL_GAS,
): HostCallHandler {
  return {
    name,
    index: tryAsHostCallIndex(index),
    basicGasCost,
    currentServiceId,
    tracedRegisters: traceRegisters(...tracedRegs),
    execute,
  };
}
