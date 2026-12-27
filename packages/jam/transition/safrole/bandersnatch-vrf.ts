import type { EntropyHash } from "@typeberry/block";
import { SignedTicket, tryAsTicketAttempt } from "@typeberry/block/tickets.js";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import type { BandersnatchKey, BandersnatchSecretSeed } from "@typeberry/crypto";
import { bandersnatchWasm, HASH_SIZE, type OpaqueHash, SEED_SIZE } from "@typeberry/crypto";
import {
  BANDERSNATCH_PROOF_BYTES,
  BANDERSNATCH_RING_ROOT_BYTES,
  BANDERSNATCH_VRF_SIGNATURE_BYTES,
  type BandersnatchRingRoot,
  type BandersnatchVrfSignature,
} from "@typeberry/crypto/bandersnatch.js";
import { type Opaque, Result } from "@typeberry/utils";
import { JAM_TICKET_SEAL } from "./constants.js";

const RESULT_INDEX = 0 as const;

enum ResultValues {
  Ok = 0,
  Error = 1,
}

let ringCommitmentIndex = 0;
const ringCommitmentCache: CacheEntry[] = [
  { keys: BytesBlob.empty(), value: Promise.resolve(Result.error(null, () => "")) },
  { keys: BytesBlob.empty(), value: Promise.resolve(Result.error(null, () => "")) },
  { keys: BytesBlob.empty(), value: Promise.resolve(Result.error(null, () => "")) },
];

type CacheEntry = {
  keys: BytesBlob;
  value: Promise<Result<BandersnatchRingRoot, null>>;
};

const FUNCTIONS = {
  verifyHeaderSeals,
  verifyTickets,
  getRingCommitment,
  generateSeal,
  getVrfOutputHash,
  generateTickets,
};

export default FUNCTIONS;

const VRF_SEAL_VERIFICATION_FAILED = () => "Bandersnatch VRF seal verification failed";

async function verifyHeaderSeals(
  authorKey: BandersnatchKey,
  signature: BandersnatchVrfSignature,
  payload: BytesBlob,
  encodedUnsealedHeader: BytesBlob,
  entropySignature: BandersnatchVrfSignature,
  entropyPayloadPrefix: BytesBlob,
): Promise<Result<[EntropyHash, EntropyHash], null>> {
  const sealResult = bandersnatchWasm.verifyHeaderSeals(
    authorKey.raw,
    signature.raw,
    payload.raw,
    encodedUnsealedHeader.raw,
    entropySignature.raw,
    entropyPayloadPrefix.raw,
  );

  if (sealResult[RESULT_INDEX] === ResultValues.Error) {
    return Result.error(null, VRF_SEAL_VERIFICATION_FAILED);
  }

  return Result.ok([
    Bytes.fromBlob(sealResult.subarray(1, 33), HASH_SIZE).asOpaque(),
    Bytes.fromBlob(sealResult.subarray(33), HASH_SIZE).asOpaque(),
  ]);
}

function getRingCommitment(validators: BandersnatchKey[]): Promise<Result<BandersnatchRingRoot, null>> {
  const keys = BytesBlob.blobFromParts(validators.map((x) => x.raw));
  const cacheEntry = ringCommitmentCache.find((v) => v.keys.isEqualTo(keys));
  if (cacheEntry !== undefined) {
    return cacheEntry.value;
  }

  const value = getRingCommitmentNoCache(keys);
  ringCommitmentCache[ringCommitmentIndex] = { keys, value };
  ringCommitmentIndex = (ringCommitmentIndex + 1) % ringCommitmentCache.length;
  return value;
}

const RING_COMMITMENT_FAILED = () => "Bandersnatch ring commitment calculation failed";
async function getRingCommitmentNoCache(keys: BytesBlob): Promise<Result<BandersnatchRingRoot, null>> {
  const commitmentResult = bandersnatchWasm.ringCommitment(keys.raw);

  if (commitmentResult[RESULT_INDEX] === ResultValues.Error) {
    return Result.error(null, RING_COMMITMENT_FAILED);
  }

  return Result.ok(Bytes.fromBlob(commitmentResult.subarray(1), BANDERSNATCH_RING_ROOT_BYTES).asOpaque());
}

async function verifyTickets(
  numberOfValidators: number,
  epochRoot: BandersnatchRingRoot,
  tickets: readonly SignedTicket[],
  entropy: EntropyHash,
  options?: { maxThreads?: number; signal?: AbortSignal },
): Promise<{ isValid: boolean; tickets: EntropyHash[] }> {
  const contextLength = entropy.length + JAM_TICKET_SEAL.length + 1;

  const ticketsData = BytesBlob.blobFromParts(
    tickets.map(
      (ticket) =>
        BytesBlob.blobFromParts([ticket.signature.raw, JAM_TICKET_SEAL, entropy.raw, Uint8Array.of(ticket.attempt)])
          .raw,
    ),
  ).raw;

  const verificationResult = await bandersnatchWasm.batchVerifyTicketsAsync(
    numberOfValidators,
    epochRoot.raw,
    ticketsData,
    contextLength,
    options,
  );
  const isValid = verificationResult[RESULT_INDEX] === ResultValues.Ok;
  const chunks = BytesBlob.blobFrom(verificationResult.subarray(1)).chunks(HASH_SIZE);
  const results: EntropyHash[] = [];
  for (const entropyHash of chunks) {
    results.push(Bytes.fromBlob(entropyHash.raw, HASH_SIZE).asOpaque());
  }
  return { isValid, tickets: results };
}

