import assert from "node:assert";
import { describe, it } from "node:test";
import { BytesBlob } from "@typeberry/bytes";
import { acquireAnanas, releaseAnanas } from "./ananas.js";
import { Status, tryAsGas } from "./interface.js";

const SAMPLE_PROGRAM = BytesBlob.parseBlob(
  "0x0000213308013309012803009577ff51070c648ac8980864a928f3648733083309013200499352d500",
).raw;

describe("AnanasInterpreter pool", () => {
  it("keeps WASM memory bounded across repeated pooled executions", async () => {
    const pvm = await acquireAnanas();
    for (let i = 0; i < 200; i++) {
      pvm.resetGeneric(SAMPLE_PROGRAM, 0, tryAsGas(1000));
      pvm.runProgram();
      assert.strictEqual(pvm.getStatus(), Status.OOG);
    }
    const bytes = pvm.getWasmMemoryBytes();
    releaseAnanas(pvm);

    // With the GC runtime (`release-inline`), 200 runs stay well below 32 MiB
    // (the stub bump allocator leaked >200 MiB and eventually overflowed i32 refcounts past 2 GiB).
    assert.ok(bytes < 32 * 1024 * 1024, `Expected bounded WASM heap, got ${bytes} bytes`);
  });
});
