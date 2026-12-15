import assert from "node:assert";
import { describe, it } from "node:test";

describe("Offline Networking Example", () => {
  it("should submit blocks and observe outgoing announcements", async () => {
    // <!-- example:networking-offline -->
    const { createAuthorshipNetworkingComms, startOfflineNetworkingWorker } = await import(
      "@typeberry/lib/networking-offline"
    );
    const { Block, emptyBlock, reencodeAsView, tryAsEpoch } = await import("@typeberry/lib/block");
    type BlockView = import("@typeberry/lib/block").BlockView;
    type HeaderHash = import("@typeberry/lib/block").HeaderHash;
    const { Bytes } = await import("@typeberry/lib/bytes");
    const { tinyChainSpec } = await import("@typeberry/lib/config");
    const { HASH_SIZE, WithHash } = await import("@typeberry/lib/hash");
    const { DirectPort } = await import("@typeberry/lib/workers-api");

    // Start without authorship (submitted tickets default to rejected with `false`).
    const standalone = startOfflineNetworkingWorker();
    const rejectedWithoutAuthorship = await standalone.offline.submitTickets(tryAsEpoch(0), []);
    await standalone.finish();

    // Or connect a custom authorship peer port using `createAuthorshipNetworkingComms`.
    const [networkingPort, authorshipPort] = DirectPort.pair();
    const worker = startOfflineNetworkingWorker(networkingPort);
    const authorship = createAuthorshipNetworkingComms(authorshipPort);
    authorship.setOnReceivedTickets(async () => true);

    // Connect blocks received through offline networking to the importer.
    const importedBlocks: BlockView[] = [];
    worker.network.setOnBlocks(async (blocks) => {
      importedBlocks.push(...blocks);
    });

    const block = reencodeAsView(Block.Codec, emptyBlock(), tinyChainSpec);
    await worker.offline.submitBlock(block);

    // Outgoing online-network announcements are observable programmatically.
    let announcedHeader: unknown = null;
    worker.offline.announcedHeaders.once((header) => {
      announcedHeader = header;
    });
    const header = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header.view());
    await worker.network.sendNewHeader(header);

    const acceptedWithAuthorship = await worker.offline.submitTickets(tryAsEpoch(0), []);

    await worker.finish();
    authorship.destroy();
    // <!-- /example:networking-offline -->

    assert.strictEqual(rejectedWithoutAuthorship, false);
    assert.strictEqual(importedBlocks[0], block);
    assert.strictEqual(announcedHeader, header);
    assert.strictEqual(acceptedWithAuthorship, true);
  });
});
