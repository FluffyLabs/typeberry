import { tryAsU32, type U64 } from "@typeberry/numbers";
import { OK, Result } from "@typeberry/utils";
import type { IoTracker } from "./ecalli-io-tracker.js";
import type { IMemory, PageFault } from "./interface.js";

export class HostCallMemory {
  public ioTracker: IoTracker | null = null;

  static new(memory: IMemory) {
    return new HostCallMemory(memory);
  }

  private constructor(private readonly memory: IMemory) {}

  storeFrom(regAddress: U64, bytes: Uint8Array): Result<OK, PageFault> {
    if (bytes.length === 0) {
      return Result.ok(OK);
    }
    const address = tryAsU32(Number(regAddress & 0xffff_ffffn));
    const result = this.memory.store(address, bytes);
    if (result.isOk && this.ioTracker !== null) {
      this.ioTracker.memWrite(address, bytes);
    }
    return result;
  }

  loadInto(output: Uint8Array, regAddress: U64): Result<OK, PageFault> {
    if (output.length === 0) {
      return Result.ok(OK);
    }
    const address = tryAsU32(Number(regAddress & 0xffff_ffffn));
    const result = this.memory.read(address, output);
    if (result.isOk && this.ioTracker !== null) {
      this.ioTracker.memRead(address, output);
    }
    return result;
  }
}
