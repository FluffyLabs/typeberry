import { assertNever, check, safeAllocUint8Array } from "@typeberry/utils";
import { acquireAnanas, releaseAnanas } from "./ananas.js";
import { EcalliTraceLogger } from "./ecalli-trace-logger.js";
import { PvmExecution, tryAsHostCallIndex } from "./host-call-handler.js";
import { HostCallMemory } from "./host-call-memory.js";
import { HostCallRegisters } from "./host-call-registers.js";
import type { HostCalls } from "./host-calls.js";
import { type Gas, type IPvmInterpreter, Status } from "./interface.js";

export enum ReturnStatus {
  OK = 0,
  OOG = 1,
  PANIC = 2,
}

export type ReturnValue<TGas = Gas> = {
  consumedGas: TGas;
} & (
  | {
      status: ReturnStatus.OK;
      memorySlice: Uint8Array;
    }
  | {
      status: ReturnStatus.OOG | ReturnStatus.PANIC;
    }
);

export class HostCallsExecutor {
  static new(hostCalls: HostCalls, ioTracer: EcalliTraceLogger | null = EcalliTraceLogger.create()) {
    return new HostCallsExecutor(hostCalls, ioTracer);
  }

  private constructor(
    private readonly hostCalls: HostCalls,
    private readonly ioTracer: EcalliTraceLogger | null,
  ) {}

  private getReturnValue(
    status: Status,
    pvmInstance: IPvmInterpreter,
    registers: HostCallRegisters,
    memory: HostCallMemory,
  ): ReturnValue {
    const consumedGas = pvmInstance.gas.used();
    const pc = pvmInstance.getPC();
    const gas = pvmInstance.gas.get();

    if (status === Status.OOG) {
      this.ioTracer?.logOog(pc, gas, registers);
      return { consumedGas, status: ReturnStatus.OOG };
    }

    if (status === Status.HALT) {
      this.ioTracer?.logHalt(pc, gas, registers);
      const address = registers.get(7);
      const length = Number(registers.get(8) & 0xffff_ffffn);
      const result = safeAllocUint8Array(length);
      const loadResult = memory.loadInto(result, address);
      if (loadResult.isError) {
        return { consumedGas, status: ReturnStatus.OK, memorySlice: new Uint8Array() };
      }
      return { consumedGas, status: ReturnStatus.OK, memorySlice: result };
    }

    this.ioTracer?.logPanic(pvmInstance.getExitParam() ?? 0, pc, gas, registers);
    return { consumedGas, status: ReturnStatus.PANIC };
  }

  private async execute(pvmInstance: IPvmInterpreter, initialPc: number): Promise<ReturnValue> {
    const ioTracker = this.ioTracer?.tracker() ?? null;
    const registers = HostCallRegisters.fromRaw(pvmInstance.registers.getAllEncoded());
    registers.ioTracker = ioTracker;
    const memory = HostCallMemory.new(pvmInstance.memory);
    memory.ioTracker = ioTracker;
    const gas = pvmInstance.gas;

    this.ioTracer?.logStart(initialPc, gas.get(), registers);

    for (;;) {
      pvmInstance.runProgram();
      registers.setEncoded(pvmInstance.registers.getAllEncoded());
      const status = pvmInstance.getStatus();
      const pc = pvmInstance.getPC();
      const exitParam = pvmInstance.getExitParam() ?? -1;

      if (status !== Status.HOST) {
        return this.getReturnValue(status, pvmInstance, registers, memory);
      }

      check`${exitParam !== -1} Expected non-null exit param when status is Status.HOST`;
      const hostCallIndex = tryAsHostCallIndex(exitParam);
      const hostCall = this.hostCalls.get(hostCallIndex);

      const gasBefore = gas.get();
      const underflow = gas.sub(hostCall.basicGasCost);
      const pcLog = `[PC: ${pc}]`;
      if (underflow) {
        const gasAfterBasicGas = gas.get();
        this.hostCalls.traceHostCall(`${pcLog} OOG`, hostCallIndex, hostCall, registers, gasAfterBasicGas);
        this.ioTracer?.logSetGas(gasAfterBasicGas);
        return this.getReturnValue(Status.OOG, pvmInstance, registers, memory);
      }

      this.ioTracer?.logEcalli(hostCallIndex, pc, gasBefore, registers);
      this.hostCalls.traceHostCall(`${pcLog} Invoking`, hostCallIndex, hostCall, registers, gasBefore);
      ioTracker?.clear();

      // Avoid awaiting synchronous host calls (all general + accumulate calls).
      const maybeResult = hostCall.execute(gas, registers, memory);
      const result = maybeResult instanceof Promise ? await maybeResult : maybeResult;

      const gasAfter = gas.get();
      this.ioTracer?.logHostActions(ioTracker, gasBefore, gasAfter);
      this.hostCalls.traceHostCall(
        result === undefined ? `${pcLog} Result` : `${pcLog} Status(${PvmExecution[result]})`,
        hostCallIndex,
        hostCall,
        registers,
        gasAfter,
      );
      pvmInstance.registers.setAllEncoded(registers.getEncoded());

      if (result === PvmExecution.Halt) {
        return this.getReturnValue(Status.HALT, pvmInstance, registers, memory);
      }
      if (result === PvmExecution.Panic) {
        return this.getReturnValue(Status.PANIC, pvmInstance, registers, memory);
      }
      if (result === PvmExecution.OOG) {
        return this.getReturnValue(Status.OOG, pvmInstance, registers, memory);
      }
      if (result === undefined) {
        continue;
      }
      assertNever(result);
    }
  }

  async runProgram(program: Uint8Array, args: Uint8Array, initialPc: number, initialGas: Gas): Promise<ReturnValue> {
    const pvmInstance = await acquireAnanas();
    pvmInstance.resetJam(program, args, initialPc, initialGas);
    try {
      this.ioTracer?.logProgram(program, args);
      return await this.execute(pvmInstance, initialPc);
    } finally {
      releaseAnanas(pvmInstance);
    }
  }
}
