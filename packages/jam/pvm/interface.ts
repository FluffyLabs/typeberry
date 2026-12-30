import {
  asOpaqueType,
  type OK,
  type Opaque,
  type Result,
  tryAsU32,
  tryAsU64,
  type U32,
  type U64,
} from "@typeberry/utils";

export const NO_OF_REGISTERS = 13;
export const REGISTER_BYTE_SIZE = 8;
export const PAGE_SIZE = 2 ** 12; // Z_P from GP
const PAGE_SIZE_SHIFT = 12;
export const MAX_MEMORY_INDEX = 0xffff_ffff;
export const MEMORY_SIZE = MAX_MEMORY_INDEX + 1;

export type RegisterIndex = Opaque<number, "RegisterIndex">;
export function tryAsRegisterIndex(idx: number): RegisterIndex {
  if (idx < 0 || idx >= NO_OF_REGISTERS || !Number.isInteger(idx)) {
    throw new Error(`Invalid register index: ${idx}`);
  }
  return asOpaqueType(idx);
}

/** Gas measuring type (always backed by U64 bigint). */
export type Gas = Opaque<U64, "Gas[U64]">;
export type BigGas = Gas;
export type SmallGas = Gas;

/** Attempt to convert a number or bigint into U64 gas representation. */
export const tryAsGas = (v: number | bigint): Gas => asOpaqueType(tryAsU64(v));
export const tryAsBigGas = tryAsGas;
export const tryAsSmallGas = tryAsGas;

export type PageFault = {
  address: U32;
};

export function getPageStartAddress(address: U32): U32 {
  return tryAsU32(((address >>> PAGE_SIZE_SHIFT) << PAGE_SIZE_SHIFT) >>> 0);
}

/** Result codes for PVM execution. https://graypaper.fluffylabs.dev/#/ab2cdbd/2e43002e4300?v=0.7.2 */
export enum Status {
  OK = 255,
  HALT = 0,
  PANIC = 1,
  FAULT = 2,
  HOST = 3,
  OOG = 4,
}

export interface IGasCounter {
  initialGas: Gas;
  get(): Gas;
  set(g: Gas): void;
  /** Returns true if there was an underflow. */
  sub(g: Gas): boolean;
  used(): Gas;
}

export interface IRegisters {
  getAllEncoded(): Uint8Array;
  setAllEncoded(bytes: Uint8Array): void;
}

export interface IMemory {
  store(address: U32, bytes: Uint8Array): Result<OK, PageFault>;
  read(address: U32, result: Uint8Array): Result<OK, PageFault>;
  /** Check page readability first, then allocate and return the requested slice. */
  readSlice(address: U32, length: U32): Result<Uint8Array, PageFault>;
}

export interface IPvmInterpreter {
  readonly gas: IGasCounter;
  readonly registers: IRegisters;
  readonly memory: IMemory;
  resetJam(program: Uint8Array, args: Uint8Array, pc: number, gas: Gas): void;
  resetGeneric(rawProgram: Uint8Array, pc: number, gas: Gas): void;
  runProgram(): void;
  getStatus(): Status;
  getPC(): number;
  getExitParam(): U32 | null;
}
