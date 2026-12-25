import { type ServiceGas, type ServiceId, tryAsCoreIndex, tryAsPerValidator, tryAsServiceGas } from "@typeberry/block";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { codec, Decoder, tryAsExactBytes } from "@typeberry/codec";
import { FixedSizeArray } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import { HASH_SIZE } from "@typeberry/hash";
import { tryAsU64 } from "@typeberry/numbers";
import { AUTHORIZATION_QUEUE_SIZE, tryAsPerCore, ValidatorData } from "@typeberry/state";
import { asOpaqueType, assertNever, lazyInspect, resultToString, safeAllocUint8Array } from "@typeberry/utils";
import {
  EjectError,
  NewServiceError,
  type PartialState,
  PreimageStatusKind,
  ProvidePreimageError,
  RequestPreimageError,
  TRANSFER_MEMO_BYTES,
  TransferError,
  UpdatePrivilegesError,
} from "../externalities/partial-state.js";
import { defineHostCall, type HostCallHandler, PvmExecution } from "../host-call-handler.js";
import { tryAsGas } from "../interface.js";
import { logger } from "../logger.js";
import { HostCallResult } from "./results.js";
import { clampU64ToU32, getServiceId, getServiceIdOrCurrent, readHash } from "./utils.js";

const IN_OUT_REG = 7;
const UPPER_BITS_SHIFT = 32n;

const serviceIdAndGasCodec = codec.object({
  serviceId: codec.u32.convert<ServiceId>(
    (i) => i,
    (o) => asOpaqueType(o),
  ),
  gas: codec.u64.convert<ServiceGas>(
    (i) => tryAsU64(i),
    (o) => tryAsServiceGas(o),
  ),
});

export const VALIDATOR_DATA_BYTES = tryAsExactBytes(ValidatorData.Codec.sizeHint);

export function blessHostCall(
  currentServiceId: ServiceId,
  partialState: PartialState,
  chainSpec: ChainSpec,
): HostCallHandler {
  return defineHostCall("Bless", 14, currentServiceId, [7, 8, 9, 10, 11, 12], (_gas, regs, memory) => {
    const manager = getServiceId(regs.get(IN_OUT_REG));
    const assignersPtr = regs.get(8);
    const delegator = getServiceId(regs.get(9));
    const registrar = getServiceId(regs.get(10));
    const sourceStart = regs.get(11);
    const numberOfItems = regs.get(12);

    const autoAccumulate = new Map<ServiceId, ServiceGas>();
    const itemBuf = safeAllocUint8Array(tryAsExactBytes(serviceIdAndGasCodec.sizeHint));
    const decoder = Decoder.fromBlob(itemBuf);
    let memIndex = sourceStart;
    for (let i = 0n; i < numberOfItems; i += 1n) {
      decoder.resetTo(0);
      if (memory.loadInto(itemBuf, memIndex).isError) {
        logger.trace`[${currentServiceId}] BLESS(m: ${manager}, v: ${delegator}, r: ${registrar}) <- PANIC`;
        return PvmExecution.Panic;
      }
      const { serviceId, gas } = decoder.object(serviceIdAndGasCodec);
      autoAccumulate.set(serviceId, gas);
      memIndex = tryAsU64(memIndex + tryAsU64(decoder.bytesRead()));
    }

    const res = safeAllocUint8Array(tryAsExactBytes(codec.u32.sizeHint) * chainSpec.coresCount);
    if (memory.loadInto(res, assignersPtr).isError) {
      logger.trace`[${currentServiceId}] BLESS(m: ${manager}, v: ${delegator}, r: ${registrar}, ${lazyInspect(autoAccumulate)}) <- PANIC`;
      return PvmExecution.Panic;
    }
    const assigners = tryAsPerCore(
      Decoder.fromBlob(res).sequenceFixLen(codec.u32.asOpaque<ServiceId>(), chainSpec.coresCount),
      chainSpec,
    );

    const updateResult = partialState.updatePrivilegedServices(
      manager,
      assigners,
      delegator,
      registrar,
      autoAccumulate,
    );
    if (updateResult.isOk) {
      regs.set(IN_OUT_REG, HostCallResult.OK);
      return undefined;
    }
    if (updateResult.error === UpdatePrivilegesError.UnprivilegedService) {
      regs.set(IN_OUT_REG, HostCallResult.HUH);
      return undefined;
    }
    if (updateResult.error === UpdatePrivilegesError.InvalidServiceId) {
      regs.set(IN_OUT_REG, HostCallResult.WHO);
      return undefined;
    }
    assertNever(updateResult.error);
  });
}

