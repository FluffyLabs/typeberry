import type { EntropyHash, ServiceId, TimeSlot } from "@typeberry/block";
import { codecFixedSizeArray } from "@typeberry/block/codec-utils.js";
import type { PreimageHash } from "@typeberry/block/preimage.js";
import { Bytes, BytesBlob, SortedArray } from "@typeberry/bytes";
import { codec, Descriptor } from "@typeberry/codec";
import { type Blake2b, HASH_SIZE } from "@typeberry/crypto";
import {
  accumulationQueueCodec,
  authPoolsCodec,
  authQueuesCodec,
  availabilityAssignmentsCodec,
  codecWithVersion,
  DisputesRecords,
  ENTROPY_ENTRIES,
  PrivilegedServices,
  RecentBlocks,
  ServiceAccountInfo,
  type State,
  StatisticsData,
  type StorageKey,
  validatorsDataCodec,
} from "@typeberry/state";
import { AccumulationOutput, accumulationOutputComparator } from "@typeberry/state/accumulation-output.js";
import { recentlyAccumulatedCodec } from "@typeberry/state/recently-accumulated.js";
import { SafroleData } from "@typeberry/state/safrole-data.js";
import type { U32 } from "@typeberry/utils";
import { type StateKey, StateKeyIdx, stateKeys } from "./keys.js";

export type StateCodec<T> = {
  key: StateKey;
  Codec: Descriptor<T>;
  extract: (s: State) => T;
};

/** Serialization for particular state entries. */
export namespace serialize {
  export const authPools: StateCodec<State["authPools"]> = {
    key: stateKeys.index(StateKeyIdx.Alpha),
    Codec: authPoolsCodec,
    extract: (s) => s.authPools,
  };

  export const authQueues: StateCodec<State["authQueues"]> = {
    key: stateKeys.index(StateKeyIdx.Phi),
    Codec: authQueuesCodec,
    extract: (s) => s.authQueues,
  };

  export const recentBlocks: StateCodec<RecentBlocks> = {
    key: stateKeys.index(StateKeyIdx.Beta),
    Codec: RecentBlocks.Codec,
    extract: (s) => s.recentBlocks,
  };

  export const safrole: StateCodec<SafroleData> = {
    key: stateKeys.index(StateKeyIdx.Gamma),
    Codec: SafroleData.Codec,
    extract: (s) =>
      SafroleData.create({
        nextValidatorData: s.nextValidatorData,
        epochRoot: s.epochRoot,
        sealingKeySeries: s.sealingKeySeries,
        ticketsAccumulator: s.ticketsAccumulator,
      }),
  };

  export const disputesRecords: StateCodec<DisputesRecords> = {
    key: stateKeys.index(StateKeyIdx.Psi),
    Codec: DisputesRecords.Codec,
    extract: (s) => s.disputesRecords,
  };

  export const entropy: StateCodec<State["entropy"]> = {
    key: stateKeys.index(StateKeyIdx.Eta),
    Codec: codecFixedSizeArray(codec.bytes(HASH_SIZE).asOpaque<EntropyHash>(), ENTROPY_ENTRIES),
    extract: (s) => s.entropy,
  };

  export const designatedValidators: StateCodec<State["designatedValidatorData"]> = {
    key: stateKeys.index(StateKeyIdx.Iota),
    Codec: validatorsDataCodec,
    extract: (s) => s.designatedValidatorData,
  };

  export const currentValidators: StateCodec<State["currentValidatorData"]> = {
    key: stateKeys.index(StateKeyIdx.Kappa),
    Codec: validatorsDataCodec,
    extract: (s) => s.currentValidatorData,
  };

  export const previousValidators: StateCodec<State["previousValidatorData"]> = {
    key: stateKeys.index(StateKeyIdx.Lambda),
    Codec: validatorsDataCodec,
    extract: (s) => s.previousValidatorData,
  };

