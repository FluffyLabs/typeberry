import { setTimeout } from "node:timers/promises";
import type { Block, HeaderHash } from "@typeberry/block";
import type { ChainSpec } from "@typeberry/config";
import type { ed25519 } from "@typeberry/crypto";
import { Blake2b } from "@typeberry/crypto";
import type { BlocksDb } from "@typeberry/database";
import { Logger, OK } from "@typeberry/utils";
import { type Network, type Peer, Quic } from "./net/index.js";
import { type Bootnode, Connections } from "./peers.js";
import { StreamManager } from "./stream-manager.js";
import { SyncTask } from "./tasks/sync.js";
import { TicketDistributionTask } from "./tasks/ticket-distribution.js";

const logger = Logger.new(import.meta.filename, "jamnps");

export async function setup(
  bind: { host: string; port: number },
  genesisHash: HeaderHash,
  key: ed25519.Ed25519Pair,
  bootnodes: Bootnode[],
  spec: ChainSpec,
  blocks: BlocksDb,
  // TODO [ToDr] handle back pressure?
  onNewBlocks: (blocks: Block[]) => Promise<void>,
) {
  const blake2b = await Blake2b.createHasher();
  const genesisFirstBytes = genesisHash.toString().slice(2, 10);
  const network = await Quic.setup({
    host: bind.host,
    port: bind.port,
    key,
    protocols: [`jamnp-s/0/${genesisFirstBytes}`],
  });

  const connections = Connections.new(network);
  connections.addPersistentRetry(bootnodes);

  const streamManager = new StreamManager();

  // start the networking tasks
  const syncTask = SyncTask.start(spec, blake2b, streamManager, connections, blocks, onNewBlocks);
  const ticketTask = TicketDistributionTask.start(streamManager, connections, spec);

  let maintenanceLoop: Promise<void> | null = null;
  const abortController = new AbortController();

  setupPeerListeners(syncTask, network, streamManager);

  const start = async () => {
    await network.start();
    maintenanceLoop = (async () => {
      while (network.isRunning && !abortController.signal.aborted) {
        try {
          await setTimeout(3000, undefined, { signal: abortController.signal });
        } catch {
          break;
        }
        if (!network.isRunning || abortController.signal.aborted) {
          break;
        }
        syncTask.maintainSync();
        ticketTask.maintainDistribution();
      }
    })();
  };

  const stop = async () => {
    abortController.abort();
    await maintenanceLoop;
    await connections.stop();
    await network.stop();
  };

  return {
    network,
    syncTask,
    ticketTask,
    streamManager,
    start,
    stop,
  };
}

export function setupPeerListeners(syncTask: SyncTask, network: Network<Peer>, streamManager: StreamManager) {
  network.peers.onPeerConnected((peer) => {
    // whenever the peer wants to open a stream with us, let's handle that.
    peer.addOnIncomingStream((stream) => {
      streamManager.onIncomingStream(peer, stream).catch((e) => {
        logger.error`[${peer.id}:${stream.streamId}]🚰  Stream error: ${e}. Disconnecting peer.`;
        peer.disconnect();
      });
      return OK;
    });

    // open UP0 stream with each new peer after the connection is fully estabilished.
    syncTask.openUp0(peer);

    return OK;
  });
}
