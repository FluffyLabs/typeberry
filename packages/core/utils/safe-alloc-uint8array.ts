// about 2GB, the maximum ArrayBuffer length on Chrome.
export const MAX_LENGTH = 2145386496;

export function safeAllocUint8Array(length: number): Uint8Array {
  if (length > MAX_LENGTH) {
    throw new RangeError(`Cannot allocate ${length} bytes: exceeds maximum of ${MAX_LENGTH}.`);
  }
  return new Uint8Array(length);
}
