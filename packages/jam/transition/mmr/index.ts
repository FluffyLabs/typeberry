import { Bytes, BytesBlob } from "@typeberry/bytes";
import { HASH_SIZE, type OpaqueHash } from "@typeberry/crypto";
import type { MmrPeaks } from "@typeberry/state";

export type { MmrPeaks };

const SUPER_PEAK_STRING = BytesBlob.blobFromString("peak");

/** Hasher interface for MMR. */
export interface MmrHasher<H extends OpaqueHash> {
  hashConcat(a: H, b: H): H;
  hashConcatPrepend(id: BytesBlob, a: H, b: H): H;
}

/**
 * Merkle Mountain Range backed directly by its peaks array.
 *
 * https://graypaper.fluffylabs.dev/#/5f542d7/3aa0023aa002?v=0.6.2
 */
export class MerkleMountainRange<H extends OpaqueHash> {
  static empty<H extends OpaqueHash>(hasher: MmrHasher<H>) {
    return new MerkleMountainRange(hasher, []);
  }

  static fromPeaks<H extends OpaqueHash>(hasher: MmrHasher<H>, mmr: MmrPeaks<H>) {
    return new MerkleMountainRange(hasher, mmr.peaks.slice());
  }

  private constructor(
    private readonly hasher: MmrHasher<H>,
    private readonly peaks: (H | null)[],
  ) {}

  append(hash: H) {
    let carry: H = hash;
    for (let i = 0; i < this.peaks.length; i++) {
      const existing = this.peaks[i];
      if (existing === null) {
        this.peaks[i] = carry;
        return;
      }
      carry = this.hasher.hashConcat(existing, carry);
      this.peaks[i] = null;
    }
    this.peaks.push(carry);
  }

  getSuperPeakHash(): H {
    let acc: H | null = null;
    for (const peak of this.peaks) {
      if (peak === null) {
        continue;
      }
      acc = acc === null ? peak : this.hasher.hashConcatPrepend(SUPER_PEAK_STRING, acc, peak);
    }
    return acc ?? Bytes.zero(HASH_SIZE).asOpaque();
  }

  getPeaks(): MmrPeaks<H> {
    return { peaks: this.peaks.slice() };
  }
}
