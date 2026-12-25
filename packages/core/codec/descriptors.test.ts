import assert from "node:assert";
import { describe, it } from "node:test";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { tryAsU32, type U32 } from "@typeberry/utils";
import { Decoder } from "./decoder.js";
import type { CodecRecord } from "./descriptor.js";
import * as codec from "./descriptors.js";
import { Encoder } from "./encoder.js";

class TestHeader {
  static Codec = codec.Class(TestHeader, {
    parentHeaderHash: codec.bytes(32),
    priorStateRoot: codec.bytes(32),
    extrinsicHash: codec.bytes(32),
  });

  static create = ({ parentHeaderHash, priorStateRoot, extrinsicHash }: CodecRecord<TestHeader>) =>
    new TestHeader(parentHeaderHash, priorStateRoot, extrinsicHash);

  // this key is ignored, since it's not a string one.
  public readonly 0: number;

  public constructor(
    public readonly parentHeaderHash: Bytes<32>,
    public readonly priorStateRoot: Bytes<32>,
    public readonly extrinsicHash: Bytes<32>,
  ) {}
}

describe("Codec Descriptors / object", () => {
  it("should encode & decode", () => {
    const headerCodec = codec.object({
      parentHeaderHash: codec.bytes(32),
      priorStateRoot: codec.bytes(32),
      extrinsicHash: codec.bytes(32),
    });

    const elem = {
      parentHeaderHash: Bytes.fill(32, 1),
      priorStateRoot: Bytes.fill(32, 2),
      extrinsicHash: Bytes.fill(32, 3),
    };
    const encoded = Encoder.encodeObject(headerCodec, elem);
    assert.deepStrictEqual(
      `${encoded}`,
      "0x010101010101010101010101010101010101010101010101010101010101010102020202020202020202020202020202020202020202020202020202020202020303030303030303030303030303030303030303030303030303030303030303",
    );

    const decoded = Decoder.decodeObject(headerCodec, encoded);
    assert.deepStrictEqual(decoded, elem);
  });
});

describe("Codec Descriptors / class", () => {
  const testData = () => {
    const encoder = Encoder.create();
    const parentHeaderHash = Bytes.zero(32);
    encoder.bytes(parentHeaderHash);

    const priorStateRoot = Bytes.fill(32, 1);
    encoder.bytes(priorStateRoot);

    const extrinsicHash = Bytes.fill(32, 5);
    encoder.bytes(extrinsicHash);

    return {
      bytes: encoder.viewResult(),
      parentHeaderHash,
      priorStateRoot,
      extrinsicHash,
    };
  };

  it("should decode a class", () => {
    // given
    const data = testData();

    const header = Decoder.decodeObject(TestHeader.Codec, data.bytes);

    assert.deepStrictEqual(header.parentHeaderHash, data.parentHeaderHash);
    assert.deepStrictEqual(header.extrinsicHash, data.extrinsicHash);
    assert.deepStrictEqual(header.priorStateRoot, data.priorStateRoot);
  });

  it("should encode a class", () => {
    // given
    const data = testData();
    const header = new TestHeader(data.parentHeaderHash, data.priorStateRoot, data.extrinsicHash);

    const result = Encoder.encodeObject(TestHeader.Codec, header);

    assert.deepStrictEqual(result, data.bytes);
    assert.deepStrictEqual(TestHeader.Codec.sizeHint, { bytes: 3 * 32, isExact: true });
  });
});

