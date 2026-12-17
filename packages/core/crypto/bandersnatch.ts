import { Bytes } from "@typeberry/bytes";
import { bandersnatch } from "@typeberry/native";
import { check, OK, Result } from "@typeberry/utils";
import {
  BANDERSNATCH_KEY_BYTES,
  BANDERSNATCH_PROOF_BYTES,
  BANDERSNATCH_RING_ROOT_BYTES,
  BANDERSNATCH_VRF_SIGNATURE_BYTES,
  type BandersnatchKey,
  type BandersnatchProof,
  type BandersnatchRingRoot,
  type BandersnatchVrfSignature,
  BLS_KEY_BYTES,
  type BlsKey,
} from "./browser.js";

export {
  BANDERSNATCH_KEY_BYTES,
  BANDERSNATCH_PROOF_BYTES,
  BANDERSNATCH_RING_ROOT_BYTES,
  BANDERSNATCH_VRF_SIGNATURE_BYTES,
  BLS_KEY_BYTES,
  type BandersnatchKey,
  type BandersnatchProof,
  type BandersnatchRingRoot,
  type BandersnatchVrfSignature,
  type BlsKey,
};

/** Derive a Bandersnatch public key from a seed. */
export function publicKey(seed: Uint8Array): BandersnatchKey {
  const key = bandersnatch.derivePublicKey(seed);

  check`${key[0] === 0} Invalid Bandersnatch public key derived from seed`;

  return Bytes.fromBlob(key.subarray(1), BANDERSNATCH_KEY_BYTES).asOpaque();
}

export function checkNativeBindings(): Result<OK, string> {
  if (bandersnatch.isNativeBinding()) {
    return Result.ok(OK);
  }
  const error = "native binding error";
  return Result.error(bandersnatch.getNativeBindingError() ?? error, () => error);
}
