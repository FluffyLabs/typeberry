import { json } from "@typeberry/utils";

/** RPC server options. */
export class RpcOptions {
  static fromJson = json.object<{ port: number }, RpcOptions>(
    {
      port: "number",
    },
    RpcOptions.new,
  );

  static new({ port }: { port: number }) {
    return new RpcOptions(port);
  }

  private constructor(
    /** Port for the JSON-RPC WebSocket server. */
    public readonly port: number,
  ) {}
}
