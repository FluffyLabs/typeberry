import type { Bytes } from "@typeberry/bytes";
import type { Blake2b } from "@typeberry/crypto";
import { check, leBytesAsU32, safeAllocUint8Array, tryAsU32, u32AsLeBytes } from "@typeberry/utils";

const ENTROPY_BYTES = 32;
type ENTROPY_BYTES = typeof ENTROPY_BYTES;

/**
 * Deterministic variant of the Fisher–Yates shuffle function
 *
 * https://graypaper.fluffylabs.dev/#/579bd12/3b9a013b9a01
 */
export function fisherYatesShuffle<T>(blake2b: Blake2b, arr: T[], entropy: Bytes<ENTROPY_BYTES>): T[] {
  check`${entropy.length === ENTROPY_BYTES} Expected entropy of length ${ENTROPY_BYTES}, got ${entropy.length}`;
  const n = arr.length;
  const randomNumbers = hashToNumberSequence(blake2b, entropy, arr.length);
  const result: T[] = new Array<T>(n);

  let itemsLeft = n;
  for (let i = 0; i < n; i++) {
    const j = randomNumbers[i] % itemsLeft;
    result[i] = arr[j];
    itemsLeft--;
    arr[j] = arr[itemsLeft];
    arr.length = itemsLeft;
  }

  return result;
}

function hashToNumberSequence(blake2b: Blake2b, entropy: Bytes<ENTROPY_BYTES>, length: number) {
  const result: number[] = new Array(length);
  const randomBytes = safeAllocUint8Array(ENTROPY_BYTES + 4);
  randomBytes.set(entropy.raw);

  let currentHash = blake2b.hashBytes(randomBytes);
  for (let i = 0; i < length; i++) {
    if (i % 8 === 0) {
      randomBytes.set(u32AsLeBytes(tryAsU32(Math.floor(i / 8))), ENTROPY_BYTES);
      currentHash = blake2b.hashBytes(randomBytes);
    }
    const numberStartIndex = (4 * i) % 32;
    result[i] = leBytesAsU32(currentHash.raw.subarray(numberStartIndex, numberStartIndex + 4));
  }

  return result;
}