describe("Codec Descriptors / nested views", () => {
  class TestExtrinsic {
    static Codec = codec.Class(TestExtrinsic, {
      kind: codec.string,
    });

    static create(o: CodecRecord<TestExtrinsic>) {
      return new TestExtrinsic(o.kind);
    }

    private constructor(public kind: string) {}
  }

  class TestBlock {
    static Codec = codec.Class(TestBlock, {
      someUnrelatedField: codec.u32,
      header: TestHeader.Codec,
      extrinsic: TestExtrinsic.Codec,
    });

    static create(o: CodecRecord<TestBlock>) {
      return new TestBlock(o.someUnrelatedField, o.header, o.extrinsic);
    }

    private constructor(
      public readonly someUnrelatedField: U32,
      public readonly header: TestHeader,
      public readonly extrinsic: TestExtrinsic,
    ) {}
  }

  const testData = () => {
    const encoder = Encoder.create();
    // field
    encoder.i32(0xdeadbeef);

    // Header
    const parentHeaderHash = Bytes.zero(32);
    encoder.bytes(parentHeaderHash);
    const priorStateRoot = Bytes.fill(32, 1);
    encoder.bytes(priorStateRoot);
    const extrinsicHash = Bytes.fill(32, 5);
    encoder.bytes(extrinsicHash);

    // Extrinsic
    codec.string.encode(encoder, "hello world!");

    return {
      bytes: encoder.viewResult(),
      parentHeaderHash,
      priorStateRoot,
      extrinsicHash,
    };
  };

  it("should decode nested structures", () => {
    // when
    const data = testData();
    const block = Decoder.decodeObject(TestBlock.Codec, data.bytes);

    // then
    assert.strictEqual(block.someUnrelatedField, 0xdeadbeef);

    const header = block.header;
    assert.strictEqual(`${header.parentHeaderHash}`, `${data.parentHeaderHash}`);
    assert.strictEqual(`${header.priorStateRoot}`, `${data.priorStateRoot}`);
    assert.strictEqual(`${header.extrinsicHash}`, `${data.extrinsicHash}`);

    assert.deepStrictEqual(block.extrinsic, TestExtrinsic.create({ kind: "hello world!" }));
  });

  it("should encode in the same way", () => {
    const blockBytes = testData().bytes;
    const block = Decoder.decodeObject(TestBlock.Codec, blockBytes);
    const encoded = Encoder.encodeObject(TestBlock.Codec, block);
    assert.strictEqual(`${encoded}`, `${blockBytes}`);
  });
});

describe("Codec Descriptors / generic class", () => {
  abstract class Generic<A, B> {
    constructor(
      public readonly a: A,
      public readonly b: B,
    ) {}
  }

  class Concrete extends Generic<U32, boolean> {
    static Codec = codec.Class(Concrete, {
      a: codec.varU32,
      b: codec.bool,
    });

    static create({ a, b }: CodecRecord<Concrete>) {
      return new Concrete(a, b);
    }

    toString() {
      return `${this.a} ${this.b}`;
    }
  }

  it("should encode/decode concrete instance of generic class", () => {
    const input = new Concrete(tryAsU32(15), true);
    const encoded = Encoder.encodeObject(Concrete.Codec, input);
    const decoded = Decoder.decodeObject(Concrete.Codec, encoded);

    assert.deepStrictEqual(decoded, input);
  });
});

describe("Codec Descriptors / dictionary", () => {
  it("should encode/decode a dictionary", () => {
    const input = new Map<U32, Bytes<32>>();
    input.set(tryAsU32(10), Bytes.fill(32, 10));
    input.set(tryAsU32(1), Bytes.fill(32, 1));
    input.set(tryAsU32(15), Bytes.fill(32, 15));

    const dictCodec = codec.dictionary(codec.u32, codec.bytes(32), {
      sortKeys: (a, b) => a - b,
    });

    const encoded = Encoder.encodeObject(dictCodec, input);
    const decoded = Decoder.decodeObject(dictCodec, encoded);

    assert.deepStrictEqual(decoded, input);
    assert.deepStrictEqual(
      `${encoded}`,
      "0x030100000001010101010101010101010101010101010101010101010101010101010101010a0000000a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0f0000000f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f",
    );
  });

  it("should encode/decode a known-length dictionary", () => {
    const input = new Map<U32, Bytes<32>>();
    input.set(tryAsU32(10), Bytes.fill(32, 10));
    input.set(tryAsU32(1), Bytes.fill(32, 1));
    input.set(tryAsU32(15), Bytes.fill(32, 15));

    const dictCodec = codec.dictionary(codec.u32, codec.bytes(32), {
      sortKeys: (a, b) => a - b,
      fixedLength: 3,
    });

    const encoded = Encoder.encodeObject(dictCodec, input);
    const decoded = Decoder.decodeObject(dictCodec, encoded);

    assert.deepStrictEqual(decoded, input);
    assert.deepStrictEqual(
      `${encoded}`,
      "0x0100000001010101010101010101010101010101010101010101010101010101010101010a0000000a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0f0000000f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f",
    );
  });

  it("should encode/decode 0-length dictionary", () => {
    const input = new Map<U32, Bytes<32>>();

    const dictCodec = codec.dictionary(codec.u32, codec.bytes(32), {
      sortKeys: (a, b) => a - b,
      fixedLength: 0,
    });

    const encoded = Encoder.encodeObject(dictCodec, input);
    const decoded = Decoder.decodeObject(dictCodec, encoded);

    assert.deepStrictEqual(decoded, input);
    assert.deepStrictEqual(`${encoded}`, "0x");
  });
});

