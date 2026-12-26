import { type HashEngine, instantiateHash } from "@bloodberry/hash";
import { Bytes, type BytesBlob } from "@typeberry/bytes";
import { HASH_SIZE } from "./hash.js";

export class KeccakHasher {
  static async create(): Promise<KeccakHasher> {
    return new KeccakHasher(await instantiateHash());
  }

  private constructor(public readonly engine: HashEngine) {}
}

export function hashBlobs(hasher: KeccakHasher, blobs: BytesBlob[]) {
  const len = blobs.length;
  if (len === 1) {
    return Bytes.fromBlob(hasher.engine.keccak256(blobs[0].raw), HASH_SIZE);
  }
  const rawParts = new Array<Uint8Array>(len);
  for (let i = 0; i < len; i++) {
    rawParts[i] = blobs[i].raw;
  }
  return Bytes.fromBlob(hasher.engine.keccak256Blobs(rawParts), HASH_SIZE);
}