export function assignHostCall(
  currentServiceId: ServiceId,
  partialState: PartialState,
  chainSpec: ChainSpec,
): HostCallHandler {
  return defineHostCall("Assign", 15, currentServiceId, [7, 8], (_gas, regs, memory) => {
    const maybeCoreIndex = regs.get(IN_OUT_REG);
    const assigners = getServiceId(regs.get(9));
    const res = safeAllocUint8Array(HASH_SIZE * AUTHORIZATION_QUEUE_SIZE);
    if (memory.loadInto(res, regs.get(8)).isError) {
      logger.trace`[${currentServiceId}] ASSIGN() <- PANIC`;
      return PvmExecution.Panic;
    }
    if (maybeCoreIndex >= chainSpec.coresCount) {
      regs.set(IN_OUT_REG, HostCallResult.CORE);
      return undefined;
    }
    const coreIndex = tryAsCoreIndex(Number(maybeCoreIndex));
    const authQueue = Decoder.fromBlob(res).sequenceFixLen(codec.bytes(HASH_SIZE).asOpaque(), AUTHORIZATION_QUEUE_SIZE);
    const fixedSizeAuthQueue = FixedSizeArray.new(authQueue, AUTHORIZATION_QUEUE_SIZE);
    const result = partialState.updateAuthorizationQueue(coreIndex, fixedSizeAuthQueue, assigners);
    if (result.isOk) {
      regs.set(IN_OUT_REG, HostCallResult.OK);
      return undefined;
    }
    if (result.error === UpdatePrivilegesError.UnprivilegedService) {
      regs.set(IN_OUT_REG, HostCallResult.HUH);
      return undefined;
    }
    if (result.error === UpdatePrivilegesError.InvalidServiceId) {
      regs.set(IN_OUT_REG, HostCallResult.WHO);
      return undefined;
    }
    assertNever(result.error);
  });
}

export function designateHostCall(
  currentServiceId: ServiceId,
  partialState: PartialState,
  chainSpec: ChainSpec,
): HostCallHandler {
  return defineHostCall("Designate", 16, currentServiceId, [7], (_gas, regs, memory) => {
    const res = safeAllocUint8Array(VALIDATOR_DATA_BYTES * chainSpec.validatorsCount);
    if (memory.loadInto(res, regs.get(IN_OUT_REG)).isError) {
      logger.trace`[${currentServiceId}] DESIGNATE() <- PANIC`;
      return PvmExecution.Panic;
    }
    const validatorsData = Decoder.fromBlob(res).sequenceFixLen(ValidatorData.Codec, chainSpec.validatorsCount);
    const result = partialState.updateValidatorsData(tryAsPerValidator(validatorsData, chainSpec));
    regs.set(IN_OUT_REG, result.isError ? HostCallResult.HUH : HostCallResult.OK);
    return undefined;
  });
}

export function checkpointHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Checkpoint", 17, currentServiceId, [7], (gas, regs) => {
    regs.set(IN_OUT_REG, tryAsU64(gas.get()));
    partialState.checkpoint();
    logger.trace`[${currentServiceId}] CHECKPOINT()`;
    return undefined;
  });
}

export function newServiceHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("New", 18, currentServiceId, [7, 8, 9, 10, 11, 12], (_gas, regs, memory) => {
    const codeHash = readHash(memory, regs.get(IN_OUT_REG));
    if (codeHash === null) {
      return PvmExecution.Panic;
    }
    const assignedId = partialState.newService(
      codeHash.asOpaque(),
      regs.get(8),
      tryAsServiceGas(regs.get(9)),
      tryAsServiceGas(regs.get(10)),
      regs.get(11),
      regs.get(12),
    );
    logger.trace`[${currentServiceId}] NEW(${codeHash}) <- ${resultToString(assignedId)}`;
    if (assignedId.isOk) {
      regs.set(IN_OUT_REG, tryAsU64(assignedId.ok));
      return undefined;
    }
    if (assignedId.error === NewServiceError.InsufficientFunds) {
      regs.set(IN_OUT_REG, HostCallResult.CASH);
      return undefined;
    }
    if (assignedId.error === NewServiceError.UnprivilegedService) {
      regs.set(IN_OUT_REG, HostCallResult.HUH);
      return undefined;
    }
    if (assignedId.error === NewServiceError.RegistrarServiceIdAlreadyTaken) {
      regs.set(IN_OUT_REG, HostCallResult.FULL);
      return undefined;
    }
    assertNever(assignedId.error);
  });
}

