import { describe, it } from "node:test";
import { Bytes } from "@typeberry/bytes";
import { Decoder, Encoder } from "@typeberry/codec";
import { tinyChainSpec } from "@typeberry/config";
import { deepEqual } from "@typeberry/utils/test.js";
import { accumulationQueueCodec } from "./accumulation-queue.js";

describe("Accumulation queue", () => {
  it("should round-trip empty accumulation queue", () => {
    const spec = tinyChainSpec;
    const encoded = Bytes.zero(spec.epochLength);
    const decoded = Decoder.decodeObject(accumulationQueueCodec, encoded, spec);
    const reencoded = Encoder.encodeObject(accumulationQueueCodec, decoded, spec);
    deepEqual(reencoded, encoded);
  });
});
