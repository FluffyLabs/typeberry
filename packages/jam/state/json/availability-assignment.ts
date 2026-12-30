import type { TimeSlot } from "@typeberry/block";
import { workReportFromJson } from "@typeberry/block/json/index.js";
import type { WorkReport } from "@typeberry/block/work-report.js";
import { json } from "@typeberry/utils";
import { AvailabilityAssignment } from "../index.js";

export const availabilityAssignmentFromJson = json.object<JsonAvailabilityAssignment, AvailabilityAssignment>(
  {
    report: workReportFromJson,
    timeout: "number",
  },
  ({ report, timeout }) => {
    return AvailabilityAssignment.create({ workReport: report, timeout });
  },
);

type JsonAvailabilityAssignment = {
  report: WorkReport;
  timeout: TimeSlot;
};
