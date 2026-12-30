import { type HeaderHash, tryAsCoreIndex, tryAsServiceId, W_E } from "@typeberry/block";
import { G_I, MAX_REPORT_DEPENDENCIES, O, Q, T, W_B, W_C, W_T } from "@typeberry/block/gp-constants.js";
import type { WorkItemExtrinsic } from "@typeberry/block/work-item.js";
import { MAX_NUMBER_OF_WORK_ITEMS, WorkPackage } from "@typeberry/block/work-package.js";
import { WorkReport } from "@typeberry/block/work-report.js";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { Decoder, Encoder } from "@typeberry/codec";
import { asKnownSize } from "@typeberry/collections";
import { HASH_SIZE, WithHash } from "@typeberry/crypto";
import { type ImportedSegment, InCore } from "@typeberry/in-core";
import {
  BASE_SERVICE_BALANCE,
  ELECTIVE_BYTE_BALANCE,
  ELECTIVE_ITEM_BALANCE,
  MAX_RECENT_HISTORY,
  ServiceAccountInfo,
  StatisticsData,
} from "@typeberry/state";
import { REPORT_TIMEOUT_GRACE_PERIOD } from "@typeberry/transition/assurances.js";
import { G_A } from "@typeberry/transition/reports/verify-post-signature.js";
import { Logger, tryAsU32 } from "@typeberry/utils";
import type z from "zod";
import { validation } from "./schemas.js";
import {
  type GenericHandler,
  type Handler,
  type HandlerMap,
  type InputOf,
  RpcError,
  RpcErrorCode,
  type SubscribableMethodName,
} from "./types.js";

const logger = Logger.new(import.meta.filename, "rpc");

const notImplemented: GenericHandler<
  z.infer<typeof validation.notImplementedSchema.input>,
  z.infer<typeof validation.notImplementedSchema.output>
> = () => {
  throw new RpcError(RpcErrorCode.Other, "Method not implemented");
};

const unsubscribe: GenericHandler<
  z.infer<typeof validation.unsubscribeSchema.input>,
  z.infer<typeof validation.unsubscribeSchema.output>
> = async ([id], { subscription }) => {
  return subscription.unsubscribe(id);
};

const bestBlock: Handler<"bestBlock"> = async (_params, { db }) => {
  const headerHash = db.blocks.getBestHeaderHash();
  const header = db.blocks.getHeader(headerHash);

  if (header === null) {
    throw new RpcError(
      RpcErrorCode.BlockUnavailable,
      `Best header not found with hash: ${headerHash.toString()}`,
      validation.hash.encode(headerHash.raw),
    );
  }

  return {
    header_hash: headerHash.raw,
    slot: header.timeSlotIndex,
  };
};

// todo [seko] implement finalized block logic once finality is there
const finalizedBlock: Handler<"finalizedBlock"> = async (params, context) => {
  return bestBlock(params, context);
};

const listServices: Handler<"listServices"> = async ([headerHash], { db }) => {
  const hashOpaque: HeaderHash = Bytes.fromBlob(headerHash, HASH_SIZE).asOpaque();
  const state = db.states.getState(hashOpaque);

  if (state === null) {
    throw new RpcError(RpcErrorCode.Other, `Posterior state not found for block: ${hashOpaque.toString()}`);
  }

  return [...state.recentServiceIds()];
};

