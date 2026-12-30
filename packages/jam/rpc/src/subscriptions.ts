import type WebSocket from "ws";
import type z from "zod";
import { JSON_RPC_VERSION } from "./schemas.js";
import {
  type GenericHandler,
  type JsonRpcSubscriptionNotification,
  RpcError,
  RpcErrorCode,
  type SubscribableMethodName,
  type Subscription,
  type SubscriptionHandlerApi,
  type SubscriptionId,
} from "./types.js";

const POLL_INTERVAL_MS = 1000;

type CallHandler = <I, O>(
  handler: GenericHandler<I, O>,
  validatedParams: I,
  outputSchema: z.ZodType<O>,
  ws: WebSocket,
) => Promise<unknown>;

type SocketSubscriptions = {
  ids: Set<SubscriptionId>;
  onClose: () => void;
};

export class SubscriptionManager {
  // biome-ignore lint/suspicious/noExplicitAny: subscriptions must accept generic handlers
  private readonly subscriptions = new Map<SubscriptionId, Subscription<any, any>>();
  private readonly lastResults = new Map<SubscriptionId, string>();
  private readonly socketSubs = new Map<WebSocket, SocketSubscriptions>();
  private readonly pollInterval: NodeJS.Timeout;
  private nextId = 0;

  static new(callHandler: CallHandler) {
    return new SubscriptionManager(callHandler);
  }

  private constructor(private readonly callHandler: CallHandler) {
    this.pollInterval = setInterval(() => this.pollSubscriptions(), POLL_INTERVAL_MS);
  }

  private async pollSubscriptions(): Promise<void> {
    for (const [subscriptionId, subscription] of this.subscriptions) {
      const lastResult = this.lastResults.get(subscriptionId);
      let notificationString: string;

      try {
        const result = await this.callHandler(
          subscription.handler,
          subscription.params,
          subscription.outputSchema,
          subscription.ws,
        );

        const notification: JsonRpcSubscriptionNotification = {
          jsonrpc: JSON_RPC_VERSION,
          method: subscription.method,
          params: { subscriptionId, result },
        };

        notificationString = JSON.stringify(notification);
      } catch (error) {
        const notification: JsonRpcSubscriptionNotification = {
          jsonrpc: JSON_RPC_VERSION,
          method: subscription.method,
          params: { subscriptionId, error: `${error}` },
        };

        notificationString = JSON.stringify(notification);
      }

      if (notificationString !== lastResult) {
        subscription.ws.send(notificationString);
        this.lastResults.set(subscriptionId, notificationString);
      }
    }
  }

  private subscribe<I, O>(
    ws: WebSocket,
    method: SubscribableMethodName,
    handler: GenericHandler<I, O>,
    outputSchema: z.ZodType<O>,
    params: I,
  ): SubscriptionId {
    const id = this.nextId++;
    const idHex = `0x${id.toString(16)}`;

    this.subscriptions.set(idHex, { ws, method, handler, outputSchema, params });

    let entry = this.socketSubs.get(ws);
    if (entry === undefined) {
      const ids = new Set<SubscriptionId>();
      const onClose = () => {
        for (const subId of ids) {
          this.subscriptions.delete(subId);
          this.lastResults.delete(subId);
        }
        this.socketSubs.delete(ws);
      };
      entry = { ids, onClose };
      this.socketSubs.set(ws, entry);
      ws.once("close", onClose);
    }
    entry.ids.add(idHex);

    return idHex;
  }

  private unsubscribe(ws: WebSocket, id: SubscriptionId): boolean {
    if (this.subscriptions.get(id)?.ws !== ws) {
      throw new RpcError(RpcErrorCode.Other, "Subscription not found.");
    }
    this.lastResults.delete(id);
    const removed = this.subscriptions.delete(id);
    const entry = this.socketSubs.get(ws);
    if (entry !== undefined) {
      entry.ids.delete(id);
      if (entry.ids.size === 0) {
        ws.off("close", entry.onClose);
        this.socketSubs.delete(ws);
      }
    }
    return removed;
  }

  getHandlerApi(ws: WebSocket): SubscriptionHandlerApi {
    return {
      subscribe: (method, handler, outputSchema, params) => this.subscribe(ws, method, handler, outputSchema, params),
      unsubscribe: (id) => this.unsubscribe(ws, id),
    };
  }

  destroy(): void {
    clearInterval(this.pollInterval);
    for (const [ws, entry] of this.socketSubs) {
      ws.off("close", entry.onClose);
    }
    this.socketSubs.clear();
    this.subscriptions.clear();
    this.lastResults.clear();
  }
}
