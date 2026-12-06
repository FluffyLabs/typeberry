import type { Descriptor, SequenceView } from "@typeberry/codec";
import { asKnownSize, type KnownSizeArray } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import type { Blake2bHash, OpaqueHash } from "@typeberry/hash";
import { tryAsU16, tryAsU32, tryAsU64, type U16, type U32, type U64 } from "@typeberry/numbers";
import { asOpaqueType, Compatibility, check, GpVersion, type Opaque } from "@typeberry/utils";
import { codecKnownSizeArray, codecWithContext } from "./codec-utils.js";

/**
 * Time slot index.
 *
 * "an index of a six-second timeslots from the JAM Common Era"
 *
 * https://graypaper.fluffylabs.dev/#/579bd12/0b46000b4a00
 */
export type TimeSlot = Opaque<U32, "TimeSlot[u32]">;
/** Attempt to convert a number into `TimeSlot`. */
export const tryAsTimeSlot = (v: number): TimeSlot => asOpaqueType(tryAsU32(v));

/** Index of the validator in current validators set. */
export type ValidatorIndex = Opaque<U16, "ValidatorIndex[u16]">;
/** Attempt to convert a number into `ValidatorIndex`. */
export const tryAsValidatorIndex = (v: number): ValidatorIndex => asOpaqueType(tryAsU16(v));

/** Unique service identifier. */
export type ServiceId = Opaque<U32, "ServiceId[u32]">;
/** Attempt to convert a number into `ServiceId`. */
export const tryAsServiceId = (v: number): ServiceId => asOpaqueType(tryAsU32(v));

/** Service gas - a measure of execution time/complexity. */
export type ServiceGas = Opaque<U64, "ServiceGas[u64]">;
export const tryAsServiceGas = (v: number | bigint): ServiceGas => asOpaqueType(tryAsU64(v));

/** Index of the core on which the execution of the work package is done. */
export type CoreIndex = Opaque<U16, "CoreIndex[u16]">;
/** Attempt to convert a number into `CoreIndex`. */
export const tryAsCoreIndex = (v: number): CoreIndex => asOpaqueType(tryAsU16(v));

/** `eta`: epoch randomness */
export type EntropyHash = Opaque<Blake2bHash, "EntropyHash">;

/** Hash of the merkle root of the state. */
export type StateRootHash = Opaque<OpaqueHash, "StateRootHash">;

/**
 * Index of an epoch.
 *
 * https://graypaper.fluffylabs.dev/#/579bd12/0b39000b3c00
 */
export type Epoch = Opaque<U32, "Epoch">;
/** Attempt to convert a number into `Epoch`. */
export const tryAsEpoch = (v: number): Epoch => asOpaqueType(tryAsU32(v));

/**
 * One entry of `T` per one validator.
 *
 * Since GP 0.8.0 the size of the validator set can change between epochs,
 * so the array has at most `validatorsCount` entries. Before that it was exactly `validatorsCount`.
 *
 * https://graypaper.fluffylabs.dev/#/b7044ad/0daa010daa01?v=0.8.1
 */
export type PerValidator<T> = KnownSizeArray<T, "ValidatorsCount">;
export function tryAsPerValidator<T>(array: T[], spec: ChainSpec): PerValidator<T> {
  if (Compatibility.isGreaterOrEqual(GpVersion.V0_8_0)) {
    check`
      ${array.length <= spec.validatorsCount}
      Invalid per-validator array length. Expected at most ${spec.validatorsCount}, got: ${array.length}
    `;
    return asKnownSize(array);
  }
  check`
    ${array.length === spec.validatorsCount}
    Invalid per-validator array length. Expected ${spec.validatorsCount}, got: ${array.length}
  `;
  return asKnownSize(array);
}

/**
 * Codec for a sequence of per-validator items.
 *
 * Since GP 0.8.0 the validator sequences are bounded (length-prefixed),
 * before that they were fixed-length.
 */
export const codecPerValidator = <T, V>(val: Descriptor<T, V>): Descriptor<PerValidator<T>, SequenceView<T, V>> =>
  codecWithContext((context) => {
    if (Compatibility.isGreaterOrEqual(GpVersion.V0_8_0)) {
      return codecKnownSizeArray(val, {
        minLength: 0,
        maxLength: context.validatorsCount,
        typicalLength: context.validatorsCount,
      });
    }
    return codecKnownSizeArray(val, {
      fixedLength: context.validatorsCount,
    });
  });

/** One entry of `T` per one block in epoch. */
export type PerEpochBlock<T> = KnownSizeArray<T, "EpochLength">;
export function tryAsPerEpochBlock<T>(array: T[], spec: ChainSpec): PerEpochBlock<T> {
  check`
    ${array.length === spec.epochLength}
    Invalid per-epoch-block array length. Expected ${spec.epochLength}, got: ${array.length}
  `;
  return asKnownSize(array);
}
export const codecPerEpochBlock = <T, V>(val: Descriptor<T, V>): Descriptor<PerEpochBlock<T>, SequenceView<T, V>> =>
  codecWithContext((context) => {
    return codecKnownSizeArray(val, { fixedLength: context.epochLength });
  });
