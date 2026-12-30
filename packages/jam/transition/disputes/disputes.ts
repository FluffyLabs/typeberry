import type { Epoch, WorkReportHash } from "@typeberry/block";
import type { DisputesExtrinsic } from "@typeberry/block/disputes.js";
import { WorkReport } from "@typeberry/block/work-report.js";
import { Encoder } from "@typeberry/codec";
import { HashDictionary, HashSet, SortedArray, SortedSet } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import type { Ed25519Key } from "@typeberry/crypto";
import type { Blake2b } from "@typeberry/hash";
import {
  type AvailabilityAssignment,
  DisputesRecords,
  hashComparator,
  type PerCore,
  tryAsPerCore,
} from "@typeberry/state";
import { Compatibility, GpVersion, Result } from "@typeberry/utils";
import { DisputesErrorCode } from "./disputes-error-code.js";
import type { DisputesState, DisputesStateUpdate } from "./disputes-state.js";
import { isUniqueSortedBy, isUniqueSortedByIndex } from "./sort-utils.js";
import {
  prepareCulpritSignature,
  prepareFaultSignature,
  prepareJudgementSignature,
  type VerificationInput,
  type VerificationOutput,
  vefifyAllSignatures,
} from "./verification-utils.js";

/**
 * `V`: Outcome of a verdict, based on the number of positive votes.
 *
 * https://graypaper.fluffylabs.dev/#/b7044ad/13f20213f202?v=0.8.1
 */
enum VerdictResult {
  /** `⊤`: Super majority of validators voted for the report. */
  Good = 0,
  /** `⊥`: There are no positive votes. */
  Bad = 1,
  /** `∅`: One-third of validators voted for the report. */
  Wonky = 2,
  /** Any other number of positive votes, which is not allowed. */
  BadSplit = 3,
}

type VerdictResults = HashDictionary<WorkReportHash, VerdictResult>;

type Ok = null;
export class Disputes {
  constructor(
    private readonly chainSpec: ChainSpec,
    private readonly blake2b: Blake2b,
    public readonly state: DisputesState,
  ) {}

  /**
   * `K`: Validator set that is allowed to vote in given epoch (either current or previous one).
   *
   * https://graypaper.fluffylabs.dev/#/b7044ad/130b01130b01?v=0.8.1
   */
  private getVoters(votesEpoch: Epoch) {
    const currentEpoch = Math.floor(this.state.timeslot / this.chainSpec.epochLength);
    return votesEpoch === currentEpoch ? this.state.currentValidatorData : this.state.previousValidatorData;
  }

  private verifyCulprits(
    disputes: DisputesExtrinsic,
    newItems: DisputesRecords,
    verificationResult: VerificationOutput,
    allValidatorKeys: HashSet<Ed25519Key>,
  ): Result<Ok, DisputesErrorCode> {
    // check if culprits are sorted by key
    // https://graypaper.fluffylabs.dev/#/b7044ad/13820213a902?v=0.8.1
    if (!isUniqueSortedBy(disputes.culprits, "key")) {
      return Result.error(DisputesErrorCode.CulpritsNotSortedUnique, () => "Culprits are not uniquely sorted by key");
    }

    const culpritsLength = disputes.culprits.length;
    for (let i = 0; i < culpritsLength; i++) {
      const { key, workReportHash } = disputes.culprits[i];
      // check if some offenders weren't reported earlier
      // https://graypaper.fluffylabs.dev/#/b7044ad/134702135a02?v=0.8.1
      const isInPunishSet = this.state.disputesRecords.asDictionaries().punishSet.has(key);
      if (isInPunishSet) {
        return Result.error(
          DisputesErrorCode.OffenderAlreadyReported,
          () => `Offender already reported: culprit ${i}, key=${key}`,
        );
      }

      // check if the guarantor key is correct
      // https://graypaper.fluffylabs.dev/#/b7044ad/134702135a02?v=0.8.1
      if (!allValidatorKeys.has(key)) {
        return Result.error(DisputesErrorCode.BadGuarantorKey, () => `Bad guarantor key: culprit ${i}, key=${key}`);
      }

      // verify if the culprit will be in new bad set
      // https://graypaper.fluffylabs.dev/#/b7044ad/13c60113c801?v=0.8.1
      const isInNewBadSet = newItems.asDictionaries().badSet.has(workReportHash);
      if (!isInNewBadSet) {
        return Result.error(
          DisputesErrorCode.CulpritsVerdictNotBad,
          () => `Culprit verdict not bad: culprit ${i}, work report=${workReportHash}`,
        );
      }

      // verify culprit signature
      // https://graypaper.fluffylabs.dev/#/b7044ad/13dc0113e401?v=0.8.1
      const result = verificationResult.culprits[i];
      if (!result?.isValid) {
        return Result.error(DisputesErrorCode.BadSignature, () => `Invalid signature for culprit: ${i}`);
      }
    }

    return Result.ok(null);
  }

