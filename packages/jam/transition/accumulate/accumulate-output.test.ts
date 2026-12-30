import { describe, it } from "node:test";
import { tryAsServiceId } from "@typeberry/block";
import { Bytes } from "@typeberry/bytes";
import { SortedArray } from "@typeberry/collections";
import { HASH_SIZE, keccak } from "@typeberry/crypto";
import { AccumulationOutput, accumulationOutputComparator } from "@typeberry/state";
import { deepEqual } from "@typeberry/utils/test.js";
import { AccumulateOutput } from "./accumulate-output.js";

describe("AccumulateOutput", () => {
  function prepareAccumulationOutput(length: number): SortedArray<AccumulationOutput> {
    const output: AccumulationOutput[] = [];

    for (let i = 0; i < length; i++) {
      output.push(
        AccumulationOutput.create({
          serviceId: tryAsServiceId(i),
          output: Bytes.fill(HASH_SIZE, i).asOpaque(),
        }),
      );
    }

    return SortedArray.fromArray(accumulationOutputComparator, output);
  }

  it("should return empty hash when input is empty", async () => {
    const accumulateOutput = new AccumulateOutput(await keccak.KeccakHasher.create());
    const accumulationOutputLog = prepareAccumulationOutput(0);
    const expectedAccumulateRoot = Bytes.fill(HASH_SIZE, 0);

    const accumulateRoot = await accumulateOutput.transition({ accumulationOutputLog });

    deepEqual(accumulateRoot, expectedAccumulateRoot);
  });

  it("should return correct root hash when input is not empty", async () => {
    const accumulateOutput = new AccumulateOutput(await keccak.KeccakHasher.create());
    const accumulationOutputLog = prepareAccumulationOutput(10);
    const expectedAccumulateRoot = Bytes.parseBytes(
      "0x90328360e199f220b0efac00ec6f3a8511fe511ea0657374df04cc566664d29e",
      HASH_SIZE,
    );

    const accumulateRoot = await accumulateOutput.transition({ accumulationOutputLog });

    deepEqual(accumulateRoot, expectedAccumulateRoot);
  });
});
