import { codecPerEpochBlock, type PerEpochBlock } from "@typeberry/block";
import type { WorkPackageHash } from "@typeberry/block/refine-context.js";
import { codec } from "@typeberry/codec";
import { HashSet, type ImmutableHashSet } from "@typeberry/collections";
import { HASH_SIZE } from "@typeberry/crypto";

export type RecentlyAccumulated = PerEpochBlock<ImmutableHashSet<WorkPackageHash>>;

export const recentlyAccumulatedCodec = codecPerEpochBlock<ImmutableHashSet<WorkPackageHash>>(
  codec.sequenceVarLen(codec.bytes(HASH_SIZE).asOpaque<WorkPackageHash>()).convert(
    (x) => Array.from(x),
    (x) => HashSet.from(x),
  ),
);