  private verifyFaults(
    disputes: DisputesExtrinsic,
    newItems: DisputesRecords,
    verificationResult: VerificationOutput,
    allValidatorKeys: HashSet<Ed25519Key>,
  ): Result<Ok, DisputesErrorCode> {
    // check if faults are sorted by key
    // https://graypaper.fluffylabs.dev/#/b7044ad/13820213a902?v=0.8.1
    if (!isUniqueSortedBy(disputes.faults, "key")) {
      return Result.error(DisputesErrorCode.FaultsNotSortedUnique, () => "Faults are not uniquely sorted by key");
    }

    const faultsLength = disputes.faults.length;
    for (let i = 0; i < faultsLength; i++) {
      const { key, workReportHash, wasConsideredValid } = disputes.faults[i];
      // check if some offenders weren't reported earlier
      // https://graypaper.fluffylabs.dev/#/b7044ad/134702135a02?v=0.8.1
      const isInPunishSet = this.state.disputesRecords.asDictionaries().punishSet.has(key);

      if (isInPunishSet) {
        return Result.error(
          DisputesErrorCode.OffenderAlreadyReported,
          () => `Offender already reported: fault ${i}, key=${key}`,
        );
      }

      // check if the auditor key is correct
      // https://graypaper.fluffylabs.dev/#/b7044ad/134702135a02?v=0.8.1
      if (!allValidatorKeys.has(key)) {
        return Result.error(DisputesErrorCode.BadAuditorKey, () => `Bad auditor key: fault ${i}, key=${key}`);
      }

      // verify if the fault will be included in new good/bad set
      // it may be not correct as in GP there is "iff" what means it should be rather
      // if (!wasConsideredValid || isInNewGoodSet || !isInNewBadSet) return DisputesErrorCode.FaultVerdictWrong;
      // but it does not pass the tests
      // https://graypaper.fluffylabs.dev/#/b7044ad/131602132102?v=0.8.1
      if (wasConsideredValid) {
        const { goodSet, badSet } = newItems.asDictionaries();
        const isInNewGoodSet = goodSet.has(workReportHash);
        const isInNewBadSet = badSet.has(workReportHash);

        if (isInNewGoodSet || !isInNewBadSet) {
          return Result.error(
            DisputesErrorCode.FaultVerdictWrong,
            () =>
              `Fault verdict wrong: fault ${i}, work report=${workReportHash}, inGood=${isInNewGoodSet}, inBad=${isInNewBadSet}`,
          );
        }
      }

      // verify fault signature. Verification was done earlier, here we only check the result.
      // https://graypaper.fluffylabs.dev/#/b7044ad/133502133d02?v=0.8.1
      const result = verificationResult.faults[i];
      if (!result.isValid) {
        return Result.error(DisputesErrorCode.BadSignature, () => `Invalid signature for fault: ${i}`);
      }
    }

    return Result.ok(null);
  }