const parameters: Handler<"parameters"> = async (_params, { chainSpec }) => {
  return {
    V1: {
      deposit_per_account: Number(BASE_SERVICE_BALANCE),
      deposit_per_item: Number(ELECTIVE_ITEM_BALANCE),
      deposit_per_byte: Number(ELECTIVE_BYTE_BALANCE),
      min_turnaround_period: 32,
      epoch_period: chainSpec.epochLength,
      max_accumulate_gas: G_A,
      max_is_authorized_gas: G_I,
      max_refine_gas: Number(chainSpec.maxRefineGas),
      block_gas_limit: Number(chainSpec.maxBlockGas),
      recent_block_count: MAX_RECENT_HISTORY,
      max_work_items: MAX_NUMBER_OF_WORK_ITEMS,
      max_dependencies: MAX_REPORT_DEPENDENCIES,
      max_tickets_per_block: chainSpec.maxTicketsPerExtrinsic,
      max_lookup_anchor_age: chainSpec.maxLookupAnchorAge,
      tickets_attempts_number: chainSpec.ticketsPerValidator,
      auth_window: O,
      auth_queue_len: Q,
      rotation_period: chainSpec.rotationPeriod,
      max_extrinsics: T,
      availability_timeout: REPORT_TIMEOUT_GRACE_PERIOD,
      val_count: chainSpec.validatorsCount,
      max_input: W_B,
      max_refine_code_size: W_C,
      basic_piece_len: W_E,
      max_imports: 3072,
      max_is_authorized_code_size: 64000,
      max_exports: 3072,
      max_refine_memory: 4096,
      max_is_authorized_memory: 4096,
      segment_piece_count: chainSpec.numberECPiecesPerSegment,
      max_report_elective_data: 49152,
      transfer_memo_size: W_T,
      epoch_tail_start: chainSpec.contestLength,
      core_count: chainSpec.coresCount,
      slot_period_sec: chainSpec.slotDuration,
      max_authorizer_code_size: 64000,
      max_service_code_size: 4000000,
    },
  };
};

const parent: Handler<"parent"> = async ([headerHash], { db }) => {
  const hashOpaque: HeaderHash = Bytes.fromBlob(headerHash, HASH_SIZE).asOpaque();
  const header = db.blocks.getHeader(hashOpaque);
  if (header === null) {
    throw new RpcError(
      RpcErrorCode.BlockUnavailable,
      `Block unavailable: ${hashOpaque.toString()}`,
      validation.hash.encode(hashOpaque.raw),
    );
  }

  const parentHash = header.parentHeaderHash;

  if (parentHash.isEqualTo(Bytes.zero(HASH_SIZE).asOpaque())) {
    throw new RpcError(RpcErrorCode.Other, `Parent not found for block: ${hashOpaque.toString()}`);
  }

  const parentHeader = db.blocks.getHeader(parentHash);
  if (parentHeader === null) {
    throw new RpcError(
      RpcErrorCode.Other,
      `The hash of parent was found (${parentHash}) but its header doesn't exist in the database.`,
    );
  }

  return {
    header_hash: parentHash.raw,
    slot: parentHeader.timeSlotIndex,
  };
};

const serviceData: Handler<"serviceData"> = async ([headerHash, serviceId], { db, chainSpec }) => {
  const hashOpaque: HeaderHash = Bytes.fromBlob(headerHash, HASH_SIZE).asOpaque();
  const state = db.states.getState(hashOpaque);

  if (state === null) {
    throw new RpcError(RpcErrorCode.Other, `State not found for block: ${hashOpaque.toString()}`);
  }

  const service = state.getService(tryAsServiceId(serviceId));
  if (service === null) {
    return null;
  }

  return Encoder.encodeObject(ServiceAccountInfo.Codec, service.getInfo(), chainSpec).raw;
};

const servicePreimage: Handler<"servicePreimage"> = async ([headerHash, serviceId, preimageHash], { db }) => {
  const hashOpaque: HeaderHash = Bytes.fromBlob(headerHash, HASH_SIZE).asOpaque();
  const state = db.states.getState(hashOpaque);

  if (state === null) {
    throw new RpcError(RpcErrorCode.Other, `State not found for block: ${hashOpaque.toString()}`);
  }

  const service = state.getService(tryAsServiceId(serviceId));
  if (service === null) {
    throw new RpcError(RpcErrorCode.Other, `Service not found: ${serviceId.toString()}`);
  }

  const preimage = service.getPreimage(Bytes.fromBlob(preimageHash, HASH_SIZE).asOpaque());
  return preimage === null ? null : preimage.raw;
};

const serviceRequest: Handler<"serviceRequest"> = async (
  [headerHash, serviceId, preimageHash, preimageLength],
  { db },
) => {
  const hashOpaque: HeaderHash = Bytes.fromBlob(headerHash, HASH_SIZE).asOpaque();
  const state = db.states.getState(hashOpaque);
  if (state === null) {
    return null;
  }

  const service = state.getService(tryAsServiceId(serviceId));
  if (service === null) {
    return null;
  }

  return service.getLookupHistory(Bytes.fromBlob(preimageHash, HASH_SIZE).asOpaque(), tryAsU32(preimageLength));
};

