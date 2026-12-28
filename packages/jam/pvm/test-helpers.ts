import type { BytesBlob } from "@typeberry/bytes";
import { OK, Result, tryAsU32, type U32 } from "@typeberry/utils";
import { HostCallMemory } from "./host-call-memory.js";
import {
  type Gas,
  getPageStartAddress,
  type IGasCounter,
  type IMemory,
  PAGE_SIZE,
  type PageFault,
  tryAsGas,
} from "./interface.js";

/** Simple in-memory IMemory helper for unit tests (replaces pvm-interpreter MemoryBuilder). */
export class TestMemory implements IMemory {
  private readonly pages = new Map<number, { data: Uint8Array; writeable: boolean }>();

  setReadablePages(start: number, end: number, initial?: Uint8Array): this {
    return this.setPages(start, end, false, initial);
  }

  setWriteablePages(start: number, end: number, initial?: Uint8Array): this {
    return this.setPages(start, end, true, initial);
  }

  private setPages(start: number, end: number, writeable: boolean, initial?: Uint8Array): this {
    const first: number = getPageStartAddress(tryAsU32(start));
    for (let addr = first; addr < end; addr += PAGE_SIZE) {
      this.pages.set(addr, { data: new Uint8Array(PAGE_SIZE), writeable });
    }
    if (initial !== undefined) {
      for (let i = 0; i < initial.length; i++) {
        const a = start + i;
        const page = this.pages.get(getPageStartAddress(tryAsU32(a)));
        if (page !== undefined) {
          page.data[a % PAGE_SIZE] = initial[i];
        }
      }
    }
    return this;
  }

  store(address: U32, bytes: Uint8Array): Result<OK, PageFault> {
    for (let i = 0; i < bytes.length; i++) {
      const addr = tryAsU32((address + i) >>> 0);
      const pageAddr = getPageStartAddress(addr);
      const page = this.pages.get(pageAddr);
      if (page === undefined || !page.writeable) {
        return Result.error({ address: pageAddr }, () => "Memory is unwritable!");
      }
    }
    for (let i = 0; i < bytes.length; i++) {
      const addr = (address + i) >>> 0;
      const page = this.pages.get(getPageStartAddress(tryAsU32(addr)));
      if (page !== undefined) {
        page.data[addr % PAGE_SIZE] = bytes[i];
      }
    }
    return Result.ok(OK);
  }

  read(address: U32, result: Uint8Array): Result<OK, PageFault> {
    for (let i = 0; i < result.length; i++) {
      const addr = tryAsU32((address + i) >>> 0);
      const pageAddr = getPageStartAddress(addr);
      const page = this.pages.get(pageAddr);
      if (page === undefined) {
        return Result.error({ address: pageAddr }, () => "Memory is inaccessible!");
      }
      result[i] = page.data[addr % PAGE_SIZE];
    }
    return Result.ok(OK);
  }

  readSlice(address: U32, length: U32): Result<Uint8Array, PageFault> {
    if (length === 0) {
      return Result.ok(new Uint8Array(0));
    }
    const pagesToCheck = Math.ceil(length / PAGE_SIZE);
    for (let p = 0; p < pagesToCheck; p++) {
      const pageAddr = getPageStartAddress(tryAsU32((address + p * PAGE_SIZE) >>> 0));
      if (!this.pages.has(pageAddr)) {
        return Result.error({ address: pageAddr }, () => "Memory is inaccessible!");
      }
    }
    const endPageAddr = getPageStartAddress(tryAsU32((address + length - 1) >>> 0));
    if (!this.pages.has(endPageAddr)) {
      return Result.error({ address: endPageAddr }, () => "Memory is inaccessible!");
    }
    const out = new Uint8Array(length);
    const res = this.read(address, out);
    return res.isError ? res : Result.ok(out);
  }

  toHostCallMemory(): HostCallMemory {
    return HostCallMemory.new(this);
  }

  loadBytes(address: number, length: number): Uint8Array {
    const out = new Uint8Array(length);
    const res = this.read(tryAsU32(address), out);
    if (res.isError) {
      throw new Error(`TestMemory read failed at ${address}`);
    }
    return out;
  }
}

export class TestGasCounter implements IGasCounter {
  initialGas: Gas;
  private current: Gas;

  constructor(initial: Gas | number | bigint) {
    this.initialGas = tryAsGas(initial);
    this.current = this.initialGas;
  }

  get(): Gas {
    return this.current;
  }

  set(g: Gas): void {
    this.current = g;
  }

  sub(g: Gas): boolean {
    if (this.current >= g) {
      this.current = tryAsGas(this.current - g);
      return false;
    }
    this.current = tryAsGas(0n);
    return true;
  }

  used(): Gas {
    return tryAsGas(this.initialGas - this.current);
  }
}

export function testMemoryFromBlob(start: number, data: BytesBlob, writeable = false): TestMemory {
  const end = start + Math.max(PAGE_SIZE, Math.ceil(data.length / PAGE_SIZE) * PAGE_SIZE);
  const mem = new TestMemory();
  return writeable ? mem.setWriteablePages(start, end, data.raw) : mem.setReadablePages(start, end, data.raw);
}
