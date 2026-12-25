import { Level, Logger } from "@typeberry/logger";
import { check } from "@typeberry/utils";
import type { HostCallHandler, HostCallIndex } from "./host-call-handler.js";
import type { HostCallRegisters } from "./host-call-registers.js";
import type { Gas } from "./interface.js";

const logger = Logger.new(import.meta.filename, "host-calls-pvm");

export class HostCalls {
  private readonly hostCalls = new Map<HostCallIndex, HostCallHandler>();

  static new({ missing, handlers = [] }: { missing: HostCallHandler; handlers?: HostCallHandler[] }) {
    const hostCalls = new HostCalls(missing);
    for (const handler of handlers) {
      check`${hostCalls.hostCalls.get(handler.index) === undefined} Overwriting host call handler at index ${handler.index}`;
      hostCalls.hostCalls.set(handler.index, handler);
    }
    return hostCalls;
  }

  private constructor(private readonly missing: HostCallHandler) {}

  get(hostCallIndex: HostCallIndex): HostCallHandler {
    return this.hostCalls.get(hostCallIndex) ?? this.missing;
  }

  traceHostCall(
    context: string,
    hostCallIndex: HostCallIndex,
    hostCallHandler: HostCallHandler,
    registers: HostCallRegisters,
    gas: Gas,
  ) {
    if (logger.getLevel() > Level.INSANE) {
      return;
    }

    const { currentServiceId } = hostCallHandler;
    const requested = hostCallIndex !== hostCallHandler.index ? ` (${hostCallIndex})` : "";
    const name = `${hostCallHandler.name}:${hostCallHandler.index}`;
    const registerValues = hostCallHandler.tracedRegisters
      .map((idx) => [idx.toString().padStart(2, "0"), registers.get(idx)] as const)
      .filter((v) => v[1] !== 0n)
      .map(([idx, value]) => `r${idx}=${value} (0x${value.toString(16)})`)
      .join(", ");
    logger.insane`[${currentServiceId}] ${context} ${name}${requested}.  Gas: ${gas}. Regs: ${registerValues}.`;
  }
}