export function upgradeHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Upgrade", 19, currentServiceId, [7, 8, 9], (_gas, regs, memory) => {
    const codeHash = readHash(memory, regs.get(IN_OUT_REG));
    if (codeHash === null) {
      return PvmExecution.Panic;
    }
    partialState.upgradeService(codeHash.asOpaque(), regs.get(8), regs.get(9));
    regs.set(IN_OUT_REG, HostCallResult.OK);
    return undefined;
  });
}

export function transferHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Transfer", 20, currentServiceId, [7, 8, 9, 10], (gas, regs, memory) => {
    const destination = getServiceId(regs.get(IN_OUT_REG));
    const amount = regs.get(8);
    const transferGasFee = tryAsServiceGas(regs.get(9));
    const memo = Bytes.zero(TRANSFER_MEMO_BYTES);
    if (memory.loadInto(memo.raw, regs.get(10)).isError) {
      return PvmExecution.Panic;
    }
    const transferResult = partialState.transfer(destination, amount, transferGasFee, memo);
    logger.trace`[${currentServiceId}] TRANSFER(${destination}, ${amount}, ${transferGasFee}) <- ${resultToString(transferResult)}`;
    if (transferResult.isOk) {
      if (gas.sub(tryAsGas(transferGasFee))) {
        return PvmExecution.OOG;
      }
      regs.set(IN_OUT_REG, HostCallResult.OK);
      return undefined;
    }
    if (transferResult.error === TransferError.DestinationNotFound) {
      regs.set(IN_OUT_REG, HostCallResult.WHO);
      return undefined;
    }
    if (transferResult.error === TransferError.GasTooLow) {
      regs.set(IN_OUT_REG, HostCallResult.LOW);
      return undefined;
    }
    if (transferResult.error === TransferError.BalanceBelowThreshold) {
      regs.set(IN_OUT_REG, HostCallResult.CASH);
      return undefined;
    }
    assertNever(transferResult.error);
  });
}

export function ejectHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Eject", 21, currentServiceId, [7, 8], (_gas, regs, memory) => {
    const serviceId = getServiceId(regs.get(IN_OUT_REG));
    const previousCodeHash = readHash(memory, regs.get(8));
    if (previousCodeHash === null) {
      return PvmExecution.Panic;
    }
    if (serviceId === currentServiceId) {
      regs.set(IN_OUT_REG, HostCallResult.WHO);
      return undefined;
    }
    const result = partialState.eject(serviceId, previousCodeHash.asOpaque());
    if (result.isOk) {
      regs.set(IN_OUT_REG, HostCallResult.OK);
      return undefined;
    }
    if (result.error === EjectError.InvalidService) {
      regs.set(IN_OUT_REG, HostCallResult.WHO);
      return undefined;
    }
    if (result.error === EjectError.InvalidPreimage) {
      regs.set(IN_OUT_REG, HostCallResult.HUH);
      return undefined;
    }
    assertNever(result.error);
  });
}

export function queryHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Query", 22, currentServiceId, [7, 8], (_gas, regs, memory) => {
    const hash = readHash(memory, regs.get(7));
    if (hash === null) {
      return PvmExecution.Panic;
    }
    const result = partialState.checkPreimageStatus(hash.asOpaque(), regs.get(8));
    const zero = tryAsU64(0n);
    if (result === null) {
      regs.set(7, HostCallResult.NONE);
      regs.set(8, zero);
      return undefined;
    }
    switch (result.status) {
      case PreimageStatusKind.Requested:
        regs.set(7, zero);
        regs.set(8, zero);
        return undefined;
      case PreimageStatusKind.Available:
        regs.set(7, tryAsU64((BigInt(result.data[0]) << UPPER_BITS_SHIFT) + 1n));
        regs.set(8, zero);
        return undefined;
      case PreimageStatusKind.Unavailable:
        regs.set(7, tryAsU64((BigInt(result.data[0]) << UPPER_BITS_SHIFT) + 2n));
        regs.set(8, tryAsU64(result.data[1]));
        return undefined;
      case PreimageStatusKind.Reavailable:
        regs.set(7, tryAsU64((BigInt(result.data[0]) << UPPER_BITS_SHIFT) + 3n));
        regs.set(8, tryAsU64((BigInt(result.data[2]) << UPPER_BITS_SHIFT) + BigInt(result.data[1])));
        return undefined;
    }
  });
}

