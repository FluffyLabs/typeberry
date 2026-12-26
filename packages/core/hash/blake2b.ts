import { type HashEngine, instantiateHash } from "@bloodberry/hash";
import { Bytes, BytesBlob } from "@typeberry/bytes";

import { type Blake2bHash, HASH_SIZE } from "./hash.js";

const zero = Bytes.zero(HASH_SIZE);

export class Blake2b {
  static async createHasher() {
    return new Blake2b(await instantiateHash());
  }

  private constructor(private readonly engine: HashEngine) {}

  /**
   * Hash given collection of blobs.
   *
   * If empty array is given a zero-hash is returned.
   */
  hashBlobs<H extends Blake2bHash>(r: (BytesBlob | Uint8Array)[]): H {
    const len = r.length;
    if (len === 0) {
      return zero.asOpaque();
    }
    if (len === 1) {
      const first = r[0];
      return Bytes.fromBlob(
        this.engine.blake2b256(first instanceof BytesBlob ? first.raw : first),
        HASH_SIZE,
      ).asOpaque();
    }
    const rawParts = new Array<Uint8Array>(len);
    for (let i = 0; i < len; i++) {
      const v = r[i];
      rawParts[i] = v instanceof BytesBlob ? v.raw : v;
    }
    return Bytes.fromBlob(this.engine.blake2b256Blobs(rawParts), HASH_SIZE).asOpaque();
  }

  /** Hash given blob of bytes. */
  hashBytes(blob: BytesBlob | Uint8Array): Blake2bHash {
    const bytes = blob instanceof BytesBlob ? blob.raw : blob;
    return Bytes.fromBlob(this.engine.blake2b256(bytes), HASH_SIZE).asOpaque();
  }

  /** Convert given string into bytes and hash it. */
  hashString(str: string) {
    return this.hashBytes(BytesBlob.blobFromString(str));
  }

  /** Direct JAM GP 0.7.2 interleaved service-nested 32-byte key derivation (zero intermediate allocations). */
  jamServiceNestedKey(serviceId: number, prefix: number, data: Uint8Array): Uint8Array {
    return this.engine.jamServiceNestedKey(serviceId, prefix, data);
  }
}
