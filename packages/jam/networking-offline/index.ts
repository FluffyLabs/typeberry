import type { BlockView, HeaderHash, HeaderView } from "@typeberry/block";
import { SignedTicket } from "@typeberry/block/tickets.js";
import { Bytes } from "@typeberry/bytes";
import {
  type AuthorshipComms,
  protocol as authorshipProtocol,
  type NetworkingComms,
} from "@typeberry/comms-authorship-network/protocol.js";
import { TicketsMessage } from "@typeberry/comms-authorship-network/tickets-message.js";
import type { WithHash } from "@typeberry/hash";
import {
  type NetworkingApi,
  type NetworkingInternal,
  protocol as networkingProtocol,
} from "@typeberry/jam-network/messages.js";
import { Listener } from "@typeberry/listener";
import { Logger } from "@typeberry/logger";
import { Channel } from "@typeberry/workers-api/channel.js";
import { DirectPort, type Port } from "@typeberry/workers-api/port.js";
import { startSameThread } from "@typeberry/workers-api/protocol.js";

export {
  type AuthorshipComms,
  authorshipProtocol,
  type NetworkingApi,
  type NetworkingComms,
  type NetworkingInternal,
  TicketsMessage,
};

const logger = Logger.new(import.meta.filename, "networking-offline");

/**
 * Create the authorship-facing end of the authorship/networking protocol on `port`.
 *
 * External consumers can attach `setOnReceivedTickets`, `sendTickets`, and
 * `sendReplaceTicketPool` to this channel when connecting a custom authorship
 * implementation or test harness to {@link startOfflineNetworkingWorker}.
 */
export function createAuthorshipNetworkingComms(port: Port): NetworkingComms {
  return Channel.tx(authorshipProtocol, port);
}

/**
 * Programmatic handle for an offline networking worker.
 *
 * Inputs model messages received from peers. Events model messages which the
 * online networking worker would broadcast to peers.
 */
export class OfflineNetworking {
  /** Best-header announcements produced after successful imports. */
  readonly announcedHeaders = new Listener<WithHash<HeaderHash, HeaderView>>();
  /** Locally authored tickets which should be distributed to peers. */
  readonly announcedTickets = new Listener<TicketsMessage>();
  /** Authoritative ticket-pool snapshots produced on epoch boundaries. */
  readonly ticketPoolReplacements = new Listener<TicketsMessage>();
  private _lastTicketPoolReplacement: TicketsMessage | null = null;
  private isFinished = false;

  /**
   * Most recent authoritative ticket-pool snapshot received from authorship.
   *
   * Stored so callers can still read an initial snapshot even if authorship
   * sent it before listeners were attached to {@link ticketPoolReplacements}.
   */
  get lastTicketPoolReplacement(): TicketsMessage | null {
    return this._lastTicketPoolReplacement;
  }

  private constructor(
    private readonly networkingComms: NetworkingInternal,
    private readonly authorshipComms: AuthorshipComms,
    /** Resolves after the offline networking protocol has finished. */
    readonly finished: Promise<void>,
  ) {}

  static start(networkingComms: NetworkingInternal, authorshipComms: AuthorshipComms): OfflineNetworking {
    let finish: () => void = () => {};
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const offline = new OfflineNetworking(networkingComms, authorshipComms, finished);

    networkingComms.setOnNewHeader(async (header) => {
      if (offline.isFinished) {
        return;
      }
      emitSafely(offline.announcedHeaders, header, "announcedHeaders");
    });
    networkingComms.setOnFinish(async () => {
      if (offline.isFinished) {
        return;
      }
      offline.isFinished = true;
      try {
        markDoneSafely(offline.announcedHeaders, "announcedHeaders");
        markDoneSafely(offline.announcedTickets, "announcedTickets");
        markDoneSafely(offline.ticketPoolReplacements, "ticketPoolReplacements");
      } finally {
        finish();
      }
    });

    authorshipComms.setOnTickets(async (tickets) => {
      if (offline.isFinished) {
        return;
      }
      emitSafely(offline.announcedTickets, tickets, "announcedTickets");
    });
    authorshipComms.setOnReplaceTicketPool(async (tickets) => {
      if (offline.isFinished) {
        return;
      }
      offline._lastTicketPoolReplacement = tickets;
      emitSafely(offline.ticketPoolReplacements, tickets, "ticketPoolReplacements");
    });

    return offline;
  }