  export const availabilityAssignment: StateCodec<State["availabilityAssignment"]> = {
    key: stateKeys.index(StateKeyIdx.Rho),
    Codec: availabilityAssignmentsCodec,
    extract: (s) => s.availabilityAssignment,
  };

  export const timeslot: StateCodec<State["timeslot"]> = {
    key: stateKeys.index(StateKeyIdx.Tau),
    Codec: codec.u32.asOpaque<TimeSlot>(),
    extract: (s) => s.timeslot,
  };

  export const privilegedServices: StateCodec<State["privilegedServices"]> = {
    key: stateKeys.index(StateKeyIdx.Chi),
    Codec: PrivilegedServices.Codec,
    extract: (s) => s.privilegedServices,
  };

  export const statistics: StateCodec<StatisticsData> = {
    key: stateKeys.index(StateKeyIdx.Pi),
    Codec: StatisticsData.Codec,
    extract: (s) => s.statistics,
  };

  export const accumulationQueue: StateCodec<State["accumulationQueue"]> = {
    key: stateKeys.index(StateKeyIdx.Omega),
    Codec: accumulationQueueCodec,
    extract: (s) => s.accumulationQueue,
  };

  export const recentlyAccumulated: StateCodec<State["recentlyAccumulated"]> = {
    key: stateKeys.index(StateKeyIdx.Xi),
    Codec: recentlyAccumulatedCodec,
    extract: (s) => s.recentlyAccumulated,
  };

  /** C(16): https://graypaper.fluffylabs.dev/#/38c4e62/3b46033b4603?v=0.7.0 */
  export const accumulationOutputLog: StateCodec<State["accumulationOutputLog"]> = {
    key: stateKeys.index(StateKeyIdx.Theta),
    Codec: codec.sequenceVarLen(AccumulationOutput.Codec).convert(
      (i) => i.array,
      (o) => SortedArray.fromSortedArray(accumulationOutputComparator, o),
    ),
    extract: (s) => s.accumulationOutputLog,
  };

  /** C(255, s): https://graypaper.fluffylabs.dev/#/ab2cdbd/3b7d033b7d03?v=0.7.2 */
  export const serviceData = (serviceId: ServiceId) => ({
    key: stateKeys.serviceInfo(serviceId),
    Codec: codecWithVersion(ServiceAccountInfo.Codec),
  });

  /** https://graypaper.fluffylabs.dev/#/ab2cdbd/3bac033bac03?v=0.7.2 */
  export const serviceStorage = (blake2b: Blake2b, serviceId: ServiceId, key: StorageKey) => ({
    key: stateKeys.serviceStorage(blake2b, serviceId, key),
    Codec: dumpCodec,
  });

  /** https://graypaper.fluffylabs.dev/#/ab2cdbd/3bc9033bc903?v=0.7.2 */
  export const servicePreimages = (blake2b: Blake2b, serviceId: ServiceId, hash: PreimageHash) => ({
    key: stateKeys.servicePreimage(blake2b, serviceId, hash),
    Codec: dumpCodec,
  });

  /** https://graypaper.fluffylabs.dev/#/ab2cdbd/3bea033b0904?v=0.7.2 */
  export const serviceLookupHistory = (blake2b: Blake2b, serviceId: ServiceId, hash: PreimageHash, len: U32) => ({
    key: stateKeys.serviceLookupHistory(blake2b, serviceId, hash, len),
    Codec: codec.readonlyArray(codec.sequenceVarLen(codec.u32)),
  });
}

/**
 * Just dump the entire terminal blob as-is.
 *
 * NOTE this is most likely NOT what you need! `dump` cannot
 * determine the boundary of the bytes, so it can only be used
 * as the last element of the codec and can't be used in sequences!
 */
export const dumpCodec = Descriptor.new<BytesBlob>(
  "Dump",
  { bytes: 64, isExact: false },
  (e, v) => e.bytes(Bytes.fromBlob(v.raw, v.raw.length)),
  (d) => BytesBlob.blobFrom(d.bytes(d.source.length - d.bytesRead()).raw),
);
