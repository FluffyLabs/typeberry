import assert from "node:assert";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setTimeout } from "node:timers/promises";
import { MessageChannel } from "node:worker_threads";
import { codec } from "@typeberry/codec";
import { tinyChainSpec } from "@typeberry/config";
import { tryAsU32, type U32 } from "@typeberry/numbers";
import type { Envelope } from "@typeberry/workers-api";
import { ThreadPort } from "./port.js";

const spec = tinyChainSpec;

describe("ThreadPort", () => {
  let channel: MessageChannel;
  beforeEach(() => {
    channel = new MessageChannel();
  });

  afterEach(() => {
    channel.port1.close();
    channel.port2.close();
  });

  it("should successfuly send messages", async () => {
    const tx = ThreadPort.new(spec, channel.port1);
    const rx = ThreadPort.new(spec, channel.port2);

    let received: Envelope<U32> | null = null;
    // attach listener
    rx.on("hello", codec.varU32, (msg) => {
      received = msg;
    });
    assert.strictEqual(received, null);

    // send some message
    tx.postMessage("hello", codec.varU32, {
      responseId: "10",
      data: tryAsU32(42),
    });

    await setTimeout(1_000);

    assert.deepStrictEqual(received, {
      responseId: "10",
      data: tryAsU32(42),
    });
  });

  it("should deliver messages sent before the listener is attached", async () => {
    const tx = ThreadPort.new(spec, channel.port1);
    const rx = ThreadPort.new(spec, channel.port2);

    tx.postMessage("hello", codec.varU32, {
      responseId: "10",
      data: tryAsU32(42),
    });

    await setTimeout(10);

    let received: Envelope<U32> | null = null;
    rx.on("hello", codec.varU32, (msg) => {
      received = msg;
    });

    assert.deepStrictEqual(received, {
      responseId: "10",
      data: tryAsU32(42),
    });
  });

  it("notifies both ends via onClose when a ThreadPort closes", async () => {
    const tx = ThreadPort.new(spec, channel.port1);
    const rx = ThreadPort.new(spec, channel.port2);

    const localErrors: Error[] = [];
    tx.onClose(() => {
      throw new Error("first close callback failed");
    });
    tx.onClose((e) => {
      localErrors.push(e);
    });

    const remoteClosed = new Promise<Error>((resolve) => {
      rx.onClose(resolve);
    });

    tx.close();

    assert.strictEqual(localErrors.length, 1);
    assert.match(localErrors[0].message, /closing channel/);
    const remoteError = await remoteClosed;
    assert.match(remoteError.message, /closing channel/);
  });

  it("clears buffered messages on the remote end when the peer closes", async () => {
    const tx = ThreadPort.new(spec, channel.port1);
    const rx = ThreadPort.new(spec, channel.port2);

    tx.postMessage("queued", codec.varU32, {
      responseId: "1",
      data: tryAsU32(42),
    });

    await setTimeout(10);

    const remoteClosed = new Promise<Error>((resolve) => {
      rx.onClose(resolve);
    });
    tx.close();
    await remoteClosed;

    let receivedAfterClose = false;
    rx.on("queued", codec.varU32, () => {
      receivedAfterClose = true;
    });
    assert.strictEqual(receivedAfterClose, false);
  });
});
