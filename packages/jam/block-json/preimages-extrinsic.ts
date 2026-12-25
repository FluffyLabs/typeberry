import { Preimage } from "@typeberry/block/preimage.js";
import { BytesBlob } from "@typeberry/bytes";
import { json } from "@typeberry/utils";

const preimageFromJson = json.object<Preimage>(
  {
    requester: "number",
    blob: json.fromString(BytesBlob.parseBlob),
  },
  ({ requester, blob }) => Preimage.create({ requester, blob }),
);

export const preimagesExtrinsicFromJson = json.array(preimageFromJson);
