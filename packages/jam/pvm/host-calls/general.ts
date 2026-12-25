import { type ServiceId, tryAsServiceGas, tryAsServiceId, tryAsTimeSlot } from "@typeberry/block";
import { BytesBlob } from "@typeberry/bytes";
import { codec, Encoder } from "@typeberry/codec";
import { type Blake2bHash, HASH_SIZE } from "@typeberry/hash";
import { tryAsU64, type U32, type U64 } from "@typeberry/numbers";
import { ServiceAccountInfo, type StorageKey } from "@typeberry/state";
import { asOpaqueType, type Result, resultToString, safeAllocUint8Array } from "@typeberry/utils";
import { defineHostCall, type HostCallHandler, PvmExecution } from "../host-call-handler.js";
import type { HostCallMemory } from "../host-call-memory.js";
import type { HostCallRegisters } from "../host-call-registers.js";
import type { IGasCounter } from "../interface.js";
import { logger } from "../logger.js";
import { HostCallResult } from "./results.js";
import { CURRENT_SERVICE_ID, clampU64ToU32, getServiceIdOrCurrent, readHash, writeSliceToMemory } from "./utils.js";

const decoder = new TextDecoder("utf8");
const IN_OUT_REG = 7;

export interface AccountsInfo {
  getServiceInfo(serviceId: ServiceId | null): ServiceAccountInfo | null;
}

export interface AccountsLookup {
  lookup(serviceId: ServiceId | null, hash: Blake2bHash): BytesBlob | null;
}

export interface AccountsRead {
  read(serviceId: ServiceId | null, rawKey: BytesBlob): BytesBlob | null;
}

export interface AccountsWrite {
  write(rawKey: BytesBlob, data: BytesBlob | null): Result<number | null, "full">;
}

export enum FetchContext {
  IsAuthorized = "isAuthorized",
  Refine = "refine",
  Accumulate = "accumulate",
}

interface IWorkPackageFetch {
  constants(): BytesBlob;
  workPackage(): BytesBlob;
  authConfiguration(): BytesBlob;
  authToken(): BytesBlob;
  refineContext(): BytesBlob;
  allWorkItems(): BytesBlob;
  oneWorkItem(workItem: U64): BytesBlob | null;
  workItemPayload(workItem: U64): BytesBlob | null;
}

export interface IIsAuthorizedFetch extends IWorkPackageFetch {
  readonly context: FetchContext.IsAuthorized;
}

export interface IRefineFetch extends IWorkPackageFetch {
  readonly context: FetchContext.Refine;
  entropy(): BytesBlob;
  authorizerTrace(): BytesBlob;
  workItemExtrinsic(workItem: U64 | null, index: U64): BytesBlob | null;
  workItemImport(workItem: U64 | null, index: U64): BytesBlob | null;
}

export interface IAccumulateFetch {
  readonly context: FetchContext.Accumulate;
  constants(): BytesBlob;
  entropy(): BytesBlob;
  allTransfersAndOperands(): BytesBlob | null;
  oneTransferOrOperand(index: U64): BytesBlob | null;
}

export type IFetchExternalities = IIsAuthorizedFetch | IRefineFetch | IAccumulateFetch;

export enum FetchKind {
  Constants = 0,
  Entropy = 1,
  AuthorizerTrace = 2,
  OtherWorkItemExtrinsics = 3,
  MyExtrinsics = 4,
  OtherWorkItemImports = 5,
  MyImports = 6,
  WorkPackage = 7,
  AuthConfiguration = 8,
  AuthToken = 9,
  RefineContext = 10,
  AllWorkItems = 11,
  OneWorkItem = 12,
  WorkItemPayload = 13,
  AllTransfersAndOperands = 14,
  OneTransferOrOperand = 15,
}

export const codecServiceAccountInfoWithThresholdBalance = codec.object(
  {
    codeHash: codec.bytes(HASH_SIZE),
    balance: codec.u64,
    thresholdBalance: codec.u64,
    accumulateMinGas: codec.u64.convert((i) => i, tryAsServiceGas),
    onTransferMinGas: codec.u64.convert((i) => i, tryAsServiceGas),
    storageUtilisationBytes: codec.u64,
    storageUtilisationCount: codec.u32,
    gratisStorage: codec.u64,
    created: codec.u32.convert((x) => x, tryAsTimeSlot),
    lastAccumulation: codec.u32.convert((x) => x, tryAsTimeSlot),
    parentService: codec.u32.convert((x) => x, tryAsServiceId),
  },
  "ServiceAccountInfoWithThresholdBalance",
);

