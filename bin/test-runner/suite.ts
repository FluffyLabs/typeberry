import { logger, main, parseArgs } from "./common.js";
import { runners } from "./w3f/runners.js";

type SuiteConfig = {
  dir: string;
  patterns?: (".bin" | ".json")[];
  accepted?: {
    ".bin"?: string[];
    ".json"?: string[];
  };
  ignored: string[];
};

const W3F_072_IGNORED = [
  "genesis.json",
  "schema",
  "reports/tiny/report_with_no_results-1.json", // WorkItemsCount: Expected '1 <= count <= 16' got 0
  "reports/full/report_with_no_results-1.json", // WorkItemsCount: Expected '1 <= count <= 16' got 0
];

const SUITES: Record<string, SuiteConfig> = {
  "jam-conformance-072": {
    dir: "test-vectors/jam-conformance/fuzz-reports/0.7.2/traces",
    patterns: [".json"],
    ignored: [
      // genesis file is unparsable
      "genesis.json",
      // Block should be rejected?
      "1766565819_2010/00000225.json",
    ],
  },
  "w3f-072": {
    dir: "test-vectors/w3f_072",
    patterns: [".json"],
    accepted: { ".json": ["traces", "codec", "stf"] },
    ignored: W3F_072_IGNORED,
  },
  "w3f-davxy-072": {
    dir: "test-vectors/w3f-davxy_072",
    patterns: [".json"],
    accepted: { ".json": ["traces", "codec", "stf"] },
    ignored: W3F_072_IGNORED,
  },
  "jam-conformance-test-vectors-080": {
    dir: "test-vectors/jam-conformance-test-vectors_080",
    patterns: [".json"],
    accepted: { ".json": ["traces", "codec", "stf"] },
    ignored: [
      "genesis.json",
      "schema",
      // TODO [MaSi]: GP 0.8.0 is not fully supported yet, remove the entries below one by one.
      "traces/",
      "stf/accumulate/",
      "stf/assurances/",
      "stf/history/",
      "stf/reports/",
      "stf/disputes/tiny/progress_invalidates_avail_assignments-1.json",
      "stf/disputes/tiny/progress_with_bad_verdict_without_culprits-1.json",
      "stf/disputes/tiny/progress_with_bad_verdict_without_culprits-2.json",
      "stf/disputes/full/progress_invalidates_avail_assignments-1.json",
      "stf/disputes/full/progress_with_bad_verdict_without_culprits-1.json",
      "stf/disputes/full/progress_with_bad_verdict_without_culprits-2.json",
      "stf/disputes/full/progress_with_verdicts_from_resized_previous_set-1.json",
      "stf/disputes/full/progress_with_verdicts_from_resized_previous_set-2.json",
      // variable-size validator sets
      "stf/safrole/full/enact-epoch-change-with-set-resize-1.json",
      "stf/safrole/full/enact-epoch-change-with-set-resize-2.json",
      "stf/safrole/full/enact-epoch-change-with-set-resize-3.json",
      "stf/safrole/full/enact-epoch-change-with-set-resize-4.json",
      "stf/statistics/tiny/stats_epoch_change_with_set_resize-1.json",
      "stf/statistics/tiny/stats_with_epoch_change-1.json",
      "stf/statistics/full/stats_epoch_change_with_set_resize-1.json",
      "stf/statistics/full/stats_with_epoch_change-1.json",
    ],
  },
  local: {
    dir: "test-vectors-local",
    accepted: { ".bin": ["traces"], ".json": ["traces"] },
    ignored: ["genesis.bin", "genesis.json"],
  },
};

const rawName = process.argv[2] ?? "";
const suiteName = rawName.replace(/\.ts$/, "");
const suite = SUITES[suiteName];
if (suite === undefined) {
  throw new Error(`Unknown suite '${rawName}'. Available: ${Object.keys(SUITES).join(", ")}`);
}

main(runners, suite.dir, {
  ...parseArgs(process.argv.slice(3)),
  patterns: suite.patterns,
  accepted: suite.accepted,
  ignored: suite.ignored,
})
  .then((r) => logger.log`${r}`)
  .catch((e) => {
    logger.error`${e}`;
    process.exit(-1);
  });
