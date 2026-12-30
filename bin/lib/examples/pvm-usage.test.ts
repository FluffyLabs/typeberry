import assert from "node:assert";
import { describe, it } from "node:test";

describe("PVM Examples", () => {
  it("should demonstrate running a PVM program", async () => {
    // <!-- example:pvm-basic -->
    const { AnanasInterpreter, tryAsGas, Status } = await import("@typeberry/lib/pvm");
    const { BytesBlob } = await import("@typeberry/lib/bytes");

    // Load a PVM program from hex
    const programHex = "0x0000213308013309012803009577ff51070c648ac8980864a928f3648733083309013200499352d500";
    const program = BytesBlob.parseBlob(programHex);

    // Create Ananas interpreter and initialize with program
    const pvm = await AnanasInterpreter.new();
    pvm.resetGeneric(program.raw, 0, tryAsGas(1000));

    // Run the program
    pvm.runProgram();

    // Program executed until out of gas
    assert.equal(pvm.getStatus(), Status.OOG);
    assert.equal(pvm.getPC(), 12);
    // <!-- /example:pvm-basic -->
  });

  it("should demonstrate accessing PVM registers after execution", async () => {
    // <!-- example:pvm-registers -->
    const { AnanasInterpreter, HostCallRegisters, tryAsGas } = await import("@typeberry/lib/pvm");
    const { BytesBlob } = await import("@typeberry/lib/bytes");

    const programHex = "0x0000210408010409010503000277ff07070c528a08980852a905f3528704080409111300499352d500";
    const program = BytesBlob.parseBlob(programHex);

    const pvm = await AnanasInterpreter.new();
    pvm.resetGeneric(program.raw, 0, tryAsGas(1000));
    pvm.runProgram();

    // Access register values after execution
    const registers = HostCallRegisters.fromRaw(pvm.registers.getAllEncoded());
    const reg0 = registers.get(0);

    // Registers contain BigInt values
    assert.strictEqual(typeof reg0, "bigint");
    // <!-- /example:pvm-registers -->
  });
});
