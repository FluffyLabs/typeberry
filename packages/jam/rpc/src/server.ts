import type { ChainSpec } from "@typeberry/config";
import type { Blake2b } from "@typeberry/crypto";
import type { BlocksDb, RootDb, SerializedStatesDb } from "@typeberry/database";
import { Logger } from "@typeberry/utils";
import type { WebSocket } from "ws";
import { WebSocketServer } from "ws";
import type z from "zod";
import { handlers as defaultHandlers } from "./handlers.js";
import { JSON_RPC_VERSION, validation } from "./schemas.js";
import { SubscriptionManager } from "./subscriptions.js";
import {
  type DatabaseContext,
  type GenericHandler,
  type Handler,
  type HandlerContext,
  type HandlerMap,
  type InputOf,
  type JsonRpcErrorResponse,
  type JsonRpcId,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type JsonRpcResult,
  type MethodName,
  RpcError,
  type SchemaMap,
} from "./types.js";

const PING_INTERVAL_MS = 30000;

function createErrorResponse(error: RpcError, id: JsonRpcId): JsonRpcErrorResponse {
  return {
    jsonrpc: JSON_RPC_VERSION,
    error: {
      code: error.code,
      message: error.message,
      data: error.data,
    },
    id,
  };
}

function createParamsParseErrorMessage(error: z.ZodError): string {
  return `Invalid params:\n${error.issues.map((issue) => `[${issue.path.join(".")}] ${issue.message}`).join(",\n")}`;
}

export class RpcServer {
  private readonly wss: WebSocketServer;
  private readonly blocks: BlocksDb;
  private readonly states: SerializedStatesDb;
  private readonly subscriptionManager: SubscriptionManager;
  private readonly logger: Logger;

  static new(
    port: number,
    rootDb: RootDb<BlocksDb, SerializedStatesDb>,
    chainSpec: ChainSpec,
    blake2b: Blake2b,
    handlers: HandlerMap = defaultHandlers,
    schemas: SchemaMap = validation.schemas,
    ownsDb = true,
  ) {
    return new RpcServer(port, rootDb, chainSpec, blake2b, handlers, schemas, ownsDb);
  }

  private constructor(
    port: number,
    private readonly rootDb: RootDb<BlocksDb, SerializedStatesDb>,
    private readonly chainSpec: ChainSpec,
    private readonly blake2b: Blake2b,
    private readonly handlers: HandlerMap,
    private readonly schemas: SchemaMap,
    private readonly ownsDb: boolean,
  ) {
    this.logger = Logger.new(import.meta.filename, "rpc");

    this.blocks = this.rootDb.getBlocksDb();
    this.states = this.rootDb.getStatesDb();

    this.wss = new WebSocketServer({ port });
    this.setupWebSocket();

    this.subscriptionManager = SubscriptionManager.new(this.callHandler.bind(this));
  }

  private setupWebSocket(): void {
    this.wss.on("error", (error) => {
      this.logger.error`Server error: ${error}`;
    });

    this.wss.on("listening", () => {
      this.logger.info`Server listening on port ${this.wss.options.port}`;
    });

    this.wss.on("connection", (ws: WebSocket) => {
      let isAlive = true;

      ws.on("pong", () => {
        isAlive = true;
      });

      const pingInterval = setInterval(() => {
        if (!isAlive) {
          ws.terminate();
        }
        isAlive = false;
        ws.ping();
        this.logger.info`Pinging client`;
      }, PING_INTERVAL_MS);

      ws.on("close", () => {
        clearInterval(pingInterval);
      });

      ws.on("message", async (data: string) => {
        let rawRequest: unknown;
        try {
          rawRequest = JSON.parse(data);
        } catch {
          ws.send(JSON.stringify(createErrorResponse(new RpcError(-32700, "Parse error"), null)));
          return;
        }

        if (Array.isArray(rawRequest)) {
          if (rawRequest.length === 0) {
            ws.send(JSON.stringify(createErrorResponse(new RpcError(-32600, "Array must contain requests."), null)));
            return;
          }

          const responses = (
            await Promise.all(rawRequest.map((request: unknown) => this.handleRequest(request, ws)))
          ).filter((response) => response !== null);

          if (responses.length > 0) {
            ws.send(JSON.stringify(responses));
          }

          return;
        }

        const response = await this.handleRequest(rawRequest, ws);
        if (response !== null) {
          ws.send(JSON.stringify(response));
        }
      });
    });
  }

  private async handleRequest(request: unknown, ws: WebSocket): Promise<JsonRpcResponse | null> {
    const requestParseResult = validation.jsonRpcRequest.safeParse(request);
    if (requestParseResult.success === true) {
      try {
        return {
          jsonrpc: JSON_RPC_VERSION,
          result: await this.fulfillRequest(requestParseResult.data, ws),
          id: requestParseResult.data.id,
        };
      } catch (error) {
        const rpcError =
          error instanceof RpcError
            ? error
            : new RpcError(-32603, error instanceof Error ? error.message : "Internal error");
        return createErrorResponse(rpcError, requestParseResult.data.id);
      }
    }

    const notificationParseResult = validation.jsonRpcNotification.safeParse(request);
    if (notificationParseResult.success === true) {
      try {
        await this.fulfillRequest(notificationParseResult.data, ws);
      } catch (error) {
        const msg = error instanceof Error ? error.message : "Unknown error";
        this.logger.error`Notification ${JSON.stringify(notificationParseResult.data)} caused an error: ${msg}`;
      }

      return null;
    }

    return createErrorResponse(new RpcError(-32600, `Invalid request: ${JSON.stringify(request)}`), null);
  }

  private async fulfillRequest(request: JsonRpcRequest | JsonRpcNotification, ws: WebSocket): Promise<JsonRpcResult> {
    const { method, params } = request;

    if (!(method in this.schemas)) {
      throw new RpcError(-32601, `Method not found: ${method}`);
    }
    const methodName = method as MethodName;
    const handler = this.handlers[methodName] as Handler<MethodName>;
    const validatedParams = this.validateCall(methodName, params ?? []);
    return this.callHandler(handler, validatedParams, this.schemas[methodName].output, ws);
  }

  private validateCall<M extends MethodName>(method: M, params: unknown): InputOf<M> {
    const { input } = this.schemas[method];
    const parseResult = input.safeParse(params);
    if (parseResult.error !== undefined) {
      throw new RpcError(-32602, createParamsParseErrorMessage(parseResult.error));
    }
    return parseResult.data as InputOf<M>;
  }

  async callHandler<I, O>(
    handler: GenericHandler<I, O>,
    validatedParams: I,
    outputSchema: z.ZodType<O>,
    ws: WebSocket,
  ): Promise<unknown> {
    const db: DatabaseContext = {
      blocks: this.blocks,
      states: this.states,
    };

    const context: HandlerContext = {
      db,
      chainSpec: this.chainSpec,
      blake2b: this.blake2b,
      subscription: this.subscriptionManager.getHandlerApi(ws),
    };

    return outputSchema.encode(await handler(validatedParams, context));
  }

  getLogger(): Logger {
    return this.logger;
  }

  // for testing only
  getHandlers(): HandlerMap {
    return this.handlers;
  }

  async close(): Promise<void> {
    this.logger.info`Cleaning up...`;
    await new Promise<void>((resolve) => {
      for (const ws of this.wss.clients) {
        ws.terminate();
      }
      this.wss.close(() => resolve());
    });
    this.subscriptionManager.destroy();
    if (this.ownsDb) {
      await this.rootDb.close();
    }
  }
}