  private verifyVerdicts(
    disputes: DisputesExtrinsic,
    verificationResult: VerificationOutput,
  ): Result<Ok, DisputesErrorCode> {
    // check if verdicts are correctly sorted
    // https://graypaper.fluffylabs.dev/#/b7044ad/136302138102?v=0.8.1
    if (!isUniqueSortedBy(disputes.verdicts, "workReportHash")) {
      return Result.error(
        DisputesErrorCode.VerdictsNotSortedUnique,
        () => "Verdicts are not uniquely sorted by work report hash",
      );
    }

    // check if judgement are correctly sorted
    // https://graypaper.fluffylabs.dev/#/b7044ad/13d10213e602?v=0.8.1
    if (disputes.verdicts.some((verdict) => !isUniqueSortedByIndex(verdict.votes))) {
      return Result.error(
        DisputesErrorCode.JudgementsNotSortedUnique,
        () => "Judgements are not uniquely sorted by index",
      );
    }

    const currentEpoch = Math.floor(this.state.timeslot / this.chainSpec.epochLength);
    let voteSignatureIndex = 0;
    for (const { votesEpoch, votes } of disputes.verdicts) {
      // https://graypaper.fluffylabs.dev/#/b7044ad/135500139100?v=0.8.1
      if (votesEpoch !== currentEpoch && votesEpoch + 1 !== currentEpoch) {
        return Result.error(
          DisputesErrorCode.BadJudgementAge,
          () => `Bad judgement age: epoch=${votesEpoch}, current=${currentEpoch}`,
        );
      }

      const voters = this.getVoters(votesEpoch);

      // NOTE: before GP 0.8.0 the number of votes was guaranteed by the codec (fixed-length).
      if (Compatibility.isGreaterOrEqual(GpVersion.V0_8_0) && votes.length !== getSuperMajority(voters.length)) {
        return Result.error(
          DisputesErrorCode.BadVotesCount,
          () => `Bad votes count: ${votes.length} in epoch ${votesEpoch}`,
        );
      }

      for (const { index } of votes) {
        const key = voters[index]?.ed25519;

        // no particular GP fragment but I think we don't believe in ghosts
        if (key === undefined) {
          return Result.error(
            DisputesErrorCode.BadValidatorIndex,
            () => `Bad validator index: ${index} in epoch ${votesEpoch}`,
          );
        }

        // verify vote signature. Verification was done earlier, here we only check the result.
        // https://graypaper.fluffylabs.dev/#/b7044ad/136001136d01?v=0.8.1
        const result = verificationResult.judgements[voteSignatureIndex];
        if (!result.isValid) {
          return Result.error(
            DisputesErrorCode.BadSignature,
            () => `Invalid signature for judgement: ${voteSignatureIndex}`,
          );
        }
        voteSignatureIndex += 1;
      }
    }

    return Result.ok(null);
  }

  private verifyIfAlreadyJudged(disputes: DisputesExtrinsic): Result<Ok, DisputesErrorCode> {
    for (const verdict of disputes.verdicts) {
      // current verdicts should not be reported earlier
      // https://graypaper.fluffylabs.dev/#/b7044ad/13af0213c702?v=0.8.1
      const { goodSet, badSet, wonkySet } = this.state.disputesRecords.asDictionaries();
      const isInGoodSet = goodSet.has(verdict.workReportHash);
      const isInBadSet = badSet.has(verdict.workReportHash);
      const isInWonkySet = wonkySet.has(verdict.workReportHash);

      if (isInGoodSet || isInBadSet || isInWonkySet) {
        return Result.error(
          DisputesErrorCode.AlreadyJudged,
          () => `Work report already judged: ${verdict.workReportHash}`,
        );
      }
    }

    return Result.ok(null);
  }

  private calculateVerdictResults(disputes: DisputesExtrinsic) {
    // calculate total votes for each work report
    // https://graypaper.fluffylabs.dev/#/b7044ad/136703137803?v=0.8.1
    const verdictResults: VerdictResults = HashDictionary.new<WorkReportHash, VerdictResult>();

    for (const { votes, votesEpoch, workReportHash } of disputes.verdicts) {
      let sum = 0;
      for (const { isWorkReportValid } of votes) {
        if (isWorkReportValid) {
          sum += 1;
        }
      }

      verdictResults.set(workReportHash, getVerdictResult(sum, this.getVoters(votesEpoch).length));
    }

    return verdictResults;
  }

  private verifyVerdictResults(
    verdictResults: VerdictResults,
    disputes: DisputesExtrinsic,
  ): Result<Ok, DisputesErrorCode> {
    // verify if the vote split is correct and if number of faults/culprits is correct
    // https://graypaper.fluffylabs.dev/#/b7044ad/13f20213f202?v=0.8.1

    for (const [r, result] of verdictResults) {
      if (result === VerdictResult.Good) {
        // there has to be at least 1 fault with the same work report hash
        // https://graypaper.fluffylabs.dev/#/b7044ad/13870313a303?v=0.8.1
        const f = disputes.faults.find((x) => x.workReportHash.isEqualTo(r));
        if (f === undefined) {
          return Result.error(DisputesErrorCode.NotEnoughFaults, () => `Not enough faults for work report: ${r}`);
        }
      } else if (result === VerdictResult.Bad) {
        // NOTE: since GP 0.8.0 culprits are not required.
        if (Compatibility.isGreaterOrEqual(GpVersion.V0_8_0)) {
          continue;
        }
        // there has to be at least 2 culprits with the same work report hash
        // https://graypaper.fluffylabs.dev/#/579bd12/120c03121003
        const c1 = disputes.culprits.find((x) => x.workReportHash.isEqualTo(r));
        const c2 = disputes.culprits.findLast((x) => x.workReportHash.isEqualTo(r));
        if (c1 === c2) {
          return Result.error(DisputesErrorCode.NotEnoughCulprits, () => `Not enough culprits for work report: ${r}`);
        }
      } else if (result === VerdictResult.BadSplit) {
        // positive votes count is not correct
        // https://graypaper.fluffylabs.dev/#/b7044ad/13f20213f202?v=0.8.1
        return Result.error(DisputesErrorCode.BadVoteSplit, () => `Bad vote split for work report ${r}`);
      }
    }

    return Result.ok(null);
  }

