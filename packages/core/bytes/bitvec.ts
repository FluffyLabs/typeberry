import { check, safeAllocUint8Array } from "@typeberry/utils";
import type { Bytes } from "./bytes.js";

/** A sequence of bits with a packed in-memory representation. */
export class BitVec {
  static fromBlob(data: Uint8Array, bitLength: number) {
    return new BitVec(data, bitLength);
  }

  static fromBytes<N extends number>(data: Bytes<N>, bitLength: number) {
    return new BitVec(data.raw, bitLength);
  }

  static empty(bitLength: number) {
    return new BitVec(safeAllocUint8Array(Math.ceil(bitLength / 8)), bitLength);
  }

  public readonly byteLength: number;

  private constructor(
    private readonly data: Uint8Array,
    public readonly bitLength: number,
  ) {
    check`
      ${data.length * 8 >= bitLength}
      Not enough bytes in the data array. Need ${data.length * 8} has ${bitLength}.
    `;
    this.byteLength = Math.ceil(bitLength / 8);
  }

  get raw(): Uint8Array {
    return this.data.subarray(0, this.byteLength);
  }

  setBit(idx: number, val: boolean) {
    check`${idx >= 0 && idx < this.bitLength} Index out of bounds. Need ${idx} has ${this.bitLength}.`;
    const byteIndex = idx >>> 3;
    const mask = 1 << (idx & 7);
    if (val) {
      this.data[byteIndex] |= mask;
    } else {
      this.data[byteIndex] &= ~mask;
    }
  }

  isSet(idx: number): boolean {
    check`${idx >= 0 && idx < this.bitLength} Index out of bounds. Need ${idx} has ${this.bitLength}.`;
    return (this.data[idx >>> 3] & (1 << (idx & 7))) !== 0;
  }

  *indicesOfSetBits() {
    for (let b = 0; b < this.bitLength; b++) {
      const byteIndex = b >> 3;
      const bitIndex = b - (byteIndex << 3);
      if (((this.data[byteIndex] >> bitIndex) & 1) === 1) {
        yield b;
      }
    }
  }
}
