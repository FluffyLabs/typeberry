import assert from "node:assert";
import fs from "node:fs";
import { BytesBlob } from "@typeberry/bytes";
import { type Codec, Decoder, Encoder } from "@typeberry/codec";
import type { ChainSpec } from "@typeberry/config";
import type { RunOptions } from "../../common.js";

export function codecRunner<T>(codec: Codec<T>) {
  return async (test: T, { path: file, chainSpec }: RunOptions) => {
    runCodecTest(codec, test, file, chainSpec);
  };
}

export function runCodecTest<T>(codec: Codec<T>, test: T, file: string, spec: ChainSpec) {
  const encoded = new Uint8Array(fs.readFileSync(file.replace("json", "bin")));
  const myEncoded = Encoder.encodeObject(codec, test, spec);
  assert.deepStrictEqual(myEncoded.toString(), BytesBlob.blobFrom(encoded).toString());

  const decoded = Decoder.decodeObject(codec, BytesBlob.blobFrom(encoded), spec);
  assert.deepStrictEqual(decoded, test);
}