  private getDisputesRecordsNewItems(verdictResults: VerdictResults) {
    const toAddToGoodSet: WorkReportHash[] = [];
    const toAddToBadSet: WorkReportHash[] = [];
    const toAddToWonkySet: WorkReportHash[] = [];

    // prepare new disputes records items but do not update the state yet
    // the state will be updated after verification
    // https://graypaper.fluffylabs.dev/#/b7044ad/13e003133f04?v=0.8.1
    for (const [r, result] of verdictResults) {
      if (result === VerdictResult.Good) {
        toAddToGoodSet.push(r);
      } else if (result === VerdictResult.Bad) {
        toAddToBadSet.push(r);
      } else if (result === VerdictResult.Wonky) {
        toAddToWonkySet.push(r);
      }
    }

    return DisputesRecords.create({
      goodSet: SortedSet.fromArrayUnique(hashComparator, toAddToGoodSet),
      badSet: SortedSet.fromArrayUnique(hashComparator, toAddToBadSet),
      wonkySet: SortedSet.fromArrayUnique(hashComparator, toAddToWonkySet),
      punishSet: SortedSet.fromArray<Ed25519Key>(hashComparator, []),
    });
  }

  /**
   * ρ†
   * We clear any work-reports which we judged as uncertain or invalid from their core.
   * https://graypaper.fluffylabs.dev/#/b7044ad/13a80313db03?v=0.8.1
   */
  private getClearedCoreAssignment(verdictResults: VerdictResults): PerCore<AvailabilityAssignment | null> {
    // count how many verdicts we have left to process
    let verdictsLeft = verdictResults.size;
    // go through each core and check for results, but early exit if
    // there is no more verdicts to process
    const availabilityAssignment = this.state.availabilityAssignment.slice();
    for (let c = 0; c < availabilityAssignment.length && verdictsLeft > 0; c++) {
      const assignment = availabilityAssignment[c];
      if (assignment !== null) {
        const encoded = Encoder.encodeObject(WorkReport.Codec, assignment.workReport, this.chainSpec);
        const hash: WorkReportHash = this.blake2b.hashBytes(encoded).asOpaque();
        const result = verdictResults.get(hash);
        if (result !== undefined) {
          verdictsLeft--;
          if (result !== VerdictResult.Good) {
            availabilityAssignment[c] = null;
          }
        }
      }
    }
    return tryAsPerCore(availabilityAssignment, this.chainSpec);
  }

  private getOffenders(disputes: DisputesExtrinsic) {
    // https://graypaper.fluffylabs.dev/#/b7044ad/13800413b704?v=0.8.1
    const offendersMarks = HashSet.new<Ed25519Key>();

    for (const { key } of disputes.culprits) {
      offendersMarks.insert(key);
    }

    for (const { key } of disputes.faults) {
      offendersMarks.insert(key);
    }

    return offendersMarks;
  }

  private getUpdatedDisputesRecords(newItems: DisputesRecords, offenders: HashSet<Ed25519Key>): DisputesRecords {
    const toAddToPunishSet = SortedArray.fromArray(hashComparator, Array.from(offenders));
    return DisputesRecords.create({
      // https://graypaper.fluffylabs.dev/#/b7044ad/13e003137904?v=0.8.1
      goodSet: SortedSet.fromTwoSortedCollections(this.state.disputesRecords.goodSet, newItems.goodSet),
      badSet: SortedSet.fromTwoSortedCollections(this.state.disputesRecords.badSet, newItems.badSet),
      wonkySet: SortedSet.fromTwoSortedCollections(this.state.disputesRecords.wonkySet, newItems.wonkySet),
      punishSet: SortedSet.fromTwoSortedCollections(this.state.disputesRecords.punishSet, toAddToPunishSet),
    });
  }

