import { describe, it } from "node:test";
import { tryAsTimeSlot } from "@typeberry/block";
import { ReportGuarantee } from "@typeberry/block/guarantees.js";
import { tinyChainSpec } from "@typeberry/config";
import { asOpaqueType } from "@typeberry/utils";
import { deepEqual } from "@typeberry/utils/test.js";
import { ReportsError } from "./index.js";
import { guaranteesAsView, newCredential, newWorkReport } from "./test.utils.js";
import { verifyReportsOrder } from "./verify-order.js";

describe("Reports.verifyReportsOrder", () => {
  it("should reject out-of-order guarantees", async () => {
    const guarantees = guaranteesAsView(tinyChainSpec, [
      ReportGuarantee.create({
        slot: tryAsTimeSlot(5),
        report: newWorkReport({ core: 1 }),
        credentials: asOpaqueType([1, 2].map((x) => newCredential(x))),
      }),
      ReportGuarantee.create({
        slot: tryAsTimeSlot(5),
        report: newWorkReport({ core: 0 }),
        credentials: asOpaqueType([1, 2].map((x) => newCredential(x))),
      }),
    ]);

    const res = verifyReportsOrder(guarantees, tinyChainSpec);

    deepEqual(res, {
      isOk: false,
      isError: true,
      error: ReportsError.OutOfOrderGuarantee,
      details: () => "Core indices of work reports are not unique or in order. Got: 0, expected at least: 2",
    });
  });

  it("should reject invalid core index", async () => {
    const guarantees = guaranteesAsView(tinyChainSpec, [
      ReportGuarantee.create({
        slot: tryAsTimeSlot(5),
        report: newWorkReport({ core: 3 }),
        credentials: asOpaqueType([1, 2].map((x) => newCredential(x))),
      }),
    ]);

    const res = verifyReportsOrder(guarantees, tinyChainSpec);

    deepEqual(res, {
      isOk: false,
      isError: true,
      error: ReportsError.BadCoreIndex,
      details: () => "Invalid core index. Got: 3, max: 2",
    });
  });
});