function getFetchValue(ext: IFetchExternalities, kind: U32, regs: HostCallRegisters): BytesBlob | null {
  switch (kind) {
    case FetchKind.Constants:
      return ext.constants();
    case FetchKind.Entropy:
      return ext.context === FetchContext.IsAuthorized ? null : ext.entropy();
    case FetchKind.AuthorizerTrace:
      return ext.context === FetchContext.Refine ? ext.authorizerTrace() : null;
    case FetchKind.OtherWorkItemExtrinsics:
      return ext.context === FetchContext.Refine ? ext.workItemExtrinsic(regs.get(11), regs.get(12)) : null;
    case FetchKind.MyExtrinsics:
      return ext.context === FetchContext.Refine ? ext.workItemExtrinsic(null, regs.get(11)) : null;
    case FetchKind.OtherWorkItemImports:
      return ext.context === FetchContext.Refine ? ext.workItemImport(regs.get(11), regs.get(12)) : null;
    case FetchKind.MyImports:
      return ext.context === FetchContext.Refine ? ext.workItemImport(null, regs.get(11)) : null;
    case FetchKind.WorkPackage:
      return ext.context === FetchContext.Accumulate ? null : ext.workPackage();
    case FetchKind.AuthConfiguration:
      return ext.context === FetchContext.Accumulate ? null : ext.authConfiguration();
    case FetchKind.AuthToken:
      return ext.context === FetchContext.Accumulate ? null : ext.authToken();
    case FetchKind.RefineContext:
      return ext.context === FetchContext.Accumulate ? null : ext.refineContext();
    case FetchKind.AllWorkItems:
      return ext.context === FetchContext.Accumulate ? null : ext.allWorkItems();
    case FetchKind.OneWorkItem:
      return ext.context === FetchContext.Accumulate ? null : ext.oneWorkItem(regs.get(11));
    case FetchKind.WorkItemPayload:
      return ext.context === FetchContext.Accumulate ? null : ext.workItemPayload(regs.get(11));
    case FetchKind.AllTransfersAndOperands:
      return ext.context === FetchContext.Accumulate ? ext.allTransfersAndOperands() : null;
    case FetchKind.OneTransferOrOperand:
      return ext.context === FetchContext.Accumulate ? ext.oneTransferOrOperand(regs.get(11)) : null;
    default:
      return null;
  }
}

export function missingHostCall(): HostCallHandler {
  return defineHostCall("Missing", 2 ** 32 - 1, CURRENT_SERVICE_ID, [7], (_gas, regs) => {
    regs.set(7, HostCallResult.WHAT);
    return undefined;
  });
}

export function gasHostCall(currentServiceId: ServiceId): HostCallHandler {
  return defineHostCall("Gas", 0, currentServiceId, [7], (gas: IGasCounter, regs: HostCallRegisters) => {
    const gasValue = gas.get();
    logger.trace`[${currentServiceId}] GAS <- ${gasValue}`;
    regs.set(7, tryAsU64(gasValue));
    return undefined;
  });
}

export function fetchHostCall(currentServiceId: ServiceId, ext: IFetchExternalities): HostCallHandler {
  return defineHostCall("Fetch", 1, currentServiceId, [7, 8, 9, 10, 11, 12], (_gas, regs, memory) => {
    const kind = clampU64ToU32(regs.get(10));
    const value = getFetchValue(ext, kind, regs);
    const res = writeSliceToMemory(regs, memory, IN_OUT_REG, regs.get(IN_OUT_REG), 8, 9, value?.raw ?? null);
    if (res === PvmExecution.Panic) {
      logger.trace`[${currentServiceId}] FETCH(${kind}) <- PANIC`;
      return PvmExecution.Panic;
    }
    logger.trace`[${currentServiceId}] FETCH(${kind}) <- ${value?.toStringTruncated()}`;
    logger.insane`[${currentServiceId}] FETCH(${kind}) <- ${value}`;
    return undefined;
  });
}

export function lookupHostCall(currentServiceId: ServiceId, account: AccountsLookup): HostCallHandler {
  return defineHostCall("Lookup", 2, currentServiceId, [7, 8, 9, 10, 11], (_gas, regs, memory) => {
    const serviceId = getServiceIdOrCurrent(IN_OUT_REG, regs, currentServiceId);
    const hash = readHash(memory, regs.get(8));
    if (hash === null) {
      logger.trace`[${currentServiceId}] LOOKUP(${serviceId}) <- PANIC`;
      return PvmExecution.Panic;
    }
    const preImage = account.lookup(serviceId, hash);
    logger.trace`[${currentServiceId}] LOOKUP(${serviceId}, ${hash}) <- ${preImage?.toStringTruncated() ?? "<missing>"}...`;
    logger.insane`[${currentServiceId}] LOOKUP(${serviceId}, ${hash}) <- ${preImage ?? "<missing>"}`;
    return writeSliceToMemory(regs, memory, IN_OUT_REG, regs.get(9), 10, 11, preImage?.raw ?? null);
  });
}