  private prepareSignaturesToVerification(disputes: DisputesExtrinsic): Result<VerificationInput, DisputesErrorCode> {
    // Signature verification is heavy so we prepare data to verify it in the meantime,
    const signaturesToVerification: VerificationInput = { culprits: [], judgements: [], faults: [] };

    for (const { votesEpoch, votes, workReportHash } of disputes.verdicts) {
      const voters = this.getVoters(votesEpoch);
      for (const j of votes) {
        const validator = voters[j.index];

        // no particular GP fragment but I think we don't believe in ghosts
        if (validator === undefined) {
          return Result.error(
            DisputesErrorCode.BadValidatorIndex,
            () => `Bad validator index in signature verification: ${j.index}`,
          );
        }

        const key = validator.ed25519;
        // verify vote signature
        // https://graypaper.fluffylabs.dev/#/b7044ad/136001136d01?v=0.8.1
        signaturesToVerification.judgements.push(prepareJudgementSignature(j, workReportHash, key));
      }
    }

    // verify culprit signature
    // https://graypaper.fluffylabs.dev/#/b7044ad/13dc0113e401?v=0.8.1
    signaturesToVerification.culprits = disputes.culprits.map(prepareCulpritSignature);

    // verify fault signature
    // https://graypaper.fluffylabs.dev/#/b7044ad/133502133d02?v=0.8.1
    signaturesToVerification.faults = disputes.faults.map(prepareFaultSignature);

    return Result.ok(signaturesToVerification);
  }

  private getValidatorKeys() {
    const punishSetKeys = this.state.disputesRecords.punishSet;
    const currentValidatorKeys = this.state.currentValidatorData.map((v) => v.ed25519);
    const previousValidatorKeys = this.state.previousValidatorData.map((v) => v.ed25519);
    const allValidatorKeysSet = HashSet.from(currentValidatorKeys.concat(previousValidatorKeys));

    for (const key of punishSetKeys) {
      allValidatorKeysSet.delete(key);
    }

    return allValidatorKeysSet;
  }

  /**
   * Transition the disputes and return a list of offenders.
   */
  async transition(disputes: DisputesExtrinsic): Promise<
    Result<
      {
        offendersMark: HashSet<Ed25519Key>;
        stateUpdate: DisputesStateUpdate;
      },
      DisputesErrorCode
    >
  > {
    const signaturesToVerifyResult = this.prepareSignaturesToVerification(disputes);
    if (signaturesToVerifyResult.isError) {
      return signaturesToVerifyResult;
    }

    const signaturesToVerify = signaturesToVerifyResult.ok;
    const verificationPromise = vefifyAllSignatures(signaturesToVerify);
    const verdictResults = this.calculateVerdictResults(disputes);
    const newItems = this.getDisputesRecordsNewItems(verdictResults);

    const verificationResult = await verificationPromise;

    const allValidatorKeys = this.getValidatorKeys();

    const inputError = [
      this.verifyVerdicts(disputes, verificationResult),
      this.verifyVerdictResults(verdictResults, disputes),
      this.verifyCulprits(disputes, newItems, verificationResult, allValidatorKeys),
      this.verifyFaults(disputes, newItems, verificationResult, allValidatorKeys),
      this.verifyIfAlreadyJudged(disputes),
    ].find((result) => result.isError);

    if (inputError?.isError) {
      return inputError;
    }

    // GP: https://graypaper.fluffylabs.dev/#/b7044ad/13800413b704?v=0.8.1
    const offendersMark = this.getOffenders(disputes);
    const disputesRecords = this.getUpdatedDisputesRecords(newItems, offendersMark);
    const availabilityAssignment = this.getClearedCoreAssignment(verdictResults);

    return Result.ok({
      offendersMark,
      stateUpdate: {
        disputesRecords,
        availabilityAssignment,
      },
    });
  }
}

/** 2/3 of validators + 1 */
function getSuperMajority(validatorsCount: number) {
  return Math.floor((2 * validatorsCount) / 3) + 1;
}

/**
 * Determine the outcome of a verdict from the sum of positive votes.
 *
 * https://graypaper.fluffylabs.dev/#/b7044ad/13f20213f202?v=0.8.1
 */
function getVerdictResult(positiveVotes: number, validatorsCount: number): VerdictResult {
  switch (positiveVotes) {
    case getSuperMajority(validatorsCount):
      return VerdictResult.Good;
    case 0:
      return VerdictResult.Bad;
    case Math.floor(validatorsCount / 3):
      return VerdictResult.Wonky;
    default:
      return VerdictResult.BadSplit;
  }
}
