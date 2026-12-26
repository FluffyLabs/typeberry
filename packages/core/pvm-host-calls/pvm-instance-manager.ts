import { PvmBackend } from "@typeberry/config";
import type { IPvmInterpreter } from "@typeberry/pvm-interface";
import { Interpreter } from "@typeberry/pvm-interpreter";
import { AnanasInterpreter } from "@typeberry/pvm-interpreter-ananas";
import { assertNever } from "@typeberry/utils";

type ResolveFn = (pvm: IPvmInterpreter) => void;

export class PvmInstanceManager {
  private waitingQueue: ResolveFn[] = [];

  private constructor(
    private readonly backend: PvmBackend,
    private readonly instances: IPvmInterpreter[],
  ) {}

  static async new(interpreter: PvmBackend): Promise<PvmInstanceManager> {
    const instances: IPvmInterpreter[] = [];
    switch (interpreter) {
      case PvmBackend.BuiltIn:
        instances.push(
          Interpreter.new({
            useSbrkGas: false,
          }),
        );
        break;
      case PvmBackend.Ananas:
        // Warm up the single shared WASM module once; each getInstance() creates a lightweight VM session.
        instances.push(await AnanasInterpreter.new());
        break;
      default:
        assertNever(interpreter);
    }
    return new PvmInstanceManager(interpreter, instances);
  }

  async getInstance(): Promise<IPvmInterpreter> {
    const instance = this.instances.pop();
    if (instance !== undefined) {
      return instance;
    }
    if (this.backend === PvmBackend.Ananas) {
      return AnanasInterpreter.new();
    }
    return new Promise((resolve) => {
      this.waitingQueue.push(resolve);
    });
  }

  releaseInstance(pvm: IPvmInterpreter) {
    const waiting = this.waitingQueue.shift();
    if (waiting !== undefined) {
      return waiting(pvm);
    }
    if (pvm instanceof AnanasInterpreter && this.instances.length >= 4) {
      pvm.dispose();
      return;
    }
    this.instances.push(pvm);
  }
}
