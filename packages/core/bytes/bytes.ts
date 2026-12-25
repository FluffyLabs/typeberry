import { asOpaqueType, check, type Opaque, safeAllocUint8Array, type TokenOf } from "@typeberry/utils";

/** Standard JS comparator returning negative, zero, or positive. */
export type Comparator<V> = (a: V, b: V) => number;

const BYTE_TO_HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/** Fast browser-safe lowercase hex encoder without `0x` prefix. */
export function bytesToHexRaw(buffer: Uint8Array): string {
  let s = "";
  for (let i = 0; i < buffer.length; i++) {
    s += BYTE_TO_HEX[buffer[i]];
  }
  return s;
}

/** Fast browser-safe lowercase hex encoder with `0x` prefix. */
export function bytesToHex(buffer: Uint8Array): string {
  return `0x${bytesToHexRaw(buffer)}`;
}

/** A variable-length blob of bytes wrapping `Uint8Array`. */
export class BytesBlob {
  readonly raw: Uint8Array;
  readonly length: number = 0;

  protected constructor(data: Uint8Array) {
    this.raw = data;
    this.length = data.byteLength;
  }

  toString() {
    return bytesToHex(this.raw);
  }

  toStringTruncated() {
    const bytes = `${this.raw.length} ${this.raw.length === 1 ? "byte" : "bytes"}`;
    if (this.raw.length > 32) {
      const start = bytesToHex(this.raw.subarray(0, 16));
      const end = bytesToHex(this.raw.subarray(this.raw.length - 16));
      return `${start}...${end.slice(2)} (${bytes})`;
    }
    return `${this.toString()} (${bytes})`;
  }

  toJSON() {
    return this.toString();
  }

  asText() {
    return new TextDecoder().decode(this.raw);
  }

  isEqualTo(other: BytesBlob): boolean {
    if (this.length !== other.length) {
      return false;
    }
    return u8ArraySameLengthEqual(this.raw, other.raw);
  }

  /** Lexicographical comparison returning -1, 0, or 1. */
  public compare(other: BytesBlob): -1 | 0 | 1 {
    const min = Math.min(this.length, other.length);
    const thisRaw = this.raw;
    const otherRaw = other.raw;

    for (let i = 0; i < min; i++) {
      if (thisRaw[i] < otherRaw[i]) {
        return -1;
      }
      if (thisRaw[i] > otherRaw[i]) {
        return 1;
      }
    }

    if (this.length < other.length) {
      return -1;
    }
    if (this.length > other.length) {
      return 1;
    }
    return 0;
  }

  static empty(): BytesBlob {
    return new BytesBlob(new Uint8Array());
  }

  static blobFromString(v: string): BytesBlob {
    return BytesBlob.blobFrom(new TextEncoder().encode(v));
  }

  static blobFrom(v: Uint8Array): BytesBlob {
    return new BytesBlob(v);
  }

  static blobFromParts(v: Uint8Array | Uint8Array[], ...rest: Uint8Array[]) {
    const vArr = v instanceof Uint8Array ? [v] : v;
    const totalLength = vArr.reduce((a, x) => a + x.length, 0) + rest.reduce((a, x) => a + x.length, 0);
    const buffer = safeAllocUint8Array(totalLength);
    let offset = 0;
    for (const r of vArr) {
      buffer.set(r, offset);
      offset += r.length;
    }
    for (const r of rest) {
      buffer.set(r, offset);
      offset += r.length;
    }
    return new BytesBlob(buffer);
  }

  static blobFromNumbers(v: number[]): BytesBlob {
    check`${v.find((x) => (x & 0xff) !== x) === undefined} BytesBlob.blobFromNumbers used with non-byte number array.`;
    return new BytesBlob(new Uint8Array(v));
  }

