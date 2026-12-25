import { SEGMENT_BYTES, type Segment } from "@typeberry/block";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { codec, Decoder, Encoder, tryAsExactBytes } from "@typeberry/codec";
import { minU64, tryAsU64 } from "@typeberry/numbers";
import { assertNever, check, resultToString, safeAllocUint8Array } from "@typeberry/utils";
import {
  PagesError,
  PeekPokeError,
  type RefineExternalities,
  toMemoryOperation,
  tryAsMachineId,
  tryAsProgramCounter,
} from "../externalities/refine-externalities.js";
import { defineHostCall, type HostCallHandler, PvmExecution } from "../host-call-handler.js";
import { HostCallRegisters } from "../host-call-registers.js";
import { NO_OF_REGISTERS, REGISTER_BYTE_SIZE, Status, tryAsBigGas } from "../interface.js";
import { logger } from "../logger.js";
import { HostCallResult } from "./results.js";
import { CURRENT_SERVICE_ID, clampU64ToU32, getServiceIdOrCurrent, readHash, writeSliceToMemory } from "./utils.js";

const IN_OUT_REG = 7;

const gasAndRegistersCodec = codec.object({
  gas: codec.i64,
  registers: codec.bytes(NO_OF_REGISTERS * REGISTER_BYTE_SIZE),
});
const GAS_REGISTERS_SIZE = tryAsExactBytes(gasAndRegistersCodec.sizeHint);

export function historicalLookupHostCall(refine: RefineExternalities): HostCallHandler {
  return defineHostCall("HistoricalLookup", 6, CURRENT_SERVICE_ID, [7, 8, 9], async (_gas, regs, memory) => {
    const serviceId = getServiceIdOrCurrent(IN_OUT_REG, regs, CURRENT_SERVICE_ID);
    const hash = readHash(memory, regs.get(8));
    if (hash === null) {
      return PvmExecution.Panic;
    }
    const value = await refine.historicalLookup(serviceId, hash);
    logger.trace`[${CURRENT_SERVICE_ID}] HISTORICAL_LOOKUP(${serviceId}, ${hash}) <- ${value}`;
    return writeSliceToMemory(regs, memory, IN_OUT_REG, regs.get(9), 10, 11, value?.raw ?? null);
  });
}

export function exportHostCall(refine: RefineExternalities): HostCallHandler {
  return defineHostCall("Export", 7, CURRENT_SERVICE_ID, [7, 8], (_gas, regs, memory) => {
    const segmentLength = Number(minU64(regs.get(8), tryAsU64(SEGMENT_BYTES)));
    const segment: Segment = Bytes.zero(SEGMENT_BYTES);
    if (memory.loadInto(segment.raw.subarray(0, segmentLength), regs.get(IN_OUT_REG)).isError) {
      return PvmExecution.Panic;
    }
    const res = refine.exportSegment(segment);
    logger.trace`[${CURRENT_SERVICE_ID}] EXPORT(${segment.toStringTruncated()}) <- ${resultToString(res)}`;
    regs.set(IN_OUT_REG, res.isOk ? tryAsU64(res.ok) : HostCallResult.FULL);
    return undefined;
  });
}

export function machineHostCall(refine: RefineExternalities): HostCallHandler {
  return defineHostCall("Machine", 8, CURRENT_SERVICE_ID, [7, 8, 9], async (_gas, regs, memory) => {
    const code = BytesBlob.blobFrom(safeAllocUint8Array(clampU64ToU32(regs.get(8))));
    if (memory.loadInto(code.raw, regs.get(IN_OUT_REG)).isError) {
      return PvmExecution.Panic;
    }
    const entrypoint = tryAsProgramCounter(regs.get(9));
    const res = await refine.machineInit(code, entrypoint);
    regs.set(IN_OUT_REG, res.isError ? HostCallResult.HUH : res.ok);
    return undefined;
  });
}

export function peekHostCall(refine: RefineExternalities): HostCallHandler {
  return defineHostCall("Peek", 9, CURRENT_SERVICE_ID, [7, 8, 9, 10], async (_gas, regs, memory) => {
    const res = await refine.machinePeekFrom(
      tryAsMachineId(regs.get(7)),
      regs.get(8),
      regs.get(9),
      regs.get(10),
      memory,
    );
    if (res.isOk) {
      regs.set(7, HostCallResult.OK);
      return undefined;
    }
    if (res.error === PeekPokeError.NoMachine) {
      regs.set(7, HostCallResult.WHO);
      return undefined;
    }
    if (res.error === PeekPokeError.SourcePageFault) {
      return PvmExecution.Panic;
    }
    if (res.error === PeekPokeError.DestinationPageFault) {
      regs.set(7, HostCallResult.OOB);
      return undefined;
    }
    assertNever(res.error);
  });
}

