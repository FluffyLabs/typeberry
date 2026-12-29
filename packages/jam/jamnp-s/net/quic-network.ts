import type { QUICServer, QUICSocket } from "@matrixai/quic";
import { Logger } from "@typeberry/utils";
import type { DialOptions, Network } from "./network.js";
import type { PeerAddress, Peers, PeersManagement } from "./peers.js";
import type { QuicPeer } from "./quic-peer.js";

const logger = Logger.new(import.meta.filename, "net");

export class QuicNetwork implements Network<QuicPeer> {
  private started = false;

  static new(
    socket: QUICSocket,
    server: QUICServer,
    _dial: (peer: PeerAddress, options: DialOptions) => Promise<QuicPeer>,
    _peers: PeersManagement<QuicPeer>,
    listen: { host: string; port: number },
    closeClients: () => Promise<void> = async () => {},
  ) {
    return new QuicNetwork(socket, server, _dial, _peers, listen, closeClients);
  }

  private constructor(
    private readonly socket: QUICSocket,
    private readonly server: QUICServer,
    private readonly _dial: (peer: PeerAddress, options: DialOptions) => Promise<QuicPeer>,
    private readonly _peers: PeersManagement<QuicPeer>,
    private readonly listen: { host: string; port: number },
    private readonly closeClients: () => Promise<void>,
  ) {}

  get isRunning() {
    return this.started;
  }

  async start() {
    if (this.started) {
      throw new Error("Network already started!");
    }

    await this.socket.start({ host: this.listen.host, port: this.listen.port });
    try {
      logger.info`🛜  QUIC socket on ${this.socket.host}:${this.socket.port}`;
      await this.server.start();
      logger.log`🛜  QUIC server listening`;
      this.started = true;
    } catch (e) {
      await this.socket.stop({ force: true }).catch(() => {});
      throw e;
    }
  }

  async stop() {
    if (!this.started) {
      throw new Error("Network not started yet!");
    }

    logger.info`Stopping the networking.`;
    this.started = false;
    await this.closeClients();
    await this.server.stop({ force: true });
    await this.socket.stop({ force: true });
    logger.info`Networking stopped.`;
  }

  get peers(): Peers<QuicPeer> {
    return this._peers;
  }

  async dial(peer: PeerAddress, options: DialOptions = {}): Promise<QuicPeer> {
    return this._dial(peer, options);
  }
}
