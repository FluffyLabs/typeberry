import { type HeaderHash, type StateRootHash, type TimeSlot, tryAsTimeSlot } from "@typeberry/block";
import { type BeefyHash, RefineContext, type WorkPackageHash } from "@typeberry/block/refine-context.js";
import { Bytes } from "@typeberry/bytes";
import { HASH_SIZE } from "@typeberry/hash";
import { json } from "@typeberry/json-parser";
import { fromJson } from "./common.js";

export const refineContextFromJson = json.object<JsonRefineContext, RefineContext>(
  {
    anchor: fromJson.bytes32(),
    anchor_slot: json.optional("number"),
    state_root: fromJson.bytes32(),
    beefy_root: fromJson.bytes32(),
    lookup_anchor: fromJson.bytes32(),
    lookup_anchor_slot: "number",
    lookup_anchor_state_root: json.optional(fromJson.bytes32()),
    prerequisites: json.array(fromJson.bytes32()),
  },
  ({
    anchor,
    anchor_slot,
    state_root,
    beefy_root,
    lookup_anchor,
    lookup_anchor_slot,
    lookup_anchor_state_root,
    prerequisites,
  }) =>
    RefineContext.create({
      anchor,
      anchorSlot: anchor_slot ?? tryAsTimeSlot(0),
      stateRoot: state_root,
      beefyRoot: beefy_root,
      lookupAnchor: lookup_anchor,
      lookupAnchorSlot: lookup_anchor_slot,
      lookupAnchorStateRoot: lookup_anchor_state_root ?? Bytes.zero(HASH_SIZE).asOpaque(),
      prerequisites,
    }),
);

type JsonRefineContext = {
  anchor: HeaderHash;
  anchor_slot?: TimeSlot;
  state_root: StateRootHash;
  beefy_root: BeefyHash;
  lookup_anchor: HeaderHash;
  lookup_anchor_slot: TimeSlot;
  lookup_anchor_state_root?: StateRootHash;
  prerequisites: WorkPackageHash[];
};