export function solicitHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Solicit", 23, currentServiceId, [7, 8], (_gas, regs, memory) => {
    const hash = readHash(memory, regs.get(IN_OUT_REG));
    if (hash === null) {
      return PvmExecution.Panic;
    }
    const result = partialState.requestPreimage(hash.asOpaque(), regs.get(8));
    if (result.isOk) {
      regs.set(IN_OUT_REG, HostCallResult.OK);
      return undefined;
    }
    if (
      result.error === RequestPreimageError.AlreadyAvailable ||
      result.error === RequestPreimageError.AlreadyRequested
    ) {
      regs.set(IN_OUT_REG, HostCallResult.HUH);
      return undefined;
    }
    if (result.error === RequestPreimageError.InsufficientFunds) {
      regs.set(IN_OUT_REG, HostCallResult.FULL);
      return undefined;
    }
    assertNever(result.error);
  });
}

export function forgetHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Forget", 24, currentServiceId, [7, 8], (_gas, regs, memory) => {
    const hash = readHash(memory, regs.get(IN_OUT_REG));
    if (hash === null) {
      return PvmExecution.Panic;
    }
    const result = partialState.forgetPreimage(hash.asOpaque(), regs.get(8));
    regs.set(IN_OUT_REG, result.isOk ? HostCallResult.OK : HostCallResult.HUH);
    return undefined;
  });
}

export function yieldHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Yield", 25, currentServiceId, [7], (_gas, regs, memory) => {
    const hash = readHash(memory, regs.get(IN_OUT_REG));
    if (hash === null) {
      return PvmExecution.Panic;
    }
    partialState.yield(hash);
    regs.set(IN_OUT_REG, HostCallResult.OK);
    return undefined;
  });
}

export function provideHostCall(currentServiceId: ServiceId, partialState: PartialState): HostCallHandler {
  return defineHostCall("Provide", 26, currentServiceId, [7, 8, 9], (_gas, regs, memory) => {
    const serviceId = getServiceIdOrCurrent(IN_OUT_REG, regs, currentServiceId);
    const preimage = BytesBlob.blobFrom(safeAllocUint8Array(clampU64ToU32(regs.get(9))));
    if (memory.loadInto(preimage.raw, regs.get(8)).isError) {
      return PvmExecution.Panic;
    }
    const result = partialState.providePreimage(serviceId, preimage);
    if (result.isOk) {
      regs.set(IN_OUT_REG, HostCallResult.OK);
      return undefined;
    }
    if (result.error === ProvidePreimageError.ServiceNotFound) {
      regs.set(IN_OUT_REG, HostCallResult.WHO);
      return undefined;
    }
    if (
      result.error === ProvidePreimageError.WasNotRequested ||
      result.error === ProvidePreimageError.AlreadyProvided
    ) {
      regs.set(IN_OUT_REG, HostCallResult.HUH);
      return undefined;
    }
    assertNever(result.error);
  });
}

export function prepareAccumulateHandlers(
  serviceId: ServiceId,
  partialState: PartialState,
  chainSpec: ChainSpec,
): HostCallHandler[] {
  return [
    blessHostCall(serviceId, partialState, chainSpec),
    assignHostCall(serviceId, partialState, chainSpec),
    designateHostCall(serviceId, partialState, chainSpec),
    checkpointHostCall(serviceId, partialState),
    newServiceHostCall(serviceId, partialState),
    upgradeHostCall(serviceId, partialState),
    transferHostCall(serviceId, partialState),
    ejectHostCall(serviceId, partialState),
    queryHostCall(serviceId, partialState),
    solicitHostCall(serviceId, partialState),
    forgetHostCall(serviceId, partialState),
    yieldHostCall(serviceId, partialState),
    provideHostCall(serviceId, partialState),
  ];
}
