import { BytesBlob } from "@typeberry/bytes";
import { Level, Logger } from "@typeberry/logger";
import type { U32, U64 } from "@typeberry/numbers";
import type { IoTracker } from "./ecalli-io-tracker.js";
import type { HostCallIndex } from "./host-call-handler.js";
import type { HostCallRegisters } from "./host-call-registers.js";
import type { Gas } from "./interface.js";
import { ARGS_SEGMENT } from "./spi-decoder.js";

const ecalliLogger = Logger.new(import.meta.filename, "ecalli");

export type IoTraceOutput = (line: string) => void;

const defaultOutput: IoTraceOutput = (line) => {
  ecalliLogger.trace`${line}`;
};

/**
 * Ecalli PVM IO Trace Logger (JIP-6 format).
 * @see https://github.com/tomusdrw/JIPs/pull/2
 */
export class EcalliTraceLogger {
  tracker(): IoTraceTracker {
    return new IoTraceTracker();
  }

  static isTraceEnabled(): boolean {
    return ecalliLogger.getLevel() <= Level.TRACE;
  }

  static create(): EcalliTraceLogger | null {
    if (!EcalliTraceLogger.isTraceEnabled()) {
      return null;
    }
    return EcalliTraceLogger.new(defaultOutput);
  }

  static new(output: IoTraceOutput): EcalliTraceLogger {
    return new EcalliTraceLogger(output);
  }

  private constructor(private readonly output: IoTraceOutput) {}

  logContext(context: string): void {
    this.output(context);
  }

  logProgram(program: Uint8Array, args: Uint8Array): void {
    this.output(`program ${BytesBlob.blobFrom(program)}`);
    if (args.length > 0) {
      this.output(`memwrite ${toHexAddress(ARGS_SEGMENT)} len=${args.length} <- ${BytesBlob.blobFrom(args)}`);
    }
  }

  logStart(pc: number, gas: Gas, registers: HostCallRegisters): void {
    this.output(`start pc=${pc} gas=${gas} ${registers}`);
  }

  logEcalli(index: HostCallIndex, pc: number, gas: Gas, registers: HostCallRegisters): void {
    this.output(`ecalli=${index} pc=${pc} gas=${gas} ${registers}`);
  }

  logMemRead(address: number, len: number, data: string): void {
    this.output(`memread ${toHexAddress(address)} len=${len} -> ${data}`);
  }

  logMemWrite(address: number, len: number, data: string): void {
    this.output(`memwrite ${toHexAddress(address)} len=${len} <- ${data}`);
  }

  logSetReg(index: number, value: bigint): void {
    const paddedIdx = index.toString().padStart(2, "0");
    this.output(`setreg r${paddedIdx} <- 0x${value.toString(16)}`);
  }

  logSetGas(gas: Gas): void {
    this.output(`setgas <- ${gas}`);
  }

  logHostActions(ioTracker: IoTraceTracker | null, gasBefore: Gas, gasAfter: Gas): void {
    if (ioTracker === null) {
      return;
    }
    for (const op of ioTracker.reads.sort((a, b) => a.address - b.address)) {
      this.logMemRead(op.address, op.len, op.hex);
    }
    for (const op of ioTracker.writes.sort((a, b) => a.address - b.address)) {
      this.logMemWrite(op.address, op.len, op.hex);
    }
    for (const [idx, val] of [...ioTracker.registers.entries()].sort((a, b) => a[0] - b[0])) {
      this.logSetReg(idx, val);
    }
    if (gasBefore !== gasAfter) {
      this.logSetGas(gasAfter);
    }
  }

  logPanic(argument: number, pc: number, gas: Gas, registers: HostCallRegisters): void {
    this.output(`PANIC=${argument} pc=${pc} gas=${gas} ${registers}`);
  }

  logOog(pc: number, gas: Gas, registers: HostCallRegisters): void {
    this.output(`OOG pc=${pc} gas=${gas} ${registers}`);
  }

  logHalt(pc: number, gas: Gas, registers: HostCallRegisters): void {
    this.output(`HALT pc=${pc} gas=${gas} ${registers}`);
  }
}

function toHexAddress(address: number): string {
  return `0x${address.toString(16).padStart(8, "0")}`;
}

type MemoryOperation = { address: number; hex: string; len: number };

export class IoTraceTracker implements IoTracker {
  reads: MemoryOperation[] = [];
  writes: MemoryOperation[] = [];
  registers: Map<number, U64> = new Map();

  setReg(idx: number, val: U64): void {
    this.registers.set(idx, val);
  }

  memRead(address: U32, data: Uint8Array): void {
    this.reads.push({ address, hex: BytesBlob.blobFrom(data).toString(), len: data.length });
  }

  memWrite(address: U32, data: Uint8Array): void {
    this.writes.push({ address, hex: BytesBlob.blobFrom(data).toString(), len: data.length });
  }

  clear(): void {
    this.reads.length = 0;
    this.writes.length = 0;
    this.registers.clear();
  }
}
