import { Header } from "@typeberry/block";
import { assurancesExtrinsicCodec } from "@typeberry/block/assurances.js";
import { Block, Extrinsic } from "@typeberry/block/block.js";
import { DisputesExtrinsic } from "@typeberry/block/disputes.js";
import { guaranteesExtrinsicCodec } from "@typeberry/block/guarantees.js";
import { preimagesExtrinsicCodec } from "@typeberry/block/preimage.js";
import { RefineContext } from "@typeberry/block/refine-context.js";
import { ticketsExtrinsicCodec } from "@typeberry/block/tickets.js";
import { WorkItem } from "@typeberry/block/work-item.js";
import { WorkPackage } from "@typeberry/block/work-package.js";
import { WorkReport } from "@typeberry/block/work-report.js";
import { WorkResult } from "@typeberry/block/work-result.js";
import {
  blockFromJson,
  disputesExtrinsicFromJson,
  getAssurancesExtrinsicFromJson,
  getExtrinsicFromJson,
  guaranteesExtrinsicFromJson,
  headerFromJson,
  preimagesExtrinsicFromJson,
  refineContextFromJson,
  ticketsExtrinsicFromJson,
  workItemFromJson,
  workPackageFromJson,
  workReportFromJson,
  workResultFromJson,
} from "@typeberry/block-json";
import { fullChainSpec, tinyChainSpec } from "@typeberry/config";
import { StateTransition } from "@typeberry/state-vectors";
import { runner, SelectedPvm } from "../common.js";
import { runStateTransition } from "../state-transition/state-transition.js";
import { AccumulateTest, runAccumulateTest } from "./accumulate.js";
import { AssurancesTest, runAssurancesTest } from "./assurances.js";
import { AuthorizationsTest, runAuthorizationsTest } from "./authorizations.js";
import { codecRunner } from "./codec/common.js";
import { DisputesTest, runDisputesTest } from "./disputes.js";
import { ed25519TestsFromJson, runEd25519Test } from "./ed25519.js";
import { PreImagesTest, runPreImagesTest } from "./preimages.js";
import { PvmTest, runPvmTest } from "./pvm.js";
import { HistoryTest, runHistoryTest } from "./recent-history.js";
import { ReportsTest, runReportsTest } from "./reports.js";
import { runSafroleTest, SafroleTest } from "./safrole.js";
import { runShufflingTests, shufflingTestsFromJson } from "./shuffling.js";
import { runStatisticsTest, StatisticsTest } from "./statistics.js";
import { runTrieTest, trieTestSuiteFromJson } from "./trie.js";

const pvms: SelectedPvm[] = [SelectedPvm.Ananas, SelectedPvm.Builtin];
const tinyFull = [tinyChainSpec, fullChainSpec];

export const runners = [
  runner("accumulate", runAccumulateTest, tinyFull).fromJson(AccumulateTest.fromJson).withVariants(pvms),
  runner("assurances", runAssurancesTest, tinyFull).fromJson(AssurancesTest.fromJson),
  runner("authorizations", runAuthorizationsTest, tinyFull).fromJson(AuthorizationsTest.fromJson),
  runner("codec/assurances_extrinsic", codecRunner(assurancesExtrinsicCodec), tinyFull).fromJson(
    getAssurancesExtrinsicFromJson,
  ),
  runner("codec/block", codecRunner(Block.Codec), tinyFull).fromJson(blockFromJson),
  runner("codec/disputes_extrinsic", codecRunner(DisputesExtrinsic.Codec), tinyFull).fromJson(
    disputesExtrinsicFromJson,
  ),
  runner("codec/extrinsic", codecRunner(Extrinsic.Codec), tinyFull).fromJson(getExtrinsicFromJson),
  runner("codec/guarantees_extrinsic", codecRunner(guaranteesExtrinsicCodec), tinyFull).fromJson(
    guaranteesExtrinsicFromJson,
  ),
  runner("codec/header", codecRunner(Header.Codec), tinyFull).fromJson(headerFromJson),
  runner("codec/preimages_extrinsic", codecRunner(preimagesExtrinsicCodec), tinyFull).fromJson(
    preimagesExtrinsicFromJson,
  ),
  runner("codec/refine_context", codecRunner(RefineContext.Codec), tinyFull).fromJson(refineContextFromJson),
  runner("codec/tickets_extrinsic", codecRunner(ticketsExtrinsicCodec), tinyFull).fromJson(ticketsExtrinsicFromJson),
  runner("codec/work_item", codecRunner(WorkItem.Codec), tinyFull).fromJson(workItemFromJson),
  runner("codec/work_package", codecRunner(WorkPackage.Codec), tinyFull).fromJson(workPackageFromJson),
  runner("codec/work_report", codecRunner(WorkReport.Codec), tinyFull).fromJson(workReportFromJson),
  runner("codec/work_result", codecRunner(WorkResult.Codec), tinyFull).fromJson(workResultFromJson),
  runner("disputes", runDisputesTest, tinyFull).fromJson(DisputesTest.fromJson),
  runner("history", runHistoryTest, tinyFull).fromJson(HistoryTest.fromJson),
  runner("preimages", runPreImagesTest, tinyFull).fromJson(PreImagesTest.fromJson),
  runner("pvm", runPvmTest).fromJson(PvmTest.fromJson),
  runner("reports", runReportsTest, tinyFull).fromJson(ReportsTest.fromJson),
  runner("safrole", runSafroleTest, tinyFull).fromJson(SafroleTest.fromJson),
  runner("shuffle", runShufflingTests).fromJson(shufflingTestsFromJson),
  runner("statistics", runStatisticsTest, tinyFull).fromJson(StatisticsTest.fromJson),
  runner("trie", runTrieTest).fromJson(trieTestSuiteFromJson),
  runner("traces", runStateTransition)
    .fromJson(StateTransition.fromJson)
    .fromBin(StateTransition.Codec)
    .withVariants(pvms),
  runner("crypto/ed25519", runEd25519Test).fromJson(ed25519TestsFromJson),
].map((b) => b.build());