const SEAL_FAILED_ERROR = () => "Seal generation failed";
async function generateSeal(
  authorKey: BandersnatchSecretSeed,
  input: BytesBlob,
  auxData: BytesBlob,
): Promise<Result<BandersnatchVrfSignature, null>> {
  const result = bandersnatchWasm.generateSeal(authorKey.raw, input.raw, auxData.raw);

  if (result[RESULT_INDEX] === ResultValues.Error) {
    return Result.error(null, SEAL_FAILED_ERROR);
  }

  return Result.ok(Bytes.fromBlob(result.subarray(1), BANDERSNATCH_VRF_SIGNATURE_BYTES).asOpaque());
}

export type VrfOutputHash = Opaque<OpaqueHash, "VRF Output Hash">;

const VRF_OUTPUT_FAILED = () => "VRF output hash generation failed";
async function getVrfOutputHash(
  authorKey: BandersnatchSecretSeed,
  input: BytesBlob,
): Promise<Result<VrfOutputHash, null>> {
  const result = bandersnatchWasm.vrfOutputHash(authorKey.raw, input.raw);

  if (result[RESULT_INDEX] === ResultValues.Error) {
    return Result.error(null, VRF_OUTPUT_FAILED);
  }

  return Result.ok(Bytes.fromBlob(result.subarray(1), HASH_SIZE).asOpaque());
}

const GENERATE_RESULT_ENTRY_LENGTH = 1 + BANDERSNATCH_PROOF_BYTES;

async function generateTickets(
  ringKeys: BandersnatchKey[],
  proverKeyIndices: readonly number[],
  secrets: readonly BandersnatchSecretSeed[],
  entropy: EntropyHash,
  ticketsPerValidator: number,
  options?: { maxThreads?: number; signal?: AbortSignal },
): Promise<Result<SignedTicket[][], null>> {
  if (proverKeyIndices.length !== secrets.length) {
    return Result.error(null, () => "proverKeyIndices and secrets must have the same length");
  }
  if (proverKeyIndices.length === 0) {
    return Result.ok([]);
  }

  const { inputsData, vrfInputDataLen } = buildTicketVrfInputs(entropy, ticketsPerValidator);
  const ringKeysData = BytesBlob.blobFromParts(ringKeys.map((k) => k.raw)).raw;
  const secretSeedsData = BytesBlob.blobFromParts(secrets.map((s) => s.raw)).raw;

  const result = await bandersnatchWasm.batchGenerateRingVrfForValidatorsAsync(
    ringKeysData,
    Uint32Array.from(proverKeyIndices),
    secretSeedsData,
    SEED_SIZE,
    inputsData,
    vrfInputDataLen,
    options,
  );

  return parseTicketsBatchOutput(result, proverKeyIndices.length, ticketsPerValidator);
}

function buildTicketVrfInputs(
  entropy: EntropyHash,
  ticketsPerValidator: number,
): { inputsData: Uint8Array; vrfInputDataLen: number } {
  const vrfInputParts: Uint8Array[] = [];
  for (let attempt = 0; attempt < ticketsPerValidator; attempt++) {
    vrfInputParts.push(BytesBlob.blobFromParts([JAM_TICKET_SEAL, entropy.raw, Uint8Array.of(attempt)]).raw);
  }
  return {
    inputsData: BytesBlob.blobFromParts(vrfInputParts).raw,
    vrfInputDataLen: JAM_TICKET_SEAL.length + entropy.length + 1,
  };
}

function parseTicketsBatchOutput(
  result: Uint8Array,
  numValidators: number,
  ticketsPerValidator: number,
): Result<SignedTicket[][], null> {
  const perValidator: SignedTicket[][] = [];
  let offset = 0;
  for (let v = 0; v < numValidators; v++) {
    const tickets: SignedTicket[] = [];
    for (let attempt = 0; attempt < ticketsPerValidator; attempt++) {
      if (result[offset] === ResultValues.Error) {
        return Result.error(null, () => `Ring VRF proof generation failed for validator ${v}, attempt ${attempt}`);
      }
      const signature = Bytes.fromBlob(
        result.subarray(offset + 1, offset + GENERATE_RESULT_ENTRY_LENGTH),
        BANDERSNATCH_PROOF_BYTES,
      ).asOpaque();
      tickets.push(SignedTicket.create({ attempt: tryAsTicketAttempt(attempt), signature }));
      offset += GENERATE_RESULT_ENTRY_LENGTH;
    }
    perValidator.push(tickets);
  }

  return Result.ok(perValidator);
}