const serviceValue: Handler<"serviceValue"> = async ([headerHash, serviceId, key], { db }) => {
  const hashOpaque: HeaderHash = Bytes.fromBlob(headerHash, HASH_SIZE).asOpaque();
  const state = db.states.getState(hashOpaque);

  if (state === null) {
    throw new RpcError(RpcErrorCode.Other, `State not found for block: ${hashOpaque.toString()}`);
  }

  const service = state.getService(tryAsServiceId(serviceId));
  if (service === null) {
    return null;
  }

  const storageValue = service.getStorage(Bytes.fromBlob(key, key.length).asOpaque());
  return storageValue === null ? null : storageValue.raw;
};

const stateRoot: Handler<"stateRoot"> = async ([headerHash], { db }) => {
  const hashOpaque: HeaderHash = Bytes.fromBlob(headerHash, HASH_SIZE).asOpaque();
  const root = db.blocks.getPostStateRoot(hashOpaque);

  if (root === null) {
    throw new RpcError(RpcErrorCode.BlockUnavailable, `Block unavailable: ${hashOpaque.toString()}`, hashOpaque.raw);
  }

  return root.raw;
};

const statistics: Handler<"statistics"> = async ([headerHash], { db, chainSpec }) => {
  const hashOpaque: HeaderHash = Bytes.fromBlob(headerHash, HASH_SIZE).asOpaque();
  const state = db.states.getState(hashOpaque);

  if (state === null) {
    throw new RpcError(RpcErrorCode.Other, `State not found for block: ${hashOpaque.toString()}`);
  }

  return Encoder.encodeObject(StatisticsData.Codec, state.statistics, chainSpec).raw;
};

function subscribeAtBlock<M extends SubscribableMethodName, Args extends unknown[], O>(
  method: M,
  outputSchema: z.ZodType<O>,
  handler: GenericHandler<[Uint8Array, ...Args], O>,
): GenericHandler<InputOf<M>, string> {
  return async (params, { subscription }) =>
    subscription.subscribe(
      method,
      async (p, context) => {
        const arr = p as [...Args, boolean];
        const finalized = arr[arr.length - 1] as boolean;
        const args = arr.slice(0, -1) as Args;
        const block = finalized ? await finalizedBlock([], context) : await bestBlock([], context);
        return handler([block.header_hash, ...args], context);
      },
      outputSchema,
      params,
    );
}

const subscribeBestBlock: Handler<"subscribeBestBlock"> = async (params, { subscription }) =>
  subscription.subscribe("subscribeBestBlock", bestBlock, validation.schemas.bestBlock.output, params);

const subscribeFinalizedBlock: Handler<"subscribeFinalizedBlock"> = async (params, { subscription }) =>
  subscription.subscribe("subscribeFinalizedBlock", finalizedBlock, validation.schemas.finalizedBlock.output, params);

const subscribeServiceData = subscribeAtBlock(
  "subscribeServiceData",
  validation.schemas.serviceData.output,
  serviceData,
);

const subscribeServicePreimage = subscribeAtBlock(
  "subscribeServicePreimage",
  validation.schemas.servicePreimage.output,
  servicePreimage,
);

const subscribeServiceRequest = subscribeAtBlock(
  "subscribeServiceRequest",
  validation.schemas.serviceRequest.output,
  serviceRequest,
);

const subscribeServiceValue = subscribeAtBlock(
  "subscribeServiceValue",
  validation.schemas.serviceValue.output,
  serviceValue,
);

const subscribeStatistics = subscribeAtBlock("subscribeStatistics", validation.schemas.statistics.output, statistics);

/**
 * Simulate package refinement.
 *
 * https://github.com/polkadot-fellows/JIPs/blob/772ce90bfc33f4e1de9de3bbe10c561753cc0d41/JIP-2.md#submitworkpackagecore-package-extrinsics
 */
