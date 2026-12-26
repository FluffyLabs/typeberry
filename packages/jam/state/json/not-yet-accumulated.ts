import { fromJson, workReportFromJson } from "@typeberry/block/json/index.js";
import { json } from "@typeberry/utils";
import { NotYetAccumulatedReport } from "../accumulation-queue.js";

export const notYetAccumulatedFromJson = json.object<NotYetAccumulatedReport>(
  {
    report: workReportFromJson,
    dependencies: json.array(fromJson.bytes32()),
  },
  ({ report, dependencies }) => NotYetAccumulatedReport.create({ report, dependencies }),
);
