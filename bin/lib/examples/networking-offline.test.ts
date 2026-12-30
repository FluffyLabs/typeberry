import assert from "node:assert";
import { describe, it } from "node:test";

describe("Offline Networking Example", () => {
  it("should demonstrate controlling offline networking programmatically", async () => {
    // <!-- example:networking-offline -->
    const { createOfflineNetworking } = await import("@typeberry/lib/networking-offline");
    const { emptyBlock, tryAsEpoch } = await import("@typeberry/lib/block");
    type Block = import("@typeberry/lib/block").Block;
    type HeaderHash = import("@typeberry/lib/block").HeaderHash;
    const { Bytes } = await import("@typeberry/lib/bytes");
    const { HASH_SIZE, WithHash } = await import("@typeberry/lib/crypto");

    // Start with default callbacks (submitted tickets default to rejected with `false`).
    const standalone = createOfflineNetworking();
    const rejectedByDefault = await standalone.offline.submitTickets(tryAsEpoch(0), []);
    await standalone.finish();

    // Or wire node callbacks directly.
    const importedBlocks: Block[] = [];
    const controller = createOfflineNetworking({
      onBlocks: async (blocks) => {
        importedBlocks.push(...blocks);
      },
      onReceivedTickets: async () => true,
    });

    const block = emptyBlock();
    await controller.offline.submitBlock(block);

    // Outgoing announcements are observable programmatically.
    let announcedHeader: unknown = null;
    controller.offline.announcedHeaders.once((header) => {
      announcedHeader = header;
    });
    const header = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header);
    await controller.network.sendNewHeader(header);

    const accepted = await controller.offline.submitTickets(tryAsEpoch(0), []);

    await controller.finish();
    // <!-- /example:networking-offline -->

    assert.strictEqual(rejectedByDefault, false);
    assert.strictEqual(importedBlocks[0], block);
    assert.strictEqual(announcedHeader, header);
    assert.strictEqual(accepted, true);
  });
});
