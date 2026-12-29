import assert from "node:assert";
import { describe, it } from "node:test";
import { Bytes } from "@typeberry/bytes";
import { Bootnode } from "@typeberry/config";
import { HASH_SIZE } from "@typeberry/crypto";
import { asOpaqueType, OK } from "@typeberry/utils";
import {
  type DialOptions,
  type Network,
  type Peer,
  type PeerAddress,
  type PeerId,
  PeersManagement,
} from "./net/index.js";
import { Connections } from "./peers.js";

describe("Connections.stop", () => {
  it("aborts reconnect loops, disconnects connected peers, and suppresses reconnects on disconnect", async () => {
    const peers = new PeersManagement<Peer>();
    let dialCount = 0;
    let disconnectedCount = 0;
    const network: Network<Peer> = {
      peers,
      async start() {},
      async stop() {},
      async dial(_peer: PeerAddress, options?: DialOptions): Promise<Peer> {
        dialCount += 1;
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      },
    };

    const connections = Connections.new(network);
    const bootnodeId: PeerId = asOpaqueType("eaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    connections.addPersistentRetry([Bootnode.new(bootnodeId, "127.0.0.1", 12346)]);

    const connectedId: PeerId = asOpaqueType("ebbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    const mockPeer: Peer = {
      connectionId: "conn-1",
      address: { host: "127.0.0.1", port: 12347 },
      id: connectedId,
      key: Bytes.zero(HASH_SIZE).asOpaque(),
      addOnIncomingStream() {},
      openStream() {
        throw new Error("unused");
      },
      async disconnect() {
        disconnectedCount += 1;
        peers.peerDisconnected(mockPeer);
      },
    };
    peers.peerConnected(mockPeer);
    assert.strictEqual(connections.getPeerCount(), 1);

    await connections.stop();

    assert.strictEqual(disconnectedCount, 1);
    assert.strictEqual(connections.getPeerCount(), 0);
    assert.strictEqual(dialCount, 0);
    assert.strictEqual(OK, OK);
  });
});
