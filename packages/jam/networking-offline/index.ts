import type { Block, Epoch, Header, HeaderHash } from "@typeberry/block";
import { SignedTicket } from "@typeberry/block/tickets.js";
import { Bytes } from "@typeberry/bytes";
import { BANDERSNATCH_PROOF_BYTES } from "@typeberry/crypto/browser.js";
import type { WithHash } from "@typeberry/crypto/hash.js";
import { Logger } from "@typeberry/utils";
import { Listener } from "./listener.js";

export { Listener } from "./listener.js";

const logger = Logger.new(import.meta.filename, "networking-offline");

export type AnnouncedHeader = WithHash<HeaderHash, Header>;

export type TicketsBatch = {
  readonly epochIndex: Epoch;
  readonly tickets: readonly SignedTicket[];
};

export type BlocksHandler = (blocks: Block[]) => Promise<void> | void;
export type TicketsHandler = (epochIndex: Epoch, tickets: SignedTicket[]) => Promise<boolean> | boolean;

export type OfflineNetworkingHandlers = {
  onBlocks?: BlocksHandler;
  onReceivedTickets?: TicketsHandler;
};

export type OfflineNetworkingNodeApi = {
  setOnBlocks(handler: BlocksHandler): void;
  setOnReceivedTickets(handler: TicketsHandler): void;
  sendNewHeader(header: AnnouncedHeader): Promise<void>;
  sendTickets(epochIndex: Epoch, tickets: readonly SignedTicket[]): Promise<void>;
  sendReplaceTicketPool(epochIndex: Epoch, tickets: readonly SignedTicket[]): Promise<void>;
};

export type OfflineNetworkingController = {
  /** Node-facing callback interface replacing online networking. */
  network: OfflineNetworkingNodeApi;
  /** Caller-facing controller replacing peer traffic. */
  offline: OfflineNetworking;
  /** Idempotently shut down offline networking and notify observers. */
  finish(): Promise<void>;
};

/**
 * Programmatic controller for offline JAM networking.
 *
 * Inputs model messages received from peers. Events model messages which online
 * networking would broadcast to peers.
 */
export class OfflineNetworking {
  /** Best-header announcements produced after successful imports. */
  readonly announcedHeaders = new Listener<AnnouncedHeader>();
  /** Locally authored tickets which should be distributed to peers. */
  readonly announcedTickets = new Listener<TicketsBatch>();
  /** Authoritative ticket-pool snapshots produced on epoch boundaries. */
  readonly ticketPoolReplacements = new Listener<TicketsBatch>();
  private _lastTicketPoolReplacement: TicketsBatch | null = null;
  private isFinished = false;
  private readonly shutdownRejectors = new Set<(err: Error) => void>();

  /**
   * Most recent authoritative ticket-pool snapshot received from the node.
   *
   * Stored so callers can still read an initial snapshot even if it was sent
   * before listeners were attached to {@link ticketPoolReplacements}.
   */
  get lastTicketPoolReplacement(): TicketsBatch | null {
    return this._lastTicketPoolReplacement;
  }

  constructor(
    /** Resolves after offline networking has finished. */
    readonly finished: Promise<void>,
    private readonly getOnBlocks: () => BlocksHandler,
    private readonly getOnReceivedTickets: () => TicketsHandler,
  ) {}

  /** Submit one block as though it had been received from a peer. */
  async submitBlock(block: Block): Promise<void> {
    await this.submitBlocks([block]);
  }

  /** Submit a batch of blocks as though they had been received from peers. */
  async submitBlocks(blocks: readonly Block[]): Promise<void> {
    this.assertActive();
    await this.getOnBlocks()([...blocks]);
  }

