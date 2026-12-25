import assert from "node:assert";
import { describe, it } from "node:test";
import { MAX_LENGTH, safeAllocUint8Array } from "./safe-alloc-uint8array.js";

describe("safeAllocUint8Array", () => {
  it("should allocate a Uint8Array with the given length", () => {
    const arr = safeAllocUint8Array(1000);
    assert.equal(arr.length, 1000);
  });

  it("should throw RangeError when length exceeds maximum", () => {
    assert.throws(() => safeAllocUint8Array(MAX_LENGTH + 100), RangeError);
  });
});
