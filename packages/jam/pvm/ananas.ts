import { instantiate } from "@fluffylabs/anan-as/release-mini-inline";
import { check, OK, Result, tryAsU32, type U32 } from "@typeberry/utils";
import {
  type Gas,
  getPageStartAddress,
  type IGasCounter,
  type IMemory,
  type IPvmInterpreter,
  type IRegisters,
  NO_OF_REGISTERS,
  type PageFault,
  REGISTER_BYTE_SIZE,
  Status,
  tryAsGas,
} from "./interface.js";

type Ananas = Awaited<ReturnType<typeof instantiate>> & {
  __collect?: () => void;
};

const INF_STEPS = 2 ** 32 - 1;
const USE_BLOCK_GAS = false;
const PAGES_TO_PREALLOCATE = 192;
const MAX_POOL_SIZE = 8;
const MAX_POOLED_MEMORY_BYTES = 128 * 1024 * 1024;

const ananasPool: AnanasInterpreter[] = [];

/** Acquire a reusable Ananas WASM instance from the pool (or instantiate one). */
export async function acquireAnanas(): Promise<AnanasInterpreter> {
  const existing = ananasPool.pop();
  if (existing !== undefined) {
    return existing;
  }
  return await AnanasInterpreter.new();
}

/** Return an Ananas instance to the pool for reuse unless its WASM heap grew too large. */
export function releaseAnanas(instance: AnanasInterpreter): void {
  instance.collect();
  if (ananasPool.length < MAX_POOL_SIZE && instance.getWasmMemoryBytes() <= MAX_POOLED_MEMORY_BYTES) {
    ananasPool.push(instance);
  }
}

class AnanasRegisters implements IRegisters {
  constructor(private readonly instance: Ananas) {}

  getAllEncoded(): Uint8Array {
    return this.instance.getRegisters();
  }

  setAllEncoded(bytes: Uint8Array): void {
    check`${bytes.length === NO_OF_REGISTERS * REGISTER_BYTE_SIZE}
          Incorrect size of input registers. Got: ${bytes.length},
          need: ${NO_OF_REGISTERS * REGISTER_BYTE_SIZE}`;
    this.instance.setRegisters(lowerBytes(bytes));
  }
}

class AnanasMemory implements IMemory {
  constructor(private readonly instance: Ananas) {}

  store(address: U32, bytes: Uint8Array): Result<OK, PageFault> {
    if (this.instance.setMemory(address, bytes)) {
      return Result.ok(OK);
    }
    return Result.error({ address: getPageStartAddress(address) }, () => "Memory is unwritable!");
  }

  read(address: U32, result: Uint8Array): Result<OK, PageFault> {
    if (result.length === 0) {
      return Result.ok(OK);
    }
    const newResult = this.instance.getMemory(address, result.length);
    if (newResult === null) {
      return Result.error({ address: getPageStartAddress(address) }, () => "Memory is inaccessible!");
    }
    result.set(newResult, 0);
    return Result.ok(OK);
  }

  readSlice(address: U32, length: U32): Result<Uint8Array, PageFault> {
    if (length === 0) {
      return Result.ok(new Uint8Array(0));
    }
    const newResult = this.instance.getMemory(address, length);
    if (newResult === null) {
      return Result.error({ address: getPageStartAddress(address) }, () => "Memory is inaccessible!");
    }
    return Result.ok(newResult);
  }
}

class AnanasGasCounter implements IGasCounter {
  initialGas: Gas = tryAsGas(0n);

  constructor(private readonly instance: Ananas) {}

  get(): Gas {
    return tryAsGas(this.instance.getGasLeft());
  }

  set(g: Gas): void {
    this.instance.setGasLeft(g);
  }

  sub(g: Gas): boolean {
    const result = this.instance.getGasLeft() - g;
    if (result >= 0n) {
      this.instance.setGasLeft(result);
      return false;
    }
    this.instance.setGasLeft(0n);
    return true;
  }

  used(): Gas {
    const gasConsumed = this.initialGas - this.get();
    if (gasConsumed < 0n) {
      return this.initialGas;
    }
    return tryAsGas(gasConsumed);
  }
}

export class AnanasInterpreter implements IPvmInterpreter {
  readonly registers: AnanasRegisters;
  readonly memory: AnanasMemory;
  readonly gas: AnanasGasCounter;
  // Ananas's setNextProgramCounter only updates getProgramCounter() after nSteps runs.
  private pendingPc: number | null = null;
  // Tracks whether WASM allocations occurred since the last `__collect()` sweep.
  private dirty = false;

  private constructor(private readonly instance: Ananas) {
    this.registers = new AnanasRegisters(instance);
    this.memory = new AnanasMemory(instance);
    this.gas = new AnanasGasCounter(instance);
  }

  static async new(): Promise<AnanasInterpreter> {
    const instance = await instantiate({
      env: {
        abort: () => {
          throw new Error("Abort called from WASM");
        },
      },
    });
    return new AnanasInterpreter(instance);
  }

  resetJam(program: Uint8Array, args: Uint8Array, pc: number, gas: Gas): void {
    this.collect();
    const programArr = lowerBytes(program);
    const argsArr = lowerBytes(args);
    this.pendingPc = null;
    this.dirty = true;
    this.gas.initialGas = gas;
    this.instance.resetJAM(programArr, pc, gas, argsArr, true, USE_BLOCK_GAS, PAGES_TO_PREALLOCATE);
  }

  resetGeneric(program: Uint8Array, pc: number, gas: Gas): void {
    this.collect();
    const programArr = lowerBytes(program);
    const emptyRegisters = Array(NO_OF_REGISTERS * REGISTER_BYTE_SIZE).fill(0);
    const pageMap = new Uint8Array();
    const chunks = new Uint8Array();
    this.dirty = true;
    this.gas.initialGas = gas;
    this.instance.resetGenericWithMemory(
      programArr,
      emptyRegisters,
      pageMap,
      chunks,
      gas,
      false,
      USE_BLOCK_GAS,
      PAGES_TO_PREALLOCATE,
    );
    if (pc !== 0) {
      this.instance.setNextProgramCounter(pc);
      this.pendingPc = pc;
    } else {
      this.pendingPc = null;
    }
  }

  /** Reclaim unreferenced WASM heap objects in AssemblyScript's `minimal` runtime. */
  collect(): void {
    if (!this.dirty) {
      return;
    }
    this.instance.__collect?.();
    this.dirty = false;
  }

  runProgram(): void {
    this.pendingPc = null;
    // Max u32 avoids repeated JS <-> WASM bouncing until program exits or traps.
    while (this.instance.nSteps(INF_STEPS)) {}
  }

  getStatus(): Status {
    const status = this.instance.getStatus();
    if (status < 0) {
      return Status.OK;
    }
    check`${Status[status] !== undefined} Invalid status returned: ${status}`;
    return status;
  }

  getPC(): number {
    return this.pendingPc ?? this.instance.getProgramCounter();
  }

  getExitParam(): U32 | null {
    return tryAsU32(this.instance.getExitArg());
  }

  getWasmMemoryBytes(): number {
    return this.instance.memory.buffer.byteLength;
  }
}

function lowerBytes(data: Uint8Array): number[] {
  const r = new Array<number>(data.length);
  for (let i = 0; i < data.length; i++) {
    r[i] = data[i];
  }
  return r;
}
