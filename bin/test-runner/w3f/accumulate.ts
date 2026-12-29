import assert from "node:assert";
import {
  type EntropyHash,
  type ServiceGas,
  type ServiceId,
  type TimeSlot,
  tryAsPerEpochBlock,
  tryAsServiceGas,
  tryAsServiceId,
} from "@typeberry/block";
import { fromJson, workReportFromJson } from "@typeberry/block/json/index.js";
import type { WorkPackageHash } from "@typeberry/block/refine-context.js";
import type { WorkReport } from "@typeberry/block/work-report.js";
import { asKnownSize, HashSet } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import { Blake2b, keccak } from "@typeberry/crypto";
import {
  type InMemoryService,
  InMemoryState,
  NotYetAccumulatedReport,
  PrivilegedServices,
  ServiceStatistics,
  tryAsPerCore,
} from "@typeberry/state";
import {
  JsonService,
  type ServiceStatisticsEntry,
  serviceStatisticsEntryFromJson,
} from "@typeberry/state/json/index.js";
import { AccumulateOutput } from "@typeberry/transition/accumulate/accumulate-output.js";
import { Accumulate, type AccumulateRoot } from "@typeberry/transition/accumulate/index.js";
import { type FromJson, json, Result } from "@typeberry/utils";
import { deepEqual } from "@typeberry/utils/test.js";
import type { RunOptions } from "../common.js";

class Input {
  static fromJson: FromJson<Input> = {
    slot: "number",
    reports: json.array(workReportFromJson),
  };

  slot!: TimeSlot;
  reports!: WorkReport[];
}

class TestState {
  static fromJson = json.object<TestState, TestState>(
    {
      slot: "number",
      entropy: fromJson.bytes32(),
      ready_queue: [
        "array",
        json.array({
          report: workReportFromJson,
          dependencies: json.array(fromJson.bytes32()),
        }),
      ],
      accumulated: ["array", json.array(fromJson.bytes32())],
      privileges: {
        bless: "number",
        assign: json.array("number"),
        designate: "number",
        register: "number",
        always_acc: json.array({
          id: "number",
          gas: json.fromNumber((x) => tryAsServiceGas(x)),
        }),
      },
      statistics: json.optional(json.array(serviceStatisticsEntryFromJson)),
      accounts: json.array(JsonService.fromJson),
    },
    (x) => x,
  );

  slot!: TimeSlot;
  entropy!: EntropyHash;
  ready_queue!: { report: WorkReport; dependencies: WorkPackageHash[] }[][];
  accumulated!: WorkPackageHash[][];
  privileges!: {
    bless: ServiceId;
    assign: ServiceId[];
    designate: ServiceId;
    register: ServiceId;
    always_acc: { id: ServiceId; gas: ServiceGas }[];
  };
  statistics?: ServiceStatisticsEntry[];
  accounts!: InMemoryService[];

  static toAccumulateState(
    { accounts, slot, ready_queue, accumulated, privileges }: TestState,
    chainSpec: ChainSpec,
  ): InMemoryState {
    const autoAccumulateServices = new Map(privileges.always_acc.map(({ gas, id }) => [id, gas]));

    return InMemoryState.partial(chainSpec, {
      timeslot: slot,
      accumulationQueue: tryAsPerEpochBlock(
        ready_queue.map((queue) =>
          queue.map((item) =>
            NotYetAccumulatedReport.create({ report: item.report, dependencies: asKnownSize(item.dependencies) }),
          ),
        ),
        chainSpec,
      ),
      recentlyAccumulated: tryAsPerEpochBlock(
        accumulated.map((queue) => HashSet.from(queue)),
        chainSpec,
      ),
      privilegedServices: PrivilegedServices.create({
        manager: privileges.bless,
        assigners: tryAsPerCore(privileges.assign, chainSpec),
        delegator: privileges.designate,
        registrar: privileges.register ?? tryAsServiceId(2 ** 32 - 1),
        autoAccumulateServices,
      }),
      services: new Map(accounts.map((service) => [service.serviceId, service.clone()])),
    });
  }
}

class Output {
  static fromJson: FromJson<Output> = {
    ok: fromJson.bytes32(),
  };

  ok!: AccumulateRoot;

  static toAccumulateOutput(output: Output): Result<AccumulateRoot, never> {
    return Result.ok(output.ok);
  }
}

export class AccumulateTest {
  static fromJson: FromJson<AccumulateTest> = {
    input: Input.fromJson,
    pre_state: TestState.fromJson,
    output: Output.fromJson,
    post_state: TestState.fromJson,
  };

  input!: Input;
  pre_state!: TestState;
  output!: Output;
  post_state!: TestState;
}

export async function runAccumulateTest(test: AccumulateTest, { chainSpec }: RunOptions) {
  /**
   * entropy has to be moved to input because state is incompatibile -
   * in test state we have: `entropy: EntropyHash;`
   * in typeberry state we have: `entropy: FixedSizeArray<EntropyHash, ENTROPY_ENTRIES>;`
   * The accumulation doesn't modify entropy so we can remove it safely from pre/post state
   */
  const entropy = test.pre_state.entropy;

  const post_state = TestState.toAccumulateState(test.post_state, chainSpec);
  const state = TestState.toAccumulateState(test.pre_state, chainSpec);
  const accumulate = new Accumulate(chainSpec, await Blake2b.createHasher(), state);
  const accumulateOutput = new AccumulateOutput(await keccak.KeccakHasher.create());
  const result = await accumulate.transition({ ...test.input, entropy });
  if (result.isError) {
    assert.fail(`Expected successful accumulation, got: ${result}`);
  }
  const accumulateRoot = await accumulateOutput.transition({
    accumulationOutputLog: result.ok.accumulationOutputLog,
  });
  state.applyUpdate(result.ok.stateUpdate);
  deepEqual(state, post_state);
  deepEqual(accumulateRoot, test.output.ok);

  // Per-block service statistics are reset each block, so `pre_state.statistics`
  // is not read by `Accumulate` (`AccumulateState` omits `statistics`). We still
  // verify the computed `accumulationStatistics` against `post_state.statistics`.
  if (test.post_state.statistics !== undefined) {
    const actualStatistics = new Map(
      Array.from(result.ok.accumulationStatistics.entries()).map(([serviceId, { count, gasUsed }]) => [
        serviceId,
        ServiceStatistics.create({
          ...ServiceStatistics.empty(),
          accumulateCount: count,
          accumulateGasUsed: gasUsed,
        }),
      ]),
    );
    const expectedStatistics = new Map(test.post_state.statistics.map(({ id, record }) => [id, record]));
    deepEqual(actualStatistics, expectedStatistics);
  }
}
