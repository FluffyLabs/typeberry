import { type CodecRecord, codec } from "@typeberry/codec";
import { asKnownSize, type KnownSizeArray } from "@typeberry/collections";
import { Compatibility, GpVersion } from "@typeberry/config";
import {
  ED25519_KEY_BYTES,
  ED25519_SIGNATURE_BYTES,
  type Ed25519Key,
  type Ed25519Signature,
} from "@typeberry/crypto/browser.js";
import { HASH_SIZE } from "@typeberry/crypto/hash.js";
import { seeThrough, WithDebug } from "@typeberry/utils";
import { codecWithContext } from "./codec-utils.js";
import type { Epoch, ValidatorIndex } from "./common.js";
import type { WorkReportHash } from "./hash.js";

/**
 * Proof of signing a contradictory [`Judgement`] of a work report.
 */
export class Fault extends WithDebug {
  static Codec = codec.Class(Fault, {
    workReportHash: codec.bytes(HASH_SIZE).asOpaque<WorkReportHash>(),
    wasConsideredValid: codec.bool,
    key: codec.bytes(ED25519_KEY_BYTES).asOpaque<Ed25519Key>(),
    signature: codec.bytes(ED25519_SIGNATURE_BYTES).asOpaque<Ed25519Signature>(),
  });

  static create({ workReportHash, wasConsideredValid, key, signature }: CodecRecord<Fault>) {
    return new Fault(workReportHash, wasConsideredValid, key, signature);
  }

  private constructor(
    /** Hash of the work-report that had conflicting votes. */
    public readonly workReportHash: WorkReportHash,
    /** Did the validator consider this work-report valid in their [`Judgement`]? */
    public readonly wasConsideredValid: boolean,
    /** Validator key that provided the signature. */
    public readonly key: Ed25519Key,
    /** Original signature that was part of the [`Judgement`]. */
    public readonly signature: Ed25519Signature,
  ) {
    super();
  }
}

/**
 * Proof of guaranteeing a work-report found to be invalid.
 */
export class Culprit extends WithDebug {
  static Codec = codec.Class(Culprit, {
    workReportHash: codec.bytes(HASH_SIZE).asOpaque<WorkReportHash>(),
    key: codec.bytes(ED25519_KEY_BYTES).asOpaque<Ed25519Key>(),
    signature: codec.bytes(ED25519_SIGNATURE_BYTES).asOpaque<Ed25519Signature>(),
  });

  static create({ workReportHash, key, signature }: CodecRecord<Culprit>) {
    return new Culprit(workReportHash, key, signature);
  }

  private constructor(
    /** Hash of the invalid work-report. */
    public readonly workReportHash: WorkReportHash,
    /** Validator key that provided the signature. */
    public readonly key: Ed25519Key,
    /** Original signature that was part of the [`Judgement`]. */
    public readonly signature: Ed25519Signature,
  ) {
    super();
  }
}

/**
 * A vote for validity or invalidity of a [`WorkReport`] signed by a particular validator.
 */
export class Judgement extends WithDebug {
  static Codec = codec.Class(Judgement, {
    isWorkReportValid: codec.bool,
    index: codec.u16.asOpaque<ValidatorIndex>(),
    signature: codec.bytes(ED25519_SIGNATURE_BYTES).asOpaque<Ed25519Signature>(),
  });

  static create({ isWorkReportValid, index, signature }: CodecRecord<Judgement>) {
    return new Judgement(isWorkReportValid, index, signature);
  }

  private constructor(
    /** Whether the work report is considered valid or not. */
    public readonly isWorkReportValid: boolean,
    /** Index of the validator that signed this vote. */
    public readonly index: ValidatorIndex,
    /** The signature. */
    public readonly signature: Ed25519Signature,
  ) {
    super();
  }
}

/**
 * Votes by super majority of the validator set
 * (either using keys from current epoch or previous)
 * over validity or invalidity of a particular [`WorkReport`].
 *
 * https://graypaper.fluffylabs.dev/#/1c979cb/121c01122f01?v=0.7.1
 */
export class Verdict extends WithDebug {
  static Codec = codec.Class(Verdict, {
    workReportHash: codec.bytes(HASH_SIZE).asOpaque<WorkReportHash>(),
    votesEpoch: codec.u32.asOpaque<Epoch>(),
    votes: codecWithContext((context) => {
      // NOTE: since GP 0.8.0 votes are a bounded sequence, before it was fixed-length.
      const votes = Compatibility.isGreaterOrEqual(GpVersion.V0_8_0)
        ? codec.sequenceVarLen(Judgement.Codec, { minLength: 0, maxLength: context.validatorsSuperMajority })
        : codec.sequenceFixLen(Judgement.Codec, context.validatorsSuperMajority);
      return codec.readonlyArray(votes).convert<Verdict["votes"]>(seeThrough, asKnownSize);
    }),
  });

  static create({ workReportHash, votesEpoch, votes }: CodecRecord<Verdict>) {
    return new Verdict(workReportHash, votesEpoch, votes);
  }

  private constructor(
    /** Hash of the work report the verdict is for. */
    public readonly workReportHash: WorkReportHash,
    /**
     *  The epoch from which the validators signed the votes.
     *
     *  Must either be the previous epoch or one before that.
     */
    public readonly votesEpoch: Epoch,
    /**
     * Votes coming from super majority of validators.
     *
     * NOTE: must be ordered by validator index.
     * https://graypaper.fluffylabs.dev/#/1c979cb/12b10212b202?v=0.7.1
     */
    public readonly votes: KnownSizeArray<Judgement, "Validators super majority">,
  ) {
    super();
  }
}

/**
 * A collection of judgements (votes over the validity of a [`WorkReport`]) formes a "verdict".
 * Together with offences (`culprits` & `faults`) - judgements and guarantees which dissent with an established
 * "verdict", these form the "disputes" system.
 *
 * `E_D = (v, c, f)`
 *
 * https://graypaper.fluffylabs.dev/#/1c979cb/125d00125d00?v=0.7.1
 */
export class DisputesExtrinsic extends WithDebug {
  static Codec = codec.Class(DisputesExtrinsic, {
    verdicts: codec.sequenceVarLen(Verdict.Codec),
    culprits: codec.sequenceVarLen(Culprit.Codec),
    faults: codec.sequenceVarLen(Fault.Codec),
  });

  static create({ verdicts, culprits, faults }: CodecRecord<DisputesExtrinsic>) {
    return new DisputesExtrinsic(verdicts, culprits, faults);
  }

  private constructor(
    /**
     * `v`: a collection of verdicts over validity of some [`WorkReport`]s.
     *
     *  NOTE: must be ordered by report hash.
     *  https://graypaper.fluffylabs.dev/#/1c979cb/123f02123f02?v=0.7.1
     */
    public readonly verdicts: Verdict[],
    /**
     * `c`: proofs of validator misbehavior: gauranteeing an invalid [`WorkReport`].
     *
     * NOTE: must be ordered by the validator's Ed25519Key.
     * https://graypaper.fluffylabs.dev/#/1c979cb/124102124102?v=0.7.1
     */
    public readonly culprits: Culprit[],
    /**
     * `f`: proofs of validator misbehavior: signing a contradictory judgement of a [`WorkReport`] validity.
     *
     * NOTE: must be ordered by the validator's Ed25519Key.
     * https://graypaper.fluffylabs.dev/#/1c979cb/124102124102?v=0.7.1
     */
    public readonly faults: Fault[],
  ) {
    super();
  }
}
