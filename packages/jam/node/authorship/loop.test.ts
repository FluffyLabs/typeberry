import assert from "node:assert";
import { describe, it } from "node:test";
import { tryAsTimeSlot } from "@typeberry/block";
import { tinyChainSpec } from "@typeberry/config";
import { TimeSlotHandler } from "./loop.js";

describe("TimeSlotHandler", () => {
  it("retries when sleep wakes up early before the next slot boundary", async () => {
    let now = 100_000n;
    const handler = TimeSlotHandler.new(false, tinyChainSpec, tryAsTimeSlot(0), () => now);
    const slotDurationMs = BigInt(tinyChainSpec.slotDuration) * 1_000n;

    // Initial virtual slot is 1 (stateStartTime=0 + slotDurationMs).
    assert.strictEqual(handler.getCurrentTimeSlot(tryAsTimeSlot(0)), 1);

    // Advance 5ms into slot 1, then simulate libuv waking up 1ms before slot 2.
    now += 5n;
    const sleeps: number[] = [];
    let callCount = 0;
    const controller = new AbortController();

    await handler.waitForNextSlot(true, 1, Promise.resolve(), controller.signal, async (ms) => {
      sleeps.push(ms);
      callCount += 1;
      if (callCount === 1) {
        // Wake 1ms early: virtual time is still in slot 1.
        now += BigInt(ms) - 1n;
      } else {
        now += BigInt(ms);
      }
    });

    assert.deepStrictEqual(sleeps, [Number(slotDurationMs - 5n), 1]);
    assert.strictEqual(handler.getCurrentTimeSlot(tryAsTimeSlot(1)), 2);
  });
});