  static parseBlobNoPrefix(v: string): BytesBlob {
    const len = v.length;
    if (len % 2 === 1) {
      throw new Error(`Odd number of nibbles. Invalid hex string: ${v}.`);
    }
    const bytes = new Uint8Array(len / 2);
    for (let i = 0; i < len - 1; i += 2) {
      bytes[i / 2] = (numberFromCharCode(v.charCodeAt(i)) << 4) | numberFromCharCode(v.charCodeAt(i + 1));
    }
    return new BytesBlob(bytes);
  }

  static parseBlob(v: string): BytesBlob {
    if (!v.startsWith("0x")) {
      throw new Error(`Missing 0x prefix: ${v}.`);
    }
    return BytesBlob.parseBlobNoPrefix(v.slice(2));
  }

  *chunks(size: number): Generator<BytesBlob, undefined, void> {
    for (let i = 0; i < this.length; i += size) {
      yield BytesBlob.blobFrom(this.raw.subarray(i, i + size));
    }
  }
}

/** A fixed-length sequence of bytes. */
export class Bytes<T extends number> extends BytesBlob {
  readonly length: T;

  private constructor(raw: Uint8Array, len: T) {
    super(raw);
    check`${raw.byteLength === len} Given buffer has incorrect size ${raw.byteLength} vs expected ${len}`;
    this.length = len;
  }

  static fromBlob<X extends number>(v: Uint8Array, len: X): Bytes<X> {
    return new Bytes(v, len);
  }

  static zero<X extends number>(len: X): Bytes<X> {
    return new Bytes(safeAllocUint8Array(len), len);
  }

  static fill<X extends number>(len: X, input: number): Bytes<X> {
    check`${(input & 0xff) === input} Input has to be a byte.`;
    const bytes = Bytes.zero(len);
    bytes.raw.fill(input, 0, len);
    return bytes;
  }

  static parseBytesNoPrefix<X extends number>(v: string, len: X): Bytes<X> {
    if (v.length > 2 * len) {
      throw new Error(`Input string too long. Expected ${len}, got ${v.length / 2}`);
    }
    return new Bytes(BytesBlob.parseBlobNoPrefix(v).raw, len);
  }

  static parseBytes<X extends number>(v: string, len: X): Bytes<X> {
    if (v.length > 2 * len + 2) {
      throw new Error(`Input string too long. Expected ${len}, got ${v.length / 2 - 1}`);
    }
    return new Bytes(BytesBlob.parseBlob(v).raw, len);
  }

  isEqualTo(other: Bytes<T>): boolean {
    check`${this.length === other.length} Comparing incorrectly typed bytes!`;
    return u8ArraySameLengthEqual(this.raw, other.raw);
  }

  asOpaque<R>(): Opaque<Bytes<T>, TokenOf<R, Bytes<T>>> {
    return asOpaqueType<Bytes<T>, TokenOf<R, Bytes<T>>>(this);
  }

  toStringTruncated() {
    if (this.raw.length > 8) {
      const start = bytesToHex(this.raw.subarray(0, 2));
      const end = bytesToHex(this.raw.subarray(this.raw.length - 2));
      return `${start}...${end.slice(2)}`;
    }
    return this.toString();
  }
}

const CODE_OF_0 = 48;
const CODE_OF_9 = 57;
const CODE_OF_a = 97;
const CODE_OF_f = 102;
const CODE_OF_A = 65;
const CODE_OF_F = 70;

function numberFromCharCode(x: number) {
  if (x >= CODE_OF_0 && x <= CODE_OF_9) {
    return x - CODE_OF_0;
  }
  if (x >= CODE_OF_a && x <= CODE_OF_f) {
    return x - CODE_OF_a + 10;
  }
  if (x >= CODE_OF_A && x <= CODE_OF_F) {
    return x - CODE_OF_A + 10;
  }
  throw new Error(`Invalid characters in hex byte string: ${String.fromCharCode(x)}`);
}

function u8ArraySameLengthEqual(self: Uint8Array, other: Uint8Array) {
  for (let i = 0; i < self.length; i += 1) {
    if (self[i] !== other[i]) {
      return false;
    }
  }
  return true;
}

export const bytesBlobComparator: Comparator<BytesBlob> = (a, b) => a.compare(b);
