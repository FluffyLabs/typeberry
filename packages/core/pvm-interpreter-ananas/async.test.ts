import assert from "node:assert";
import { describe, it } from "node:test";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { Status, tryAsGas } from "@typeberry/pvm-interface";
import { AnanasInterpreter } from "./index.js";

// Exact 41-byte JAM PVM iterative Fibonacci program (r0=0xffff0000 halt, r7=n -> r7=fib(n))
const FIB_PROGRAM = new Uint8Array([
  0, 0, 33, 51, 8, 1, 51, 9, 1, 40, 3, 0, 149, 119, 255, 81, 7, 12, 100, 138, 200, 152, 8, 100, 169, 40, 243, 100, 135,
  51, 8, 51, 9, 1, 50, 0, 73, 147, 82, 213, 0,
]);

function encodeRegs(r0: bigint, r7: bigint): Uint8Array {
  const buf = new Uint8Array(104);
  const dv = new DataView(buf.buffer);
  dv.setBigUint64(0, r0, true);
  dv.setBigUint64(7 * 8, r7, true);
  return buf;
}

describe("AnanasInterpreter.runProgramAsync", () => {
  it("matches runProgram() bit-for-bit without blocking the event loop", async () => {
    const pvmSync = await AnanasInterpreter.new();
    const pvmAsync = await AnanasInterpreter.new();
    try {
      pvmSync.resetGeneric(FIB_PROGRAM, 0, tryAsGas(1_000_000_000n));
      pvmSync.registers.setAllEncoded(encodeRegs(0xffff_0000n, 10_000_000n));
      pvmSync.runProgram();

      pvmAsync.resetGeneric(FIB_PROGRAM, 0, tryAsGas(5_000_000_000n));
      pvmAsync.registers.setAllEncoded(encodeRegs(0xffff_0000n, 150_000_000n));

      const hist = monitorEventLoopDelay({ resolution: 1 });
      hist.enable();
      let ticks = 0;
      const timer = setInterval(() => {
        ticks += 1;
      }, 5);

      await pvmAsync.runProgramAsync();

      clearInterval(timer);
      hist.disable();
      const maxLagMs = hist.max / 1e6;

      assert.strictEqual(pvmAsync.getStatus(), Status.HALT);
      assert.ok(ticks >= 3, `Expected event-loop timer ticks while PVM ran async (got ${ticks})`);
      assert.ok(maxLagMs < 20, `Event-loop max lag too high: ${maxLagMs.toFixed(2)} ms`);

      // Verify exact parity on fib(10M)
      pvmAsync.resetGeneric(FIB_PROGRAM, 0, tryAsGas(1_000_000_000n));
      pvmAsync.registers.setAllEncoded(encodeRegs(0xffff_0000n, 10_000_000n));
      await pvmAsync.runProgramAsync();

      assert.strictEqual(pvmAsync.getStatus(), pvmSync.getStatus());
      assert.strictEqual(pvmAsync.getPC(), pvmSync.getPC());
      assert.strictEqual(pvmAsync.gas.get(), pvmSync.gas.get());
      assert.deepStrictEqual(pvmAsync.registers.getAllU64(), pvmSync.registers.getAllU64());
    } finally {
      pvmSync.dispose();
      pvmAsync.dispose();
    }
  });

  it("supports cooperative AbortSignal cancellation and clean reuse", async () => {
    const pvm = await AnanasInterpreter.new();
    try {
      pvm.resetGeneric(FIB_PROGRAM, 0, tryAsGas(10_000_000_000n));
      pvm.registers.setAllEncoded(encodeRegs(0xffff_0000n, 1_000_000_000n));

      const ctrl = new AbortController();
      const p = pvm.runProgramAsync({ signal: ctrl.signal });
      setTimeout(() => ctrl.abort(new Error("refine timeout")), 15);
      await assert.rejects(() => p, /refine timeout/);

      // Cleanly reusable afterwards
      pvm.resetGeneric(FIB_PROGRAM, 0, tryAsGas(1_000_000n));
      pvm.registers.setAllEncoded(encodeRegs(0xffff_0000n, 20n));
      await pvm.runProgramAsync();
      assert.strictEqual(pvm.getStatus(), Status.HALT);
      assert.strictEqual(pvm.registers.getAllU64()[7], 10946n);
    } finally {
      pvm.dispose();
    }
  });
});
