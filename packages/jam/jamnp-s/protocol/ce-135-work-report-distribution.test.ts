import assert from "node:assert";
import { describe, it } from "node:test";
import { tryAsCoreIndex, tryAsServiceGas, tryAsServiceId, tryAsTimeSlot, tryAsValidatorIndex } from "@typeberry/block";
import { Credential } from "@typeberry/block/guarantees.js";
import { RefineContext } from "@typeberry/block/refine-context.js";
import { tryAsWorkItemsCount } from "@typeberry/block/work-package.js";
import { WorkPackageSpec, WorkReport } from "@typeberry/block/work-report.js";
import { WorkExecResult, WorkRefineLoad, WorkResult } from "@typeberry/block/work-result.js";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { asKnownSize, FixedSizeArray } from "@typeberry/collections";
import { tinyChainSpec } from "@typeberry/config";
import { ED25519_SIGNATURE_BYTES } from "@typeberry/crypto";
import { HASH_SIZE } from "@typeberry/hash";
import { tryAsU16, tryAsU32 } from "@typeberry/numbers";
import { OK } from "@typeberry/utils";
import { ClientHandler, GuaranteedWorkReport, ServerHandler, STREAM_KIND } from "./ce-135-work-report-distribution.js";
import { testClientServer } from "./test-utils.js";

const MOCK_SLOT = tryAsTimeSlot(1000);
const MOCK_WORK_PACKAGE_SPEC = WorkPackageSpec.create({
  hash: Bytes.zero(HASH_SIZE).asOpaque(),
  length: tryAsU32(100),
  erasureRoot: Bytes.zero(HASH_SIZE).asOpaque(),
  erasureShards: tryAsU16(0),
  exportsRoot: Bytes.zero(HASH_SIZE).asOpaque(),
  exportsCount: tryAsU16(0),
});
const MOCK_CONTEXT = RefineContext.create({
  anchor: Bytes.zero(HASH_SIZE).asOpaque(),
  anchorSlot: tryAsTimeSlot(0),
  stateRoot: Bytes.zero(HASH_SIZE).asOpaque(),
  beefyRoot: Bytes.zero(HASH_SIZE).asOpaque(),
  lookupAnchor: Bytes.zero(HASH_SIZE).asOpaque(),
  lookupAnchorSlot: tryAsTimeSlot(1),
  lookupAnchorStateRoot: Bytes.zero(HASH_SIZE).asOpaque(),
  prerequisites: [],
});
const MOCK_WORK_RESULT = WorkResult.create({
  serviceId: tryAsServiceId(1),
  codeHash: Bytes.zero(HASH_SIZE).asOpaque(),
  payloadHash: Bytes.zero(HASH_SIZE),
  gas: tryAsServiceGas(1000n),
  result: WorkExecResult.ok(BytesBlob.empty()),
  load: WorkRefineLoad.create({
    gasUsed: tryAsServiceGas(10_000n),
    importedSegments: tryAsU32(1),
    exportedSegments: tryAsU32(1),
    extrinsicCount: tryAsU32(100),
    extrinsicSize: tryAsU32(100),
  }),
});
const MOCK_WORK_REPORT = WorkReport.create({
  workPackageSpec: MOCK_WORK_PACKAGE_SPEC,
  context: MOCK_CONTEXT,
  coreIndex: tryAsCoreIndex(0),
  authorizerHash: Bytes.zero(HASH_SIZE).asOpaque(),
  authorizationOutput: BytesBlob.blobFrom(new Uint8Array()),
  segmentRootLookup: [],
  results: FixedSizeArray.new([MOCK_WORK_RESULT], tryAsWorkItemsCount(1)),
  authorizationGasUsed: tryAsServiceGas(10_000n),
});
const MOCK_SIGNATURES = asKnownSize([
  Credential.create({
    validatorIndex: tryAsValidatorIndex(0),
    signature: Bytes.zero(ED25519_SIGNATURE_BYTES).asOpaque(),
  }),
  Credential.create({
    validatorIndex: tryAsValidatorIndex(1),
    signature: Bytes.zero(ED25519_SIGNATURE_BYTES).asOpaque(),
  }),
]);
const MOCK_GUARANTEED_WORK_REPORT = GuaranteedWorkReport.create({
  report: MOCK_WORK_REPORT,
  slot: MOCK_SLOT,
  signatures: MOCK_SIGNATURES,
});

describe("CE 135: Work Report Distribution", () => {
  it("Guarantor sends a work report and validator receives it", async () => {
    const handlers = testClientServer();

    await new Promise((resolve) => {
      const serverHandler = ServerHandler.new(tinyChainSpec, (workReport) => {
        assert.deepStrictEqual(workReport, MOCK_GUARANTEED_WORK_REPORT);
        resolve(undefined);
      });

      handlers.server.registerHandlers(serverHandler);
      handlers.client.registerHandlers(ClientHandler.new(tinyChainSpec));

      handlers.client.withNewStream(STREAM_KIND, (handler: ClientHandler, sender) => {
        handler.sendWorkReport(sender, MOCK_GUARANTEED_WORK_REPORT);
        return OK;
      });
    });
  });
});
