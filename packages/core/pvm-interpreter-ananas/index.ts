import { instantiate as instantiateWasm } from "@fluffylabs/anan-as/release-stub-inline";
import { tryAsU32, type U32 } from "@typeberry/numbers";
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
  type RunProgramAsyncOptions,
  Status,
  tryAsBigGas,
  tryAsGas,
} from "@typeberry/pvm-interface";
import { check, OK, Result } from "@typeberry/utils";

type WasmAnanas = Awaited<ReturnType<typeof instantiateWasm>>;
type VmSession = ReturnType<WasmAnanas["createSession"]>;
type PvmEngine = { createSession(): VmSession };

// Single shared PVM engine per process/worker.
// Automatically uses `@bloodberry/pvm-native` (Blood native x86-64 JIT + 4 GB SIGSEGV sandbox)
// on Linux x64 unless `BLOODBERRY_PVM=wasm`, falling back seamlessly to zero-import WASM
// in browsers, macOS, Windows, and ARM64.
let sharedInstancePromise: Promise<PvmEngine> | null = null;

async function loadBestEngine(): Promise<PvmEngine> {
  if (
    typeof process !== "undefined" &&
    process.platform === "linux" &&
    process.arch === "x64" &&
    process.env.BLOODBERRY_PVM !== "wasm"
  ) {
    try {
      const nativeMod = await import("@bloodberry/pvm-native");
      if (nativeMod.isNativeJitAvailable()) {
        return (await nativeMod.instantiate()) as unknown as PvmEngine;
      }
    } catch {
      // Fall back to zero-import WASM when native addon is unavailable.
    }
  }
  return instantiateWasm({
    env: {
      abort: () => {
        throw new Error("Abort called from WASM");
      },
    },
  });
}

function getSharedInstance(): Promise<PvmEngine> {
  if (sharedInstancePromise === null) {
    sharedInstancePromise = loadBestEngine();
  }
  return sharedInstancePromise;
}

class AnanasRegisters implements IRegisters {
  static new(session: VmSession) {
    return new AnanasRegisters(session);
  }

  private constructor(private readonly session: VmSession) {}

  getAllEncoded(): Uint8Array {
    return this.session.state.regs;
  }

  setAllEncoded(bytes: Uint8Array): void {
    if (bytes.length !== NO_OF_REGISTERS * REGISTER_BYTE_SIZE) {
      check`${bytes.length === NO_OF_REGISTERS * REGISTER_BYTE_SIZE}
          Incorrect size of input registers. Got: ${bytes.length},
          need: ${NO_OF_REGISTERS * REGISTER_BYTE_SIZE}`;
    }
    this.session.setRegisters(bytes);
  }

  getAllU64(): BigUint64Array {
    const bytes = this.session.state.regs;
    return new BigUint64Array(bytes.buffer, bytes.byteOffset, NO_OF_REGISTERS);
  }
}

class AnanasMemory implements IMemory {
  static new(session: VmSession) {
    return new AnanasMemory(session);
  }

  private constructor(private readonly session: VmSession) {}

  store(address: U32, bytes: Uint8Array): Result<OK, PageFault> {
    if (this.session.writeMemory(address, bytes)) {
      return Result.ok(OK);
    }
    return Result.error({ address: getPageStartAddress(address) }, () => "Memory is unwritable!");
  }

  read(address: U32, result: Uint8Array): Result<OK, PageFault> {
    if (result.length === 0) {
      return Result.ok(OK);
    }
    if (!this.session.readMemoryInto(address, result)) {
      return Result.error({ address: getPageStartAddress(address) }, () => "Memory is inaccessible!");
    }
    return Result.ok(OK);
  }
}

class AnanasGasCounter implements IGasCounter {
  initialGas: Gas = tryAsGas(0n);

  static new(session: VmSession) {
    return new AnanasGasCounter(session);
  }

  private constructor(private readonly session: VmSession) {}

  get(): Gas {
    return this.session.state.gas as Gas;
  }

  set(g: Gas): void {
    this.session.setGas(typeof g === "bigint" ? g : BigInt(g));
  }

  sub(g: Gas): boolean {
    const cost = typeof g === "bigint" ? g : BigInt(g);
    const result = this.session.state.gas - cost;
    if (result >= 0n) {
      this.session.setGas(result);
      return false;
    }
    this.session.setGas(0n);
    return true;
  }

  used(): Gas {
    const gasConsumed = BigInt(this.initialGas) - BigInt(this.get());

    if (gasConsumed < 0) {
      return this.initialGas;
    }

    return tryAsBigGas(gasConsumed);
  }
}

const USE_BLOCK_GAS = false;
const PAGES_TO_PREALLOCATE = 192;

export class AnanasInterpreter implements IPvmInterpreter {
  readonly registers: AnanasRegisters;
  readonly memory: AnanasMemory;
  readonly gas: AnanasGasCounter;

  private constructor(private readonly session: VmSession) {
    this.registers = AnanasRegisters.new(session);
    this.memory = AnanasMemory.new(session);
    this.gas = AnanasGasCounter.new(session);
  }

  static async new() {
    const instance = await getSharedInstance();
    return new AnanasInterpreter(instance.createSession());
  }

  resetJam(program: Uint8Array, args: Uint8Array, pc: number, gas: Gas): void {
    this.gas.initialGas = gas;
    this.session.resetJam(program, args, pc, BigInt(gas), true, USE_BLOCK_GAS, PAGES_TO_PREALLOCATE);
  }

  resetGeneric(program: Uint8Array, pc: number, gas: Gas): void {
    this.gas.initialGas = gas;
    this.session.resetGeneric(program, pc, BigInt(gas), false, USE_BLOCK_GAS, PAGES_TO_PREALLOCATE);
  }

  nextStep(): boolean {
    return this.session.nextStep();
  }

  runProgram(): void {
    this.session.run();
  }

  async runProgramAsync(options?: RunProgramAsyncOptions): Promise<void> {
    await this.session.runAsync(options);
  }

  getStatus(): Status {
    const status = this.session.state.status;
    if (status < 0) {
      return Status.OK;
    }
    if (Status[status] === undefined) {
      check`${Status[status] !== undefined} Invalid status returned: ${status}`;
    }
    return status;
  }

  getPC(): number {
    return this.session.state.pc;
  }

  getExitParam(): U32 | null {
    return tryAsU32(this.session.state.exitCode);
  }

  dispose(): void {
    this.session.dispose();
  }
}
