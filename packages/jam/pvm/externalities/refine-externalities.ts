import type { Segment, SegmentIndex, ServiceId } from "@typeberry/block";
import type { BytesBlob } from "@typeberry/bytes";
import type { Blake2bHash } from "@typeberry/hash";
import { tryAsU64, type U64 } from "@typeberry/numbers";
import { asOpaqueType, type OK, type Opaque, type Result } from "@typeberry/utils";
import type { HostCallMemory } from "../host-call-memory.js";
import type { HostCallRegisters } from "../host-call-registers.js";
import type { BigGas, Status } from "../interface.js";
import type { ProgramDecoderError } from "../program-decoder.js";

export type ProgramCounter = Opaque<U64, "ProgramCounter[u64]">;
export const tryAsProgramCounter = (v: number | bigint): ProgramCounter => asOpaqueType(tryAsU64(v));

export type MachineId = Opaque<U64, "MachineId[u64]">;
export const tryAsMachineId = (v: number | bigint): MachineId => asOpaqueType(tryAsU64(v));

export type MachineStatus =
  | { status: typeof Status.HOST; hostCallIndex: U64 }
  | { status: typeof Status.FAULT; address: U64 }
  | { status: typeof Status.OK | typeof Status.HALT | typeof Status.PANIC | typeof Status.OOG };

export type MachineResult = {
  result: MachineStatus;
  gas: BigGas;
  registers: HostCallRegisters;
};

export enum MemoryOperation {
  Void = 0,
  ZeroRead = 1,
  ZeroWrite = 2,
  Read = 3,
  Write = 4,
}

export const toMemoryOperation = (v: number | bigint): MemoryOperation | null =>
  v <= MemoryOperation.Write && v >= MemoryOperation.Void ? Number(v) : null;

export enum PeekPokeError {
  SourcePageFault = 0,
  DestinationPageFault = 1,
  NoMachine = 2,
}

export enum PagesError {
  NoMachine = 0,
  InvalidOperation = 1,
  InvalidPage = 2,
}

export const NoMachineError = Symbol("Machine index not found.");
export type NoMachineError = typeof NoMachineError;

export const SegmentExportError = Symbol("Too many segments already exported.");
export type SegmentExportError = typeof SegmentExportError;

/** Host functions external invocations available during refine phase. */
export interface RefineExternalities {
  getExportedSegments(): readonly Segment[];
  machineExpunge(machineIndex: MachineId): Promise<Result<ProgramCounter, NoMachineError>>;
  machinePeekFrom(
    machineIndex: MachineId,
    destinationStart: U64,
    sourceStart: U64,
    length: U64,
    destination: HostCallMemory,
  ): Promise<Result<OK, PeekPokeError>>;
  machinePokeInto(
    machineIndex: MachineId,
    sourceStart: U64,
    destinationStart: U64,
    length: U64,
    source: HostCallMemory,
  ): Promise<Result<OK, PeekPokeError>>;
  machineInit(code: BytesBlob, programCounter: ProgramCounter): Promise<Result<MachineId, ProgramDecoderError>>;
  machineInvoke(
    machineIndex: MachineId,
    gas: BigGas,
    registers: HostCallRegisters,
  ): Promise<Result<MachineResult, NoMachineError>>;
  exportSegment(segment: Segment): Result<SegmentIndex, SegmentExportError>;
  historicalLookup(serviceId: ServiceId | null, hash: Blake2bHash): Promise<BytesBlob | null>;
  machinePages(
    machineIndex: MachineId,
    pageStart: U64,
    pageCount: U64,
    requestType: MemoryOperation | null,
  ): Promise<Result<OK, PagesError>>;
}
