import { fromJson, workReportFromJson } from "@typeberry/block-json";
import { NotYetAccumulatedReport } from "@typeberry/state/accumulation-queue.js";
import { json } from "@typeberry/utils";

export const notYetAccumulatedFromJson = json.object<NotYetAccumulatedReport>(
  {
    report: workReportFromJson,
    dependencies: json.array(fromJson.bytes32()),
  },
  ({ report, dependencies }) => NotYetAccumulatedReport.create({ report, dependencies }),
);
