import { fromJson } from "@typeberry/block/json/index.js";
import { json } from "@typeberry/utils";
import { AccumulationOutput } from "../accumulation-output.js";

export const accumulationOutput = json.object<AccumulationOutput>(
  {
    serviceId: "number",
    output: fromJson.bytes32(),
  },
  ({ serviceId, output }) => AccumulationOutput.create({ serviceId, output }),
);