  /** Submit one block as though it had been received from a peer. */
  async submitBlock(block: BlockView): Promise<void> {
    await this.submitBlocks([block]);
  }

  /** Submit a batch of blocks as though it had been received from peers. */
  async submitBlocks(blocks: BlockView[]): Promise<void> {
    this.assertActive();
    await this.networkingComms.sendBlocks([...blocks]);
  }

  /**
   * Submit tickets as though they had been received from a peer.
   *
   * The batch and signature bytes are copied on entry so later caller mutations
   * cannot corrupt in-flight validation over same-thread ports. The result is
   * the real authorship worker's validation decision for the complete batch.
   */
  async submitTickets(epochIndex: TicketsMessage["epochIndex"], tickets: SignedTicket[]): Promise<boolean> {
    this.assertActive();
    const isolatedTickets = tickets.map((ticket) =>
      SignedTicket.create({
        attempt: ticket.attempt,
        signature: Bytes.fromBlob(ticket.signature.raw.slice(), ticket.signature.length).asOpaque<
          SignedTicket["signature"]
        >(),
      }),
    );
    return await this.authorshipComms.sendReceivedTickets(
      TicketsMessage.create({ epochIndex, tickets: isolatedTickets }),
    );
  }

  private assertActive(): void {
    if (this.isFinished) {
      throw new Error("Offline networking has finished");
    }
  }
}

function emitSafely<T>(listener: Listener<T>, value: T, name: string): void {
  try {
    listener.emit(value);
  } catch (e) {
    logger.error`Observer error in ${name}: ${e}`;
  }
}

function markDoneSafely<T>(listener: Listener<T>, name: string): void {
  try {
    listener.markDone();
  } catch (e) {
    logger.error`Observer error in ${name}.onceDone: ${e}`;
  }
}

export type OfflineNetworkingWorker = {
  /** Node-facing side of the standard networking-worker protocol. */
  network: NetworkingApi;
  /** Programmatic replacement for network peer traffic. */
  offline: OfflineNetworking;
  /** Stop the offline worker and close its channels. */
  finish(): Promise<void>;
};

/**
 * Start a same-thread networking worker controlled through {@link OfflineNetworking}.
 *
 * The optional authorship port may lead to either a same-thread or a worker-thread
 * authorship module, so persistent and in-memory nodes exercise the same APIs.
 * When omitted, an internal peer is attached that rejects submitted tickets by
 * returning `false`.
 */
export function startOfflineNetworkingWorker(authorshipPort?: Port): OfflineNetworkingWorker {
  const { api: network, internal } = startSameThread(networkingProtocol);
  let effectiveAuthorshipPort: Port;
  let defaultAuthorshipComms: NetworkingComms | null = null;
  if (authorshipPort !== undefined) {
    effectiveAuthorshipPort = authorshipPort;
  } else {
    const [networkingSide, authorshipSide] = DirectPort.pair();
    effectiveAuthorshipPort = networkingSide;
    defaultAuthorshipComms = createAuthorshipNetworkingComms(authorshipSide);
    defaultAuthorshipComms.setOnReceivedTickets(async () => false);
  }

  const authorshipComms = Channel.rx(authorshipProtocol, effectiveAuthorshipPort);
  const offline = OfflineNetworking.start(internal, authorshipComms);
  let finishPromise: Promise<void> | null = null;

  return {
    network,
    offline,
    finish: () => {
      if (finishPromise === null) {
        let resolveFinish!: () => void;
        let rejectFinish!: (err: unknown) => void;
        finishPromise = new Promise<void>((resolve, reject) => {
          resolveFinish = resolve;
          rejectFinish = reject;
        });

        (async () => {
          try {
            await network.sendFinish();
            await offline.finished;
          } finally {
            network.destroy();
            authorshipComms.destroy();
            defaultAuthorshipComms?.destroy();
          }
        })().then(resolveFinish, rejectFinish);
      }
      return finishPromise;
    },
  };
}
