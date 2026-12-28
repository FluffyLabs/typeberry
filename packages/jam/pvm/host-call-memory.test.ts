import { beforeEach, describe, it } from "node:test";
import { OK, Result, tryAsU32, tryAsU64, type U32 } from "@typeberry/utils";
import { deepEqual } from "@typeberry/utils/test.js";
import { HostCallMemory } from "./host-call-memory.js";
import { getPageStartAddress, type IMemory, MAX_MEMORY_INDEX, MEMORY_SIZE, type PageFault } from "./interface.js";

class FakeMemory implements IMemory {
  store(address: U32, bytes: Uint8Array): Result<OK, PageFault> {
    const pageStart = getPageStartAddress(tryAsU32((address + bytes.length) % 2 ** 32));
    return Result.error(
      { address: tryAsU32(pageStart) },
      () => `Page fault: attempted to access reserved page ${pageStart}`,
    );
  }

  read(address: U32, result: Uint8Array): Result<OK, PageFault> {
    const pageStart = getPageStartAddress(tryAsU32((address + result.length) % 2 ** 32));
    return Result.error(
      { address: tryAsU32(pageStart) },
      () => `Page fault: attempted to access reserved page ${pageStart}`,
    );
  }

  readSlice(address: U32, length: U32): Result<Uint8Array, PageFault> {
    const pageStart = getPageStartAddress(tryAsU32((address + length) % 2 ** 32));
    return Result.error(
      { address: tryAsU32(pageStart) },
      () => `Page fault: attempted to access reserved page ${pageStart}`,
    );
  }
}

describe("HostCallMemory", () => {
  let memory: FakeMemory;
  let hostCallMemory: HostCallMemory;

  beforeEach(() => {
    memory = new FakeMemory();
    hostCallMemory = HostCallMemory.new(memory);
  });

  describe("storeFrom", () => {
    it("should always allow 0-length bytes", () => {
      const bytes = new Uint8Array([]);
      const address = tryAsU64(2 ** 40);

      const result = hostCallMemory.storeFrom(address, bytes);

      deepEqual(result, Result.ok(OK));
    });

    it("should pass through the result of the underlying memory's storeFrom method", () => {
      const bytes = new Uint8Array([1, 2, 3, 4]);
      const address = tryAsU64(0);

      const result = hostCallMemory.storeFrom(address, bytes);

      deepEqual(
        result,
        Result.error({ address: tryAsU32(0) }, () => "Page fault: attempted to access reserved page 0"),
      );
    });

    it("should return OutOfBounds error when address + length exceeds MEMORY_SIZE", () => {
      const address = tryAsU64(MEMORY_SIZE - 2);
      const bytes = new Uint8Array([1, 2, 3]);

      const result = hostCallMemory.storeFrom(address, bytes);

      deepEqual(
        result,
        Result.error({ address: tryAsU32(0) }, () => "Page fault: attempted to access reserved page 0"),
      );
    });

    it("should wrap address when exceeds MAX_MEMORY_INDEX and throw", () => {
      const address = tryAsU64(MAX_MEMORY_INDEX + 1);
      const bytes = new Uint8Array([1, 2, 3]);

      const res = hostCallMemory.storeFrom(address, bytes);

      deepEqual(
        res,
        Result.error({ address: tryAsU32(0) }, () => "Page fault: attempted to access reserved page 0"),
      );
    });
  });

  describe("loadInto", () => {
    it("should always allow 0-length bytes", () => {
      const bytes = new Uint8Array([]);
      const address = tryAsU64(2 ** 40);

      const result = hostCallMemory.loadInto(bytes, address);

      deepEqual(result, Result.ok(OK));
    });

    it("should pass through the result of the underlying memory's loadInto method", () => {
      const bytes = new Uint8Array([1, 2, 3, 4]);
      const address = tryAsU64(0);

      const result = hostCallMemory.loadInto(bytes, address);

      deepEqual(
        result,
        Result.error({ address: tryAsU32(0) }, () => "Page fault: attempted to access reserved page 0"),
      );
    });

    it("should return OutOfBounds error when address + length exceeds MEMORY_SIZE", () => {
      const address = tryAsU64(MEMORY_SIZE - 2);
      const result = new Uint8Array(3);

      const res = hostCallMemory.loadInto(result, address);

      deepEqual(
        res,
        Result.error({ address: tryAsU32(0) }, () => "Page fault: attempted to access reserved page 0"),
      );
    });

    it("should wrap address when exceeds MAX_MEMORY_INDEX and throw", () => {
      const address = tryAsU64(MAX_MEMORY_INDEX + 1);
      const result = new Uint8Array([1, 2, 3]);

      const res = hostCallMemory.loadInto(result, address);

      deepEqual(
        res,
        Result.error({ address: tryAsU32(0) }, () => "Page fault: attempted to access reserved page 0"),
      );
    });
  });

  describe("readBytes", () => {
    it("should allow 0-length reads without touching memory", () => {
      const res = hostCallMemory.readBytes(tryAsU64(2 ** 40), tryAsU64(0));
      deepEqual(res, Result.ok(new Uint8Array(0)));
    });

    it("should fault cleanly on >2GB lengths without allocating", () => {
      const res = hostCallMemory.readBytes(tryAsU64(0), tryAsU64(3_140_286_318));
      deepEqual(res.isError, true);
    });

    it("should fault cleanly on lengths exceeding 32-bit address space", () => {
      const res = hostCallMemory.readBytes(tryAsU64(0), tryAsU64(2n ** 40n));
      deepEqual(res.isError, true);
    });
  });
});
