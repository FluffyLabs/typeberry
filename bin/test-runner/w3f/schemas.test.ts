import assert from "node:assert";
import { describe, it } from "node:test";
import { parseFromJson } from "@typeberry/utils";
import { AccumulateTest } from "./accumulate.js";
import { PreImagesTest } from "./preimages.js";

const ZERO_HASH = `0x${"00".repeat(32)}`;

function makeServiceStatsEntry(extra: Record<string, unknown> = {}) {
  return {
    id: 1729,
    record: {
      provided_count: 1,
      provided_size: 46,
      refinement_count: 0,
      refinement_gas_used: 0,
      imports: 0,
      extrinsic_count: 0,
      extrinsic_size: 0,
      exports: 0,
      accumulate_count: 3,
      accumulate_gas_used: 12345,
      ...extra,
    },
  };
}

function makeAccumulateVector(preExtra: Record<string, unknown> = {}, postExtra: Record<string, unknown> = {}) {
  const baseState = {
    slot: 42,
    entropy: ZERO_HASH,
    ready_queue: [[]],
    accumulated: [[]],
    privileges: {
      bless: 0,
      assign: [0],
      designate: 0,
      register: 0,
      always_acc: [],
    },
    accounts: [],
  };

  return {
    input: { slot: 43, reports: [] },
    pre_state: { ...baseState, ...preExtra },
    output: { ok: ZERO_HASH },
    post_state: { ...baseState, ...postExtra },
  };
}

function makePreimagesVector(preExtra: Record<string, unknown> = {}, postExtra: Record<string, unknown> = {}) {
  return {
    input: { preimages: [], slot: 10 },
    pre_state: { accounts: [], ...preExtra },
    output: { ok: null },
    post_state: { accounts: [], ...postExtra },
  };
}

describe("w3f test-runner JSON schemas", () => {
  it("AccumulateTest parses pre_state/post_state with GP 0.7.2 statistics", () => {
    const parsed = parseFromJson(
      makeAccumulateVector({ statistics: [] }, { statistics: [makeServiceStatsEntry()] }),
      AccumulateTest.fromJson,
    );

    assert.deepStrictEqual(parsed.pre_state.statistics, []);
    assert.strictEqual(parsed.post_state.statistics?.length, 1);
    assert.strictEqual(parsed.post_state.statistics?.[0].id, 1729);
    assert.strictEqual(parsed.post_state.statistics?.[0].record.accumulateCount, 3);
    assert.strictEqual(parsed.post_state.statistics?.[0].record.accumulateGasUsed, 12345n);
  });

  it("AccumulateTest parses pre_state/post_state with GP 0.8.0 accumulate_transfer_count", () => {
    const parsed = parseFromJson(
      makeAccumulateVector(
        { statistics: [] },
        { statistics: [makeServiceStatsEntry({ accumulate_transfer_count: 2 })] },
      ),
      AccumulateTest.fromJson,
    );

    assert.strictEqual(parsed.post_state.statistics?.[0].record.accumulateCount, 3);
    assert.strictEqual(parsed.post_state.statistics?.[0].record.accumulateGasUsed, 12345n);
  });

  it("AccumulateTest parses pre_state/post_state when statistics is omitted", () => {
    const parsed = parseFromJson(makeAccumulateVector(), AccumulateTest.fromJson);
    assert.strictEqual(parsed.pre_state.statistics, undefined);
    assert.strictEqual(parsed.post_state.statistics, undefined);
  });

  it("AccumulateTest rejects unknown extra keys in state and statistics records", () => {
    assert.throws(
      () => parseFromJson(makeAccumulateVector({ unexpected_key: 1 }), AccumulateTest.fromJson),
      /Unexpected or missing keys/,
    );
    assert.throws(
      () =>
        parseFromJson(
          makeAccumulateVector({}, { statistics: [makeServiceStatsEntry({ bogus_stat: 1 })] }),
          AccumulateTest.fromJson,
        ),
      /Unexpected or missing keys/,
    );
  });

  it("PreImagesTest parses pre_state/post_state with GP 0.7.2 and GP 0.8.0 statistics", () => {
    const parsed072 = parseFromJson(
      makePreimagesVector({ statistics: [] }, { statistics: [makeServiceStatsEntry()] }),
      PreImagesTest.fromJson,
    );
    assert.strictEqual(parsed072.post_state.statistics?.[0].record.providedCount, 1);
    assert.strictEqual(parsed072.post_state.statistics?.[0].record.providedSize, 46);

    const parsed080 = parseFromJson(
      makePreimagesVector(
        { statistics: [] },
        { statistics: [makeServiceStatsEntry({ accumulate_transfer_count: 0 })] },
      ),
      PreImagesTest.fromJson,
    );
    assert.strictEqual(parsed080.post_state.statistics?.[0].record.providedCount, 1);
    assert.strictEqual(parsed080.post_state.statistics?.[0].record.providedSize, 46);
  });

  it("PreImagesTest parses pre_state/post_state when statistics is omitted", () => {
    const parsed = parseFromJson(makePreimagesVector(), PreImagesTest.fromJson);
    assert.strictEqual(parsed.pre_state.statistics, undefined);
    assert.strictEqual(parsed.post_state.statistics, undefined);
  });

  it("PreImagesTest rejects unknown extra keys in state and statistics records", () => {
    assert.throws(
      () => parseFromJson(makePreimagesVector({ extra_field: true }), PreImagesTest.fromJson),
      /Unexpected or missing keys/,
    );
    assert.throws(
      () =>
        parseFromJson(
          makePreimagesVector({}, { statistics: [makeServiceStatsEntry({ unknown_metric: 99 })] }),
          PreImagesTest.fromJson,
        ),
      /Unexpected or missing keys/,
    );
  });
});
