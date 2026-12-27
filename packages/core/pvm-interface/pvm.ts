import type { U32 } from "@typeberry/numbers";
import type { Gas, IGasCounter } from "./gas.js";
import type { IMemory } from "./memory.js";
import type { IRegisters } from "./registers.js";
import type { Status } from "./status.js";

export type RunProgramAsyncOptions = {
  /** Optional AbortSignal to cancel execution before or during runProgramAsync(). */
  signal?: AbortSignal;
  /** Time-slice budget in milliseconds (used by cooperative WASM fallback). */
  sliceMs?: number;
  /** Step chunk size per slice (used by cooperative WASM fallback). */
  stepSlice?: number;
};

export interface IPvmInterpreter {
  /** Manipulate gas. */
  readonly gas: IGasCounter;

  /** Manipulate registers. */
  readonly registers: IRegisters;

  /** Manipulate memory. */
  readonly memory: IMemory;

  /** Prepare SPI program to be executed. */
  resetJam(program: Uint8Array, args: Uint8Array, pc: number, gas: Gas): void;

  /** Prepare a generic (non-SPI) program to be executed. */
  resetGeneric(rawProgram: Uint8Array, pc: number, gas: Gas): void;

  /** Execute loaded program synchronously. */
  runProgram(): void;

  /**
   * Execute loaded program without blocking the JS event loop (libuv worker thread
   * for native JIT, cooperative time-slicing for WASM fallback).
   */
  runProgramAsync?(options?: RunProgramAsyncOptions): Promise<void>;

  /** Get current Status. */
  getStatus(): Status;

  /** Get current Program Counter. */
  getPC(): number;

  /** Get exit args. Needed in case of HOST or FAULT. */
  getExitParam(): U32 | null;
}
