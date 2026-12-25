import { Decoder } from "@typeberry/codec";
import { check, WithDebug } from "@typeberry/utils";
import { NO_OF_REGISTERS, PAGE_SIZE } from "./interface.js";

export const SEGMENT_SIZE = 2 ** 16; // Z_Z from GP
export const DATA_LENGTH = 2 ** 24; // Z_I from GP
export const STACK_SEGMENT = 0xfe_fe_00_00; // 2^32 - 2Z_Z - Z_I from GP
export const ARGS_SEGMENT = 0xfe_ff_00_00; // 2^32 - Z_Z - Z_I from GP
export const LAST_PAGE = 0xff_ff_00_00;

function alignToSegmentSize(size: number) {
  return SEGMENT_SIZE * Math.ceil(size / SEGMENT_SIZE);
}

function alignToPageSize(size: number) {
  return PAGE_SIZE * Math.ceil(size / PAGE_SIZE);
}

export class MemorySegment extends WithDebug {
  static new(start: number, end: number, data: Uint8Array | null) {
    return new MemorySegment(start, end, data);
  }

  private constructor(
    public readonly start: number,
    public readonly end: number,
    public readonly data: Uint8Array | null,
  ) {
    super();
  }
}

export class SpiMemory extends WithDebug {
  static new(readable: MemorySegment[], writeable: MemorySegment[], sbrkIndex: number, heapEnd: number) {
    return new SpiMemory(readable, writeable, sbrkIndex, heapEnd);
  }

  private constructor(
    public readonly readable: MemorySegment[],
    public readonly writeable: MemorySegment[],
    public readonly sbrkIndex: number,
    public readonly heapEnd: number,
  ) {
    super();
  }
}

export class SpiProgram extends WithDebug {
  static new(code: Uint8Array, memory: SpiMemory, registers: BigUint64Array) {
    return new SpiProgram(code, memory, registers);
  }

  private constructor(
    public readonly code: Uint8Array,
    public readonly memory: SpiMemory,
    public readonly registers: BigUint64Array,
  ) {
    super();
  }
}

/**
 * Decode Standard Program Initialization (SPI) blob.
 * program = E_3(|o|) ++ E_3(|w|) ++ E_2(z) ++ E_3(s) ++ o ++ w ++ E_4(|c|) ++ c
 * https://graypaper.fluffylabs.dev/#/579bd12/2b92022b9202
 */
export function decodeStandardProgram(program: Uint8Array, args: Uint8Array) {
  const decoder = Decoder.fromBlob(program);
  const oLength = decoder.u24();
  const wLength = decoder.u24();
  check`${args.length <= DATA_LENGTH} Incorrect arguments length`;
  check`${oLength <= DATA_LENGTH} Incorrect readonly segment length`;
  check`${wLength <= DATA_LENGTH} Incorrect heap segment length`;
  const noOfHeapZerosPages = decoder.u16();
  const stackSize = decoder.u24();
  const readOnlyMemory = decoder.bytes(oLength).raw;
  const initialHeap = decoder.bytes(wLength).raw;
  const codeLength = decoder.u32();
  const code = decoder.bytes(codeLength).raw;
  decoder.finish();

  const readonlyDataStart = SEGMENT_SIZE;
  const readonlyDataEnd = SEGMENT_SIZE + alignToPageSize(oLength);
  const heapDataStart = 2 * SEGMENT_SIZE + alignToSegmentSize(oLength);
  const heapDataEnd = heapDataStart + alignToPageSize(wLength);
  const heapZerosEnd = heapDataEnd + noOfHeapZerosPages * PAGE_SIZE;
  const stackStart = STACK_SEGMENT - alignToPageSize(stackSize);
  const stackEnd = STACK_SEGMENT;
  const argsStart = ARGS_SEGMENT;
  const argsEnd = argsStart + alignToPageSize(args.length);
  const argsZerosEnd = argsEnd + alignToPageSize(args.length);

  const nonEmpty = (s: MemorySegment | false): s is MemorySegment => s !== false;
  const readableMemory = [
    oLength > 0 && MemorySegment.new(readonlyDataStart, readonlyDataEnd, readOnlyMemory),
    args.length > 0 && MemorySegment.new(argsStart, argsEnd, args),
    argsEnd < argsZerosEnd && MemorySegment.new(argsEnd, argsZerosEnd, null),
  ].filter(nonEmpty);
  const writeableMemory = [
    wLength > 0 && MemorySegment.new(heapDataStart, heapDataEnd, initialHeap),
    heapDataEnd < heapZerosEnd && MemorySegment.new(heapDataEnd, heapZerosEnd, null),
    stackStart < stackEnd && MemorySegment.new(stackStart, stackEnd, null),
  ].filter(nonEmpty);

  const regs = new BigUint64Array(NO_OF_REGISTERS);
  regs[0] = BigInt(LAST_PAGE);
  regs[1] = BigInt(STACK_SEGMENT);
  regs[7] = BigInt(ARGS_SEGMENT);
  regs[8] = BigInt(args.length);

  return SpiProgram.new(code, SpiMemory.new(readableMemory, writeableMemory, heapZerosEnd, stackStart), regs);
}
