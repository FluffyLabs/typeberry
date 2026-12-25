import { codecPerEpochBlock, type PerEpochBlock } from "@typeberry/block";
import type { WorkPackageHash } from "@typeberry/block/refine-context.js";
import { HashSet, type ImmutableHashSet } from "@typeberry/bytes";
import { codec, type DescribedBy, type SequenceView } from "@typeberry/codec";
import { HASH_SIZE } from "@typeberry/crypto";

export type RecentlyAccumulated = PerEpochBlock<ImmutableHashSet<WorkPackageHash>>;

export const recentlyAccumulatedCodec = codecPerEpochBlock<
  ImmutableHashSet<WorkPackageHash>,
  SequenceView<WorkPackageHash>
>(
  codec.sequenceVarLen(codec.bytes(HASH_SIZE).asOpaque<WorkPackageHash>()).convert(
    (x) => Array.from(x),
    (x) => HashSet.from(x),
  ),
);

export type RecentlyAccumulatedView = DescribedBy<typeof recentlyAccumulatedCodec.View>;
