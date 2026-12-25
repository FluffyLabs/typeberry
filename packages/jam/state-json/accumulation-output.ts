import { fromJson } from "@typeberry/block-json";
import { AccumulationOutput } from "@typeberry/state/accumulation-output.js";
import { json } from "@typeberry/utils";

export const accumulationOutput = json.object<AccumulationOutput>(
  {
    serviceId: "number",
    output: fromJson.bytes32(),
  },
  ({ serviceId, output }) => AccumulationOutput.create({ serviceId, output }),
);