export function readHostCall(currentServiceId: ServiceId, account: AccountsRead): HostCallHandler {
  return defineHostCall("Read", 3, currentServiceId, [7, 8, 9, 10, 11, 12], (_gas, regs, memory) => {
    const serviceId = getServiceIdOrCurrent(IN_OUT_REG, regs, currentServiceId);
    const rawKey = BytesBlob.blobFrom(safeAllocUint8Array(clampU64ToU32(regs.get(9))));
    if (memory.loadInto(rawKey.raw, regs.get(8)).isError) {
      logger.trace`READ(${serviceId}, ${rawKey}) <- PANIC`;
      return PvmExecution.Panic;
    }
    const value = account.read(serviceId, rawKey);
    const res = writeSliceToMemory(regs, memory, IN_OUT_REG, regs.get(10), 11, 12, value?.raw ?? null);
    if (res === PvmExecution.Panic) {
      logger.trace`[${currentServiceId}] READ(${serviceId}, ${rawKey}) <- PANIC`;
      return PvmExecution.Panic;
    }
    if (value === null) {
      logger.trace`[${currentServiceId}] READ(${serviceId}, ${rawKey}) <- NONE`;
    } else {
      logger.trace`[${currentServiceId}] READ(${serviceId}, ${rawKey}) <- (${value.raw.length} bytes)`;
    }
    return undefined;
  });
}

export function writeHostCall(currentServiceId: ServiceId, account: AccountsWrite): HostCallHandler {
  return defineHostCall("Write", 4, currentServiceId, [7, 8, 9, 10], (_gas, regs, memory) => {
    const rawStorageKey = safeAllocUint8Array(clampU64ToU32(regs.get(8)));
    if (memory.loadInto(rawStorageKey, regs.get(IN_OUT_REG)).isError) {
      logger.trace`[${currentServiceId}] WRITE() <- PANIC`;
      return PvmExecution.Panic;
    }
    const storageKey: StorageKey = asOpaqueType(BytesBlob.blobFrom(rawStorageKey));
    const valueLength = regs.get(10);
    const value = safeAllocUint8Array(clampU64ToU32(valueLength));
    if (memory.loadInto(value, regs.get(9)).isError) {
      logger.trace`[${currentServiceId}] WRITE(${storageKey}) <- PANIC`;
      return PvmExecution.Panic;
    }
    const maybeValue = valueLength === 0n ? null : BytesBlob.blobFrom(value);
    const result = account.write(storageKey, maybeValue);
    logger.trace`[${currentServiceId}] WRITE(${storageKey}, ${maybeValue?.toStringTruncated() ?? "remove"}) <- ${resultToString(result)}`;
    logger.insane`[${currentServiceId}] WRITE(${storageKey}, ${maybeValue ?? "remove"}) <- ${resultToString(result)}`;
    regs.set(
      IN_OUT_REG,
      result.isError ? HostCallResult.FULL : result.ok === null ? HostCallResult.NONE : tryAsU64(result.ok),
    );
    return undefined;
  });
}

export function infoHostCall(currentServiceId: ServiceId, account: AccountsInfo): HostCallHandler {
  return defineHostCall("Info", 5, currentServiceId, [7, 8, 9, 10], (_gas, regs, memory) => {
    const serviceId = getServiceIdOrCurrent(IN_OUT_REG, regs, currentServiceId);
    const accountInfo = account.getServiceInfo(serviceId);
    const encodedInfo =
      accountInfo === null
        ? null
        : Encoder.encodeObject(codecServiceAccountInfoWithThresholdBalance, {
            ...accountInfo,
            thresholdBalance: ServiceAccountInfo.calculateThresholdBalance(
              accountInfo.storageUtilisationCount,
              accountInfo.storageUtilisationBytes,
              accountInfo.gratisStorage,
            ),
          }).raw;
    const res = writeSliceToMemory(regs, memory, IN_OUT_REG, regs.get(8), 9, 10, encodedInfo);
    if (res === PvmExecution.Panic) {
      logger.trace`[${currentServiceId}] INFO(${serviceId}) <- PANIC`;
      return PvmExecution.Panic;
    }
    logger.trace`[${currentServiceId}] INFO(${serviceId}) <- ${accountInfo === null ? "NONE" : `${encodedInfo?.length}B`}`;
    return undefined;
  });
}

enum LogLevels {
  ERROR = 0,
  WARNING = 1,
  INFO = 2,
  DEBUG = 3,
  NIT = 4,
  UNKNOWN = 5,
}

export function logHostCall(currentServiceId: ServiceId): HostCallHandler {
  return defineHostCall("Log", 100, currentServiceId, [], (_gas, regs: HostCallRegisters, memory: HostCallMemory) => {
    const lvl = regs.get(7);
    const targetStart = regs.get(8);
    const target = safeAllocUint8Array(clampU64ToU32(regs.get(9)));
    const message = safeAllocUint8Array(clampU64ToU32(regs.get(11)));
    if (targetStart !== 0n) {
      memory.loadInto(target, targetStart);
    }
    memory.loadInto(message, regs.get(10));
    const level = clampU64ToU32(lvl);
    logger.trace`[${currentServiceId}] LOG(${currentServiceId}, ${level < LogLevels.UNKNOWN ? LogLevels[level] : LogLevels[LogLevels.UNKNOWN]}(${lvl}), ${decoder.decode(target)}, ${decoder.decode(message)})`;
    regs.set(IN_OUT_REG, HostCallResult.WHAT);
    return undefined;
  });
}
