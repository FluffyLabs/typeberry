import assert from "node:assert";
import { describe, it } from "node:test";
import { codec } from "@typeberry/codec";
import { tryAsU32, type U32 } from "@typeberry/numbers";
import { DirectPort, type Envelope } from "./port.js";

describe("DirectPort", () => {
  it("should communicate over direct port", () => {
    const [txPort, rxPort] = DirectPort.pair();
    let receivedMessage: Envelope<U32> | null = null;
    rxPort.on("hello", codec.u32, (msg) => {
      receivedMessage = msg;
    });
    assert.deepStrictEqual(receivedMessage, null);

    txPort.postMessage("nothello", codec.nothing, {
      responseId: "10",
      data: undefined,
    });
    assert.deepStrictEqual(receivedMessage, null);

    txPort.postMessage("hello", codec.u32, {
      responseId: "10",
      data: tryAsU32(10),
    });

    assert.deepStrictEqual(receivedMessage, {
      responseId: "10",
      data: tryAsU32(10),
    });
  });

  it("should deliver messages sent before the listener is attached", () => {
    const [txPort, rxPort] = DirectPort.pair();

    txPort.postMessage("hello", codec.u32, {
      responseId: "10",
      data: tryAsU32(10),
    });

    let receivedMessage: Envelope<U32> | null = null;
    rxPort.on("hello", codec.u32, (msg) => {
      receivedMessage = msg;
    });

    assert.deepStrictEqual(receivedMessage, {
      responseId: "10",
      data: tryAsU32(10),
    });
  });

  it("should not let the sender consume its own pending message", () => {
    const [txPort, rxPort] = DirectPort.pair();

    txPort.postMessage("hello", codec.u32, {
      responseId: "10",
      data: tryAsU32(10),
    });

    let senderMessage: Envelope<U32> | null = null;
    txPort.on("hello", codec.u32, (msg) => {
      senderMessage = msg;
    });

    assert.deepStrictEqual(senderMessage, null);

    let receiverMessage: Envelope<U32> | null = null;
    rxPort.on("hello", codec.u32, (msg) => {
      receiverMessage = msg;
    });

    assert.deepStrictEqual(receiverMessage, {
      responseId: "10",
      data: tryAsU32(10),
    });
  });

  it("notifies all close callbacks and clears pending messages even if a callback throws", () => {
    const [txPort, rxPort] = DirectPort.pair();

    txPort.postMessage("queued", codec.u32, {
      responseId: "1",
      data: tryAsU32(99),
    });

    const receivedCloseErrors: string[] = [];
    rxPort.onClose(() => {
      throw new Error("first close callback failed");
    });
    rxPort.onClose((e) => {
      receivedCloseErrors.push(e.message);
    });

    txPort.close();

    assert.deepStrictEqual(receivedCloseErrors, ["closing channel"]);

    let receivedAfterClose = false;
    rxPort.on("queued", codec.u32, () => {
      receivedAfterClose = true;
    });
    assert.strictEqual(receivedAfterClose, false);
  });
});
