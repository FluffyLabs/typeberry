import {
  MAX_NUMBER_OF_EXPORTS_WP,
  type Segment,
  type SegmentIndex,
  type ServiceId,
  tryAsSegmentIndex,
} from "@typeberry/block";
import type { BytesBlob } from "@typeberry/bytes";
import { SortedArray } from "@typeberry/collections";
import type { Blake2bHash } from "@typeberry/hash";
import { tryAsU64, type U64 } from "@typeberry/numbers";
import { Ordering } from "@typeberry/ordering";
import {
  type AnanasInterpreter,
  acquireAnanas,
  type BigGas,
  deblobProgram,
  type HostCallMemory,
  HostCallRegisters,
  type IPvmInterpreter,
  type MachineId,
  type MachineResult,
  type MachineStatus,
  type MemoryOperation,
  NoMachineError,
  type PagesError,
  type PeekPokeError,
  type ProgramCounter,
  type ProgramDecoderError,
  type RefineExternalities,
  releaseAnanas,
  SegmentExportError,
  Status,
  tryAsBigGas,
  tryAsGas,
  tryAsMachineId,
  tryAsProgramCounter,
} from "@typeberry/pvm";
import type { State } from "@typeberry/state";
import { type OK, Result } from "@typeberry/utils";

type MachineEntry = [MachineId, AnanasInterpreter];
const NULL_INTERPRETER = undefined as unknown as AnanasInterpreter;

const machineComparator = (a: MachineEntry, b: MachineEntry) => {
  if (a[0] < b[0]) {
    return Ordering.Less;
  }
  if (a[0] > b[0]) {
    return Ordering.Greater;
  }
  return Ordering.Equal;
};

export type RefineExternalitiesParams = {
  currentServiceId: ServiceId;
  lookupState: State;
  exportOffset: number;
};

export class RefineExternalitiesImpl implements RefineExternalities {
  private machines: SortedArray<MachineEntry> = SortedArray.fromSortedArray(machineComparator);
  private readonly currentServiceId: ServiceId;
  private readonly lookupState: State;
  private readonly exportedSegments: Segment[] = [];
  private readonly exportOffset: number;

  static create(params: RefineExternalitiesParams) {
    return new RefineExternalitiesImpl(params);
  }

  private constructor(params: RefineExternalitiesParams) {
    this.currentServiceId = params.currentServiceId;
    this.lookupState = params.lookupState;
    this.exportOffset = params.exportOffset;
  }

  getExportedSegments(): readonly Segment[] {
    return this.exportedSegments;
  }

  machineExpunge(machineIndex: MachineId): Promise<Result<ProgramCounter, NoMachineError>> {
    const entry = this.machines.findExact([machineIndex, NULL_INTERPRETER]);
    if (entry === undefined) {
      return Promise.resolve(Result.error(NoMachineError, () => `Machine not found (id: ${machineIndex})`));
    }
    const pc = tryAsProgramCounter(entry[1].getPC());
    this.machines.removeOne(entry);
    releaseAnanas(entry[1]);
    return Promise.resolve(Result.ok(pc));
  }

  machinePages(
    _machineIndex: MachineId,
    _pageStart: U64,
    _pageCount: U64,
    _requestType: MemoryOperation | null,
  ): Promise<Result<OK, PagesError>> {
    throw new Error("Method not implemented.");
  }

  machinePeekFrom(
    _machineIndex: MachineId,
    _destinationStart: U64,
    _sourceStart: U64,
    _length: U64,
    _destination: HostCallMemory,
  ): Promise<Result<OK, PeekPokeError>> {
    throw new Error("Method not implemented.");
  }

  machinePokeInto(
    _machineIndex: MachineId,
    _sourceStart: U64,
    _destinationStart: U64,
    _length: U64,
    _source: HostCallMemory,
  ): Promise<Result<OK, PeekPokeError>> {
    throw new Error("Method not implemented.");
  }

  async machineInit(code: BytesBlob, programCounter: ProgramCounter): Promise<Result<MachineId, ProgramDecoderError>> {
    const deblobResult = deblobProgram(code.raw);
    if (deblobResult.isError) {
      return Result.error(deblobResult.error, deblobResult.details);
    }

    const innerPvm = await acquireAnanas();
    innerPvm.resetGeneric(code.raw, Number(programCounter), tryAsGas(0));

    const arr = this.machines.array;
    let low = 0;
    let high = arr.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (arr[mid][0] > BigInt(mid)) {
        high = mid;
      } else {
        low = mid + 1;
      }
    }

    const machineId = tryAsMachineId(low);
    this.machines.insert([machineId, innerPvm]);
    return Result.ok(machineId);
  }

  machineInvoke(
    machineIndex: MachineId,
    gas: BigGas,
    registers: HostCallRegisters,
  ): Promise<Result<MachineResult, NoMachineError>> {
    const entry = this.machines.findExact([machineIndex, NULL_INTERPRETER]);
    if (entry === undefined) {
      return Promise.resolve(Result.error(NoMachineError, () => `Machine not found (id: ${machineIndex})`));
    }

    const innerPvm: IPvmInterpreter = entry[1];
    innerPvm.registers.setAllEncoded(registers.getEncoded());
    innerPvm.gas.set(gas);
    innerPvm.runProgram();

    const status = innerPvm.getStatus();
    const exitParam = innerPvm.getExitParam() ?? 0;
    const remainingGas = tryAsBigGas(innerPvm.gas.get());
    const outRegisters = HostCallRegisters.fromRaw(new Uint8Array(innerPvm.registers.getAllEncoded()));

    let machineStatus: MachineStatus;
    if (status === Status.HOST) {
      machineStatus = { status, hostCallIndex: tryAsU64(exitParam) };
    } else if (status === Status.FAULT) {
      machineStatus = { status, address: tryAsU64(exitParam) };
    } else {
      machineStatus = { status };
    }

    return Promise.resolve(Result.ok({ result: machineStatus, gas: remainingGas, registers: outRegisters }));
  }

  exportSegment(segment: Segment): Result<SegmentIndex, SegmentExportError> {
    const currentIndex = this.exportOffset + this.exportedSegments.length;
    if (currentIndex >= MAX_NUMBER_OF_EXPORTS_WP) {
      return Result.error(
        SegmentExportError,
        () =>
          `Maximum number of exported segments exceeded (offset: ${this.exportOffset}, exported: ${this.exportedSegments.length})`,
      );
    }
    this.exportedSegments.push(segment);
    return Result.ok(tryAsSegmentIndex(currentIndex));
  }

  historicalLookup(serviceId: ServiceId | null, hash: Blake2bHash): Promise<BytesBlob | null> {
    const sid = serviceId ?? this.currentServiceId;
    const service = this.lookupState.getService(sid);
    if (service === null) {
      return Promise.resolve(null);
    }
    return Promise.resolve(service.getPreimage(hash.asOpaque()));
  }
}