export function pokeHostCall(refine: RefineExternalities): HostCallHandler {
  return defineHostCall("Poke", 10, CURRENT_SERVICE_ID, [7, 8, 9, 10], async (_gas, regs, memory) => {
    const res = await refine.machinePokeInto(
      tryAsMachineId(regs.get(7)),
      regs.get(8),
      regs.get(9),
      regs.get(10),
      memory,
    );
    if (res.isOk) {
      regs.set(7, HostCallResult.OK);
      return undefined;
    }
    if (res.error === PeekPokeError.NoMachine) {
      regs.set(7, HostCallResult.WHO);
      return undefined;
    }
    if (res.error === PeekPokeError.SourcePageFault) {
      return PvmExecution.Panic;
    }
    if (res.error === PeekPokeError.DestinationPageFault) {
      regs.set(7, HostCallResult.OOB);
      return undefined;
    }
    assertNever(res.error);
  });
}

export function pagesHostCall(refine: RefineExternalities): HostCallHandler {
  return defineHostCall("Pages", 11, CURRENT_SERVICE_ID, [7, 8, 9, 10], async (_gas, regs) => {
    const res = await refine.machinePages(
      tryAsMachineId(regs.get(7)),
      regs.get(8),
      regs.get(9),
      toMemoryOperation(regs.get(10)),
    );
    if (res.isOk) {
      regs.set(7, HostCallResult.OK);
      return undefined;
    }
    if (res.error === PagesError.NoMachine) {
      regs.set(7, HostCallResult.WHO);
      return undefined;
    }
    if (res.error === PagesError.InvalidOperation || res.error === PagesError.InvalidPage) {
      regs.set(7, HostCallResult.HUH);
      return undefined;
    }
    assertNever(res.error);
  });
}

export function invokeHostCall(refine: RefineExternalities): HostCallHandler {
  return defineHostCall("Invoke", 12, CURRENT_SERVICE_ID, [7, 8], async (_gas, regs, memory) => {
    const machineIndex = tryAsMachineId(regs.get(7));
    const destinationStart = regs.get(8);
    const initialData = Bytes.zero(GAS_REGISTERS_SIZE);
    if (memory.loadInto(initialData.raw, destinationStart).isError) {
      return PvmExecution.Panic;
    }
    // Check writeability before running the inner VM.
    if (memory.storeFrom(destinationStart, initialData.raw).isError) {
      return PvmExecution.Panic;
    }
    const gasRegisters = Decoder.decodeObject(gasAndRegistersCodec, initialData);
    const state = await refine.machineInvoke(
      machineIndex,
      tryAsBigGas(gasRegisters.gas),
      HostCallRegisters.fromRaw(gasRegisters.registers.raw),
    );
    if (state.isError) {
      regs.set(7, HostCallResult.WHO);
      return undefined;
    }
    const machineState = state.ok;
    const resultData = Encoder.encodeObject(gasAndRegistersCodec, {
      gas: machineState.gas,
      registers: Bytes.fromBlob(machineState.registers.getEncoded(), NO_OF_REGISTERS * REGISTER_BYTE_SIZE),
    });
    const storeResult = memory.storeFrom(destinationStart, resultData.raw);
    check`${storeResult.isOk} Memory writeability has been checked already.`;

    const returnState = machineState.result;
    if (returnState.status === Status.HOST) {
      regs.set(7, tryAsU64(returnState.status));
      regs.set(8, returnState.hostCallIndex);
      return undefined;
    }
    if (returnState.status === Status.FAULT) {
      regs.set(7, tryAsU64(returnState.status));
      regs.set(8, returnState.address);
      return undefined;
    }
    if (
      returnState.status === Status.PANIC ||
      returnState.status === Status.HALT ||
      returnState.status === Status.OOG
    ) {
      regs.set(7, tryAsU64(returnState.status));
      return undefined;
    }
    const statusName = Status[returnState.status] !== undefined ? Status[returnState.status] : "Unknown";
    throw new Error(`Unexpected inner PVM result: ${returnState.status} (${statusName})`);
  });
}

export function expungeHostCall(refine: RefineExternalities): HostCallHandler {
  return defineHostCall("Expunge", 13, CURRENT_SERVICE_ID, [7], async (_gas, regs) => {
    const res = await refine.machineExpunge(tryAsMachineId(regs.get(7)));
    regs.set(7, res.isOk ? res.ok : HostCallResult.WHO);
    return undefined;
  });
}

export function prepareRefineHandlers(refine: RefineExternalities): HostCallHandler[] {
  return [
    historicalLookupHostCall(refine),
    exportHostCall(refine),
    machineHostCall(refine),
    peekHostCall(refine),
    pokeHostCall(refine),
    pagesHostCall(refine),
    invokeHostCall(refine),
    expungeHostCall(refine),
  ];
}
