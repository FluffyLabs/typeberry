import assert from "node:assert";
import { describe, it } from "node:test";
import { Bytes } from "@typeberry/bytes";
import { fullChainSpec, tinyChainSpec } from "@typeberry/config";
import { BANDERSNATCH_KEY_BYTES, BLS_KEY_BYTES, ED25519_KEY_BYTES } from "@typeberry/crypto";
import { VALIDATOR_META_BYTES, ValidatorData } from "@typeberry/state";
import { Compatibility, GpVersion } from "@typeberry/utils";
import { getRingKeys, getTicketsPerValidator } from "./ring.js";

function createValidators(count: number) {
  return Array.from({ length: count }, (_, i) =>
    ValidatorData.create({
      bandersnatch: Bytes.fill(BANDERSNATCH_KEY_BYTES, (i % 255) + 1).asOpaque(),
      ed25519: Bytes.zero(ED25519_KEY_BYTES).asOpaque(),
      bls: Bytes.zero(BLS_KEY_BYTES).asOpaque(),
      metadata: Bytes.zero(VALIDATOR_META_BYTES).asOpaque(),
    }),
  );
}

describe("ring", () => {
  describe("getRingKeys", () => {
    it("should return validator keys when validator set is full", () => {
      const validators = createValidators(tinyChainSpec.validatorsCount);

      assert.deepStrictEqual(
        getRingKeys(validators, tinyChainSpec),
        validators.map((x) => x.bandersnatch),
      );
    });

    it("should fill the ring with null keys when validator set is smaller", () => {
      const validators = createValidators(3);

      const keys = getRingKeys(validators, tinyChainSpec);

      const nullKey = Bytes.zero(BANDERSNATCH_KEY_BYTES).asOpaque();
      assert.deepStrictEqual(keys, [...validators.map((x) => x.bandersnatch), nullKey, nullKey, nullKey]);
    });
  });

  describe("getTicketsPerValidator", () => {
    const itPost080 = Compatibility.isGreaterOrEqual(GpVersion.V0_8_0) ? it : it.skip;
    const itPre080 = Compatibility.isGreaterOrEqual(GpVersion.V0_8_0) ? it.skip : it;

    itPre080("should return value from chain spec", () => {
      assert.strictEqual(getTicketsPerValidator(createValidators(6), fullChainSpec), fullChainSpec.ticketsPerValidator);
    });

    itPost080("should depend on the size of validator set", () => {
      assert.strictEqual(getTicketsPerValidator(createValidators(1023), fullChainSpec), 2);
      assert.strictEqual(getTicketsPerValidator(createValidators(6), fullChainSpec), 200);
    });
  });
});
