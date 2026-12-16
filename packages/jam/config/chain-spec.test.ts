import assert from "node:assert";
import { describe, it } from "node:test";
import { tryAsU16 } from "@typeberry/numbers";
import { ChainSpec, fullChainSpec, tinyChainSpec } from "./chain-spec.js";

describe("ChainSpec", () => {
  it("should compute validators super majority", () => {
    assert.strictEqual(tinyChainSpec.validatorsSuperMajority, 5);
    assert.strictEqual(fullChainSpec.validatorsSuperMajority, 683);
  });

  it("should compute validators super majority when validators count is not divisible by 3", () => {
    const spec = ChainSpec.new({ ...tinyChainSpec, validatorsCount: tryAsU16(8) });

    assert.strictEqual(spec.validatorsSuperMajority, 6);
    assert.strictEqual(spec.thirdOfValidators, 2);
  });
});