const refineWorkPackage: Handler<"typeberry_refineWorkPackage"> = async (
  [coreIndexRaw, workPackageBytes, extrinsicsRaw],
  { db, chainSpec, blake2b },
) => {
  const coreIndex = tryAsCoreIndex(coreIndexRaw);
  const workPackageBlob = BytesBlob.blobFrom(workPackageBytes);
  const workPackage = Decoder.decodeObject(WorkPackage.Codec, workPackageBlob, chainSpec);
  const workPackageHash = blake2b.hashBytes(workPackageBlob).asOpaque();
  const workPackageAndHash = WithHash.new(workPackageHash, workPackage);

  logger.info`Refining work package ${workPackageHash} to core ${coreIndex} with ${workPackage.items.length} items`;

  const extrinsics = distributeExtrinsics(workPackage, extrinsicsRaw);
  // TODO [ToDr] Fetch imported segments from DA layer based on work items' importSegments
  const emptyImports: ImportedSegment[][] = workPackage.items.map(() => []);
  const imports = asKnownSize(emptyImports);

  const inCore = InCore.new(chainSpec, db.states, blake2b);
  const result = await inCore.refine(workPackageAndHash, coreIndex, imports, extrinsics);

  if (result.isError) {
    throw new RpcError(RpcErrorCode.Other, `Refine error: ${result.details()}`);
  }

  logger.info`Work package ${workPackageHash} refined successfully on core ${coreIndex}`;

  const report = Encoder.encodeObject(WorkReport.Codec, result.ok.report, chainSpec);
  const exports = BytesBlob.blobFromParts(result.ok.exports.flat().map((segment) => segment.raw));

  return {
    report: report.raw,
    exports: exports.raw,
  };
};

function distributeExtrinsics(
  workPackage: WorkPackage,
  extrinsicsRaw: Uint8Array[],
): ReturnType<typeof asKnownSize<WorkItemExtrinsic[], "for each work item">> {
  const result: WorkItemExtrinsic[][] = [];
  let extrinsicIndex = 0;

  for (const item of workPackage.items) {
    const itemExtrinsics: WorkItemExtrinsic[] = [];
    for (let i = 0; i < item.extrinsic.length; i++) {
      if (extrinsicIndex >= extrinsicsRaw.length) {
        throw new RpcError(
          RpcErrorCode.Other,
          `Not enough extrinsics provided. Expected at least ${extrinsicIndex + 1}, got ${extrinsicsRaw.length}`,
        );
      }
      itemExtrinsics.push(BytesBlob.blobFrom(extrinsicsRaw[extrinsicIndex]) as WorkItemExtrinsic);
      extrinsicIndex++;
    }
    result.push(itemExtrinsics);
  }

  return asKnownSize(result);
}

export const handlers: HandlerMap = {
  typeberry_refineWorkPackage: refineWorkPackage,
  beefyRoot: notImplemented,
  bestBlock,
  fetchSegments: notImplemented,
  fetchWorkPackageSegments: notImplemented,
  finalizedBlock,
  listServices,
  parameters,
  parent,
  serviceData,
  servicePreimage,
  serviceRequest,
  serviceValue,
  stateRoot,
  statistics,
  submitPreimage: notImplemented,
  submitWorkPackage: notImplemented,
  submitWorkPackageBundle: notImplemented,
  subscribeBestBlock,
  subscribeFinalizedBlock,
  subscribeServiceData,
  subscribeServicePreimage,
  subscribeServiceRequest,
  subscribeServiceValue,
  subscribeStatistics,
  subscribeSyncStatus: notImplemented,
  subscribeWorkPackageStatus: notImplemented,
  syncState: notImplemented,
  unsubscribeBestBlock: unsubscribe,
  unsubscribeFinalizedBlock: unsubscribe,
  unsubscribeServiceData: unsubscribe,
  unsubscribeServicePreimage: unsubscribe,
  unsubscribeServiceRequest: unsubscribe,
  unsubscribeServiceValue: unsubscribe,
  unsubscribeStatistics: unsubscribe,
  workPackageStatus: notImplemented,
  workReport: notImplemented,
};