describe("Codec Descriptors / pair", () => {
  it("should encode/decode a pair", () => {
    const input: [U32, BytesBlob] = [tryAsU32(1245), BytesBlob.blobFromString("hello world!")];
    const pairCodec = codec.pair(codec.u32, codec.blob);

    const encoded = Encoder.encodeObject(pairCodec, input);
    const decoded = Decoder.decodeObject(pairCodec, encoded);

    assert.deepStrictEqual(decoded, input);
    assert.deepStrictEqual(`${encoded}`, "0xdd0400000c68656c6c6f20776f726c6421");
  });
});

describe("Codec Descriptors / union", () => {
  enum DataKind {
    Length = 0,
    Data = 1,
  }

  type MemoryData = { kind: DataKind.Length; value: U32 } | { kind: DataKind.Data; value: BytesBlob };

  const MemoryDataCodec = codec.union<DataKind, MemoryData>("MemoryData", {
    [DataKind.Length]: codec.object({ value: codec.u32 }),
    [DataKind.Data]: codec.object({ value: codec.blob }),
  });

  it("should encode/decode union with first variant (Length)", () => {
    const input: MemoryData = { kind: DataKind.Length, value: tryAsU32(42) };

    const encoded = Encoder.encodeObject(MemoryDataCodec, input);
    const decoded = Decoder.decodeObject(MemoryDataCodec, encoded);

    assert.deepStrictEqual(decoded, input);
    // Variant index 0 (varU32) + value 42 (u32)
    assert.deepStrictEqual(`${encoded}`, "0x002a000000");
  });

  it("should encode/decode union with second variant (Data)", () => {
    const input: MemoryData = { kind: DataKind.Data, value: BytesBlob.blobFromString("test") };

    const encoded = Encoder.encodeObject(MemoryDataCodec, input);
    const decoded = Decoder.decodeObject(MemoryDataCodec, encoded);

    assert.deepStrictEqual(decoded, input);
    // Variant index 1 (varU32) + length 4 (varU32) + "test"
    assert.deepStrictEqual(`${encoded}`, "0x010474657374");
  });

  it("should handle multiple encode/decode cycles", () => {
    const inputs: MemoryData[] = [
      { kind: DataKind.Length, value: tryAsU32(100) },
      { kind: DataKind.Data, value: BytesBlob.blobFromString("hello") },
      { kind: DataKind.Length, value: tryAsU32(0) },
      { kind: DataKind.Data, value: BytesBlob.blobFromString("") },
    ];

    for (const input of inputs) {
      const encoded = Encoder.encodeObject(MemoryDataCodec, input);
      const decoded = Decoder.decodeObject(MemoryDataCodec, encoded);
      assert.deepStrictEqual(decoded, input);
    }
  });

  it("should throw on unknown variant index during decode", () => {
    const encoder = Encoder.create();
    encoder.varU32(tryAsU32(99)); // Invalid variant index

    const encoded = encoder.viewResult();
    assert.throws(() => {
      Decoder.decodeObject(MemoryDataCodec, encoded);
    }, /Unknown variant index: 99/);
  });
});
