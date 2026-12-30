import { Bytes } from "@typeberry/bytes";
import type { ChainSpec } from "@typeberry/config";
import { BANDERSNATCH_KEY_BYTES } from "@typeberry/crypto";
import { tryAsU8, type U8 } from "@typeberry/numbers";
import type { ValidatorData } from "@typeberry/state";
import { Compatibility, GpVersion } from "@typeberry/utils";

/**
 * Bandersnatch keys of the ring.
 *
 * The ring size is given by the chain spec, so in case the validator set is smaller
 * the remaining keys are filled with null keys, which are replaced with the padding point.
 *
 * https://graypaper.fluffylabs.dev/#/b7044ad/0daa010daa01?v=0.8.1
 */
export function getRingKeys(validators: readonly ValidatorData[], chainSpec: ChainSpec) {
  const keys = validators.map((x) => x.bandersnatch);
  while (keys.length < chainSpec.validatorsCount) {
    keys.push(Bytes.zero(BANDERSNATCH_KEY_BYTES).asOpaque());
  }
  return keys;
}

/**
 * Number of tickets a single validator is allowed to submit.
 *
 * Constrained by `N = 2` (pre GP 0.8.0):
 * https://graypaper.fluffylabs.dev/#/ab2cdbd/446900446900?v=0.7.2
 *
 * Constrained by `ceil(2E / |gamma_k'|)` (post GP 0.7.2).
 * https://graypaper.fluffylabs.dev/#/b7044ad/0f70010f7f01?v=0.8.1
 */
export function getTicketsPerValidator(validators: readonly ValidatorData[], chainSpec: ChainSpec): U8 {
  if (Compatibility.isGreaterOrEqual(GpVersion.V0_8_0)) {
    return tryAsU8(Math.ceil((2 * chainSpec.epochLength) / validators.length));
  }

  return chainSpec.ticketsPerValidator;
}