  /**
   * Submit tickets as though they had been received from a peer.
   *
   * The batch and signature bytes are copied on entry so later caller mutations
   * cannot corrupt in-flight validation.
   */
  async submitTickets(epochIndex: Epoch, tickets: readonly SignedTicket[]): Promise<boolean> {
    this.assertActive();
    const isolatedTickets = tickets.map((ticket) =>
      SignedTicket.create({
        attempt: ticket.attempt,
        signature: Bytes.fromBlob(new Uint8Array(ticket.signature.raw), BANDERSNATCH_PROOF_BYTES).asOpaque(),
      }),
    );

    const handlerPromise = Promise.resolve().then(() => this.getOnReceivedTickets()(epochIndex, isolatedTickets));

    return new Promise<boolean>((resolve, reject) => {
      const onShutdown = (err: Error) => {
        reject(err);
      };
      this.shutdownRejectors.add(onShutdown);
      handlerPromise.then(
        (result) => {
          this.shutdownRejectors.delete(onShutdown);
          resolve(result);
        },
        (err) => {
          this.shutdownRejectors.delete(onShutdown);
          reject(err);
        },
      );
    });
  }

  /** @internal */
  emitHeader(header: AnnouncedHeader): void {
    if (this.isFinished) {
      return;
    }
    emitSafely(this.announcedHeaders, header, "announcedHeaders");
  }

  /** @internal */
  emitTickets(batch: TicketsBatch): void {
    if (this.isFinished) {
      return;
    }
    emitSafely(this.announcedTickets, batch, "announcedTickets");
  }

  /** @internal */
  emitReplaceTicketPool(batch: TicketsBatch): void {
    if (this.isFinished) {
      return;
    }
    this._lastTicketPoolReplacement = batch;
    emitSafely(this.ticketPoolReplacements, batch, "ticketPoolReplacements");
  }

  /** @internal */
  shutdown(resolveFinished: () => void): void {
    if (this.isFinished) {
      return;
    }
    this.isFinished = true;
    const shutdownError = new Error("Offline networking has finished");
    const rejectors = Array.from(this.shutdownRejectors);
    this.shutdownRejectors.clear();
    for (const reject of rejectors) {
      reject(shutdownError);
    }
    try {
      markDoneSafely(this.announcedHeaders, "announcedHeaders");
      markDoneSafely(this.announcedTickets, "announcedTickets");
      markDoneSafely(this.ticketPoolReplacements, "ticketPoolReplacements");
    } finally {
      resolveFinished();
    }
  }

  private assertActive(): void {
    if (this.isFinished) {
      throw new Error("Offline networking has finished");
    }
  }
}

function emitSafely<T>(listener: Listener<T>, value: T, name: string): void {
  listener.emit(value, (e) => {
    logger.error`Observer error in ${name}: ${e}`;
  });
}

function markDoneSafely<T>(listener: Listener<T>, name: string): void {
  listener.markDone((e) => {
    logger.error`Observer error in ${name}.onceDone: ${e}`;
  });
}

/**
 * Create a browser-safe, callback-based offline networking controller.
 *
 * When `onReceivedTickets` is omitted, submitted tickets default to rejected (`false`).
 */
export function createOfflineNetworking(handlers: OfflineNetworkingHandlers = {}): OfflineNetworkingController {
  let onBlocks: BlocksHandler = handlers.onBlocks ?? (async () => {});
  let onReceivedTickets: TicketsHandler = handlers.onReceivedTickets ?? (async () => false);

  let resolveFinished: () => void = () => {};
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });

  const offline = new OfflineNetworking(
    finished,
    () => onBlocks,
    () => onReceivedTickets,
  );

  const network: OfflineNetworkingNodeApi = {
    setOnBlocks(handler) {
      onBlocks = handler;
    },
    setOnReceivedTickets(handler) {
      onReceivedTickets = handler;
    },
    async sendNewHeader(header) {
      offline.emitHeader(header);
    },
    async sendTickets(epochIndex, tickets) {
      offline.emitTickets({ epochIndex, tickets });
    },
    async sendReplaceTicketPool(epochIndex, tickets) {
      offline.emitReplaceTicketPool({ epochIndex, tickets });
    },
  };

  let finishPromise: Promise<void> | null = null;
  const finish = (): Promise<void> => {
    if (finishPromise === null) {
      let resolveOuter: () => void = () => {};
      finishPromise = new Promise<void>((resolve) => {
        resolveOuter = resolve;
      });
      offline.shutdown(() => {
        resolveFinished();
        resolveOuter();
      });
    }
    return finishPromise;
  };

  return { network, offline, finish };
}
