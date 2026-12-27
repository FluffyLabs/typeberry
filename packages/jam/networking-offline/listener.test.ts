import assert from "node:assert";
import { describe, it } from "node:test";
import { Listener } from "./listener.js";

describe("Listener", () => {
  it("supports persistent, one-shot, done, and removed listeners", () => {
    const event = new Listener<number>();
    const values: number[] = [];
    const persistent = (value: number) => values.push(value);
    let done = false;

    event.on(persistent);
    event.once((value) => values.push(value * 10));
    event.onceDone(() => {
      done = true;
    });

    event.emit(1);
    event.off(persistent);
    event.emit(2);
    event.on((value) => values.push(value * 100));
    event.markDone();
    event.emit(3);

    assert.deepStrictEqual(values, [1, 10]);
    assert.strictEqual(done, true);
  });

  it("applies subscription changes on the next emission", () => {
    const event = new Listener<number>();
    const values: string[] = [];
    const lateListener = (value: number) => values.push(`late:${value}`);
    const secondListener = (value: number) => values.push(`second:${value}`);

    event.on((value) => {
      values.push(`first:${value}`);
      event.off(secondListener);
      event.on(lateListener);
    });
    event.on(secondListener);

    event.emit(1);
    event.emit(2);

    assert.deepStrictEqual(values, ["first:1", "second:1", "first:2", "late:2"]);
  });

  it("defers callback handlers until after their response", async () => {
    const event = new Listener<number>();
    let received: number | null = null;
    event.on((value) => {
      received = value;
    });

    await event.callbackHandler()(1);
    assert.strictEqual(received, null);

    await new Promise((resolve) => globalThis.setTimeout(resolve, 0));
    assert.strictEqual(received, 1);
  });

  it("removes only one registration per off() call", () => {
    const event = new Listener<number>();
    const values: number[] = [];
    const fn = (value: number) => values.push(value);

    event.on(fn).on(fn).off(fn);
    event.emit(1);
    event.off(fn);
    event.emit(2);

    assert.deepStrictEqual(values, [1]);
  });

  it("clears subscriptions even when a onceDone listener throws", () => {
    const event = new Listener<number>();
    const values: number[] = [];
    event.on((value) => values.push(value));
    event.onceDone(() => {
      throw new Error("done failed");
    });

    assert.throws(() => event.markDone(), /done failed/);
    event.emit(1);
    assert.deepStrictEqual(values, []);
  });

  it("does not invoke a once listener twice during nested emissions", () => {
    const event = new Listener<number>();
    const onceValues: number[] = [];

    event.on((value) => {
      if (value === 1) {
        event.emit(2);
      }
    });
    event.once((value) => {
      onceValues.push(value);
    });

    event.emit(1);
    assert.deepStrictEqual(onceValues, [2]);
  });

  it("isolates per-listener errors when onError is provided", () => {
    const event = new Listener<number>();
    const values: number[] = [];
    const errors: unknown[] = [];
    const doneCalls: string[] = [];

    event.on(() => {
      throw new Error("first listener failed");
    });
    event.on((value) => values.push(value));
    event.onceDone(() => {
      doneCalls.push("first");
      throw new Error("first done failed");
    });
    event.onceDone(() => {
      doneCalls.push("second");
    });

    event.emit(42, (e) => errors.push(e));
    event.markDone((e) => errors.push(e));

    assert.deepStrictEqual(values, [42]);
    assert.deepStrictEqual(doneCalls, ["first", "second"]);
    assert.strictEqual(errors.length, 2);
  });
});
