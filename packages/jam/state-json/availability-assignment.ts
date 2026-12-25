import type { TimeSlot } from "@typeberry/block";
import type { WorkReport } from "@typeberry/block/work-report.js";
import { workReportFromJson } from "@typeberry/block-json";
import { AvailabilityAssignment } from "@typeberry/state";
import { json } from "@typeberry/utils";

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
