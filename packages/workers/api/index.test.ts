import assert from "node:assert";
import { describe, it } from "node:test";
import { codec } from "@typeberry/codec";
import { tryAsU64, type U64 } from "@typeberry/numbers";
import { Channel } from "./channel.js";
import { DirectPort } from "./port.js";
import { createProtocol } from "./protocol.js";

const protocol = createProtocol("testproto", {
  toWorker: {
    finish: {
      request: codec.nothing,
      response: codec.nothing,
    },
  },
  fromWorker: {
    generatedBlock: {
      request: codec.u64,
      response: codec.bool,
    },
  },
});

describe("Workers Channels", () => {
  it("should create connected channels and send on finished", async () => {
    const [txPort, rxPort] = DirectPort.pair();
    const rx = Channel.rx(protocol, rxPort);

    let onFinishedReceived = 0;
    rx.setOnFinish(async () => {
      onFinishedReceived++;
    });

    const tx = Channel.tx(protocol, txPort);
    assert.strictEqual(onFinishedReceived, 0);

    // when
    await tx.sendFinish();

    // then
    assert.strictEqual(onFinishedReceived, 1);
  });

  it("should create connected channels and send parameter", async () => {
    const [txPort, rxPort] = DirectPort.pair();
    const tx = Channel.tx(protocol, txPort);

    const blocksReceived: U64[] = [];
    tx.setOnGeneratedBlock(async (block) => {
      blocksReceived.push(block);
      return true;
    });

    const rx = Channel.rx(protocol, rxPort);
    assert.deepStrictEqual(blocksReceived, []);

    // when
    const response = await rx.sendGeneratedBlock(tryAsU64(15));

    // then
    assert.deepStrictEqual(blocksReceived, [15n]);
    assert.strictEqual(response, true);
  });

  it("propagates request handler rejections back to the sender", async () => {
    const [txPort, rxPort] = DirectPort.pair();
    const tx = Channel.tx(protocol, txPort);
    const rx = Channel.rx(protocol, rxPort);

    tx.setOnGeneratedBlock(async () => {
      throw new Error("handler boom");
    });

    await assert.rejects(rx.sendGeneratedBlock(tryAsU64(1)), /handler boom/);
  });

  it("rejects sends made after the channel is destroyed", async () => {
    const [txPort, rxPort] = DirectPort.pair();
    const tx = Channel.tx(protocol, txPort);
    const rx = Channel.rx(protocol, rxPort);

    rx.destroy();

    await assert.rejects(tx.sendFinish(), /closing channel/);
    await assert.rejects(rx.sendGeneratedBlock(tryAsU64(1)), /closing channel/);
  });
});
