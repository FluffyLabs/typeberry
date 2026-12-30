import { setTimeout } from "node:timers/promises";
import type { Bootnode } from "@typeberry/config";
import { Logger, OK } from "@typeberry/utils";
import type { Network, Peer, PeerAddress, PeerId } from "./net/index.js";

export { Bootnode } from "@typeberry/config";

type PeerInfo = {
  peerId: PeerId;
  address: PeerAddress;

  /** If `Peer` is set, it means it's connected. */
  peerRef: Peer | null;
  lastConnected: number;
  maxRetries: number;
  currentRetry: number;

  backgroundTask: AbortController;

  aux: Map<AuxData<unknown>["id"], unknown>;
};

export type AuxData<T> = {
  id: symbol;
  unused?: T;
};

const logger = Logger.new(import.meta.filename, "net:conn");

/** Number of attempts to re-connect to non-bootnode peers. */
const MAX_RETRIES = 5;
/** Minimal reconnection time in seconds. */
const MIN_RECONNECT_TIMEOUT_S = 3;
/** Maximal reconnection time in seconds. */
const MAX_RECONNECT_TIMEOUT_S = 3_600;

/**
 * Manage current and past connections to peers.
 *
 * Note this collection is wider in scope than just `Peers`.
 * We not only track info about currently connected peers, but we also
 * have a record of peers that we were connected to earlier, to allow
 * tracking their behavior (score) or reconnecting in the future.
 */
export class Connections {
  /** Info about peers that are currently connected or where connected in the past. */
  private readonly peerInfo: Map<PeerId, PeerInfo> = new Map();
  private stopped = false;

  static new(network: Network<Peer>) {
    return new Connections(network);
  }

  private constructor(private readonly network: Network<Peer>) {
    network.peers.onPeerConnected((peer) => {
      this.updatePeer(peer);
      return OK;
    });
    network.peers.onPeerDisconnected((peer) => {
      if (this.stopped) {
        const meta = this.peerInfo.get(peer.id);
        if (meta !== undefined) {
          meta.peerRef = null;
        }
        return OK;
      }
      this.scheduleReconnect(peer.id, true);
      return OK;
    });
  }

  /**
   * Abort all pending reconnection loops/dials and disconnect currently connected peers.
   * Must be called before stopping the underlying QUIC socket so no dials remain active.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    const disconnects: Promise<void>[] = [];
    for (const meta of this.peerInfo.values()) {
      meta.backgroundTask.abort();
      if (meta.peerRef !== null) {
        const peer = meta.peerRef;
        meta.peerRef = null;
        disconnects.push(peer.disconnect().catch(() => {}));
      }
    }
    await Promise.allSettled(disconnects);
  }

  /** Attach some external typed data to given peer. */
  setAuxData<T>(peer: PeerId, id: AuxData<T>, data: T) {
    this.peerInfo.get(peer)?.aux.set(id.id, data);
  }

  /** Read some externally-attached data about the peer. */
  getAuxData<T>(peer: PeerId, id: AuxData<T>): T | undefined {
    return this.peerInfo.get(peer)?.aux.get(id.id) as T | undefined;
  }

  /** Read, act and update the aux data of some peer. */
  withAuxData<T>(peer: PeerId, id: AuxData<T>, onAux: (aux: T | undefined) => T) {
    const auxData = this.getAuxData(peer, id);
    const newAuxData = onAux(auxData);
    this.setAuxData(peer, id, newAuxData);
  }

  /** Return the number of currently connected peers. */
  getPeerCount() {
    return this.network.peers.noOfConnectedPeers();
  }

  /** Return peers that are currently connected. */
  *getConnectedPeers() {
    for (const peer of this.peerInfo.values()) {
      if (peer.peerRef !== null) {
        yield peer;
      }
    }
  }

  /** Register metadata about newly connected peer. */
  private updatePeer(peer: Peer) {
    // let's check if we know something about that peer already.
    const meta = this.peerInfo.get(peer.id);
    if (meta === undefined) {
      this.peerInfo.set(peer.id, {
        peerId: peer.id,
        address: peer.address,
        peerRef: peer,
        lastConnected: Date.now(),
        maxRetries: MAX_RETRIES,
        currentRetry: 0,
        backgroundTask: new AbortController(),
        aux: new Map(),
      });
      return;
    }

    // set the peer as connected just now
    meta.peerRef = peer;
    meta.lastConnected = Date.now();
    meta.currentRetry = Math.floor(meta.currentRetry / 2);
    // update it's address?
    meta.address = peer.address;
  }

  /** Attempt to scheduled a reconnect for a peer that just got disconnected. */
  private async scheduleReconnect(id: PeerId, markAsDisconnected = false) {
    if (this.stopped) {
      return;
    }
    const meta = this.peerInfo.get(id);
    // just ignore peers we don't know about.
    if (meta === undefined) {
      return;
    }
    if (markAsDisconnected) {
      // abort any existing reconnect task
      meta.backgroundTask.abort();
      // mark the peer as disconnected
      meta.peerRef = null;
      meta.backgroundTask = new AbortController();
    }
    // abort signal
    const signal = meta.backgroundTask.signal;

    // now keep trying to connect
    for (;;) {
      // increase the reconnection counter
      meta.currentRetry += 1;
      if (meta.currentRetry > meta.maxRetries) {
        // reached max retries for a peer, remove it from tracking.
        this.peerInfo.delete(id);
        logger.log`[${id}] max retries reached. Removing peer.`;
        return;
      }
      // else attempt to connect to a node a bit later.
      const timeoutSeconds = Math.min(
        MIN_RECONNECT_TIMEOUT_S * meta.currentRetry * meta.currentRetry,
        MAX_RECONNECT_TIMEOUT_S,
      );
      try {
        await setTimeout(timeoutSeconds * 1000, undefined, { signal });
      } catch {
        // ignoring errors here, since that's expected. We just wanted to
        // abort the task.
        return;
      }

      // seems we are already connected, bailing
      if (meta.peerRef !== null) {
        return;
      }

      // also check via network.peers to handle race with incoming connections
      if (this.network.peers.isConnected(id)) {
        return;
      }

      // attempt to connect to the peer
      try {
        logger.trace`[${id}] Attempting to connect to peer at ${meta.address.host}:${meta.address.port}.`;
        await this.network.dial(meta.address, { signal, verifyName: meta.peerId });
        return;
      } catch (e) {
        if (signal.aborted) {
          return;
        }
        // check if we got connected via incoming connection while dialing
        if (this.network.peers.isConnected(id)) {
          return;
        }
        // failing to connect, will retry.
        logger.trace`[${id}] Failure reason: ${e}`;
        logger.trace`[${id}] attempt failed. Will retry (${meta.currentRetry}/${meta.maxRetries})`;
      }
    }
  }

  /**
   * Add a list of peers that we should keep a consistent connection.
   *
   * That means we are going to be dialing them indefinitely (with
   * an exponential back-off though if they are unavailable).
   */
  addPersistentRetry(bootnodes: Bootnode[]) {
    if (this.stopped) {
      return;
    }
    for (const node of bootnodes) {
      this.peerInfo.set(node.id, {
        peerId: node.id,
        address: { host: node.host, port: node.port },
        maxRetries: 2 ** 32,
        currentRetry: 0,
        peerRef: null,
        lastConnected: 0,
        backgroundTask: new AbortController(),
        aux: new Map(),
      });
      this.scheduleReconnect(node.id);
    }
  }
}
