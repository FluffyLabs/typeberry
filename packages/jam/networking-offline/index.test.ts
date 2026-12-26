import assert from "node:assert";
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Block, emptyBlock, type HeaderHash, reencodeAsView, tryAsEpoch } from "@typeberry/block";
import { SignedTicket, tryAsTicketAttempt } from "@typeberry/block/tickets.js";
import { Bytes } from "@typeberry/bytes";
import { tinyChainSpec } from "@typeberry/config";
import { HASH_SIZE, WithHash } from "@typeberry/hash";
import { protocol as networkingProtocol } from "@typeberry/jam-network/messages.js";
import { Channel, DirectPort, startSameThread } from "@typeberry/workers-api";
import { ThreadPort } from "@typeberry/workers-api-node/port.js";
import {
  authorshipProtocol,
  createAuthorshipNetworkingComms,
  OfflineNetworking,
  startOfflineNetworkingWorker,
  TicketsMessage,
} from "./index.js";

const BANDERSNATCH_PROOF_BYTES = 784;

function makeSignedTicket(attempt: number, fillByte: number): SignedTicket {
  return SignedTicket.create({
    attempt: tryAsTicketAttempt(attempt),
    signature: Bytes.fill(BANDERSNATCH_PROOF_BYTES, fillByte).asOpaque<SignedTicket["signature"]>(),
  });
}

describe("OfflineNetworking", () => {
  it("routes all inbound and outbound networking messages", async () => {
    const [networkingPort, authorshipPort] = DirectPort.pair();
    const worker = startOfflineNetworkingWorker(networkingPort);
    const authorship = createAuthorshipNetworkingComms(authorshipPort);

    const block = reencodeAsView(Block.Codec, emptyBlock(), tinyChainSpec);
    const receivedBatches: (typeof block)[][] = [];
    worker.network.setOnBlocks(async (blocks) => {
      receivedBatches.push(blocks);
    });
    await worker.offline.submitBlock(block);
    await worker.offline.submitBlocks([]);
    await worker.offline.submitBlocks([block, block]);
    assert.deepStrictEqual(receivedBatches, [[block], [], [block, block]]);

    const header = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header.view());
    let announcedHeader: typeof header | null = null;
    worker.offline.announcedHeaders.once((value) => {
      announcedHeader = value;
    });
    await worker.network.sendNewHeader(header);
    assert.strictEqual(announcedHeader, header);

    const tickets = TicketsMessage.create({ epochIndex: tryAsEpoch(1), tickets: [] });
    let announcedTickets: TicketsMessage | null = null;
    worker.offline.announcedTickets.once((value) => {
      announcedTickets = value;
    });
    await authorship.sendTickets(tickets);
    assert.strictEqual(announcedTickets, tickets);

    let replacement: TicketsMessage | null = null;
    worker.offline.ticketPoolReplacements.once((value) => {
      replacement = value;
    });
    await authorship.sendReplaceTicketPool(tickets);
    assert.strictEqual(replacement, tickets);
    assert.strictEqual(worker.offline.lastTicketPoolReplacement, tickets);

    const receivedTickets: TicketsMessage[] = [];
    let acceptTickets = true;
    authorship.setOnReceivedTickets(async (value) => {
      receivedTickets.push(value);
      return acceptTickets;
    });
    assert.strictEqual(await worker.offline.submitTickets(tickets.epochIndex, tickets.tickets), true);
    acceptTickets = false;
    assert.strictEqual(await worker.offline.submitTickets(tickets.epochIndex, tickets.tickets), false);
    assert.strictEqual(receivedTickets[0].epochIndex, tickets.epochIndex);
    assert.deepStrictEqual(receivedTickets[0].tickets, tickets.tickets);
    assert.strictEqual(receivedTickets.length, 2);

    const doneEvents: string[] = [];
    worker.offline.announcedHeaders.onceDone(() => doneEvents.push("headers"));
    worker.offline.announcedTickets.onceDone(() => doneEvents.push("tickets"));
    worker.offline.ticketPoolReplacements.onceDone(() => doneEvents.push("replacements"));

    const firstFinish = worker.finish();
    assert.strictEqual(worker.finish(), firstFinish);
    await firstFinish;
    assert.deepStrictEqual(doneEvents, ["headers", "tickets", "replacements"]);
    await assert.rejects(worker.offline.submitBlock(block), /Offline networking has finished/);
    await assert.rejects(
      worker.offline.submitTickets(tickets.epochIndex, tickets.tickets),
      /Offline networking has finished/,
    );
  });

  it("defaults to rejecting tickets when authorshipPort is omitted", async () => {
    const worker = startOfflineNetworkingWorker();
    const accepted = await worker.offline.submitTickets(tryAsEpoch(0), [makeSignedTicket(0, 1)]);
    assert.strictEqual(accepted, false);
    await worker.finish();
  });

  it("isolates submitted ticket batches and signature bytes from caller mutations", async () => {
    const [networkingPort, authorshipPort] = DirectPort.pair();
    const worker = startOfflineNetworkingWorker(networkingPort);
    const authorship = createAuthorshipNetworkingComms(authorshipPort);

    let releaseHandler!: () => void;
    const handlerPaused = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    let observedBeforeAwait: { attempt: number; firstByte: number }[] = [];
    let observedAfterAwait: { attempt: number; firstByte: number }[] = [];

    authorship.setOnReceivedTickets(async ({ tickets }) => {
      observedBeforeAwait = tickets.map((t) => ({ attempt: t.attempt, firstByte: t.signature.raw[0] }));
      await handlerPaused;
      observedAfterAwait = tickets.map((t) => ({ attempt: t.attempt, firstByte: t.signature.raw[0] }));
      return true;
    });

    const ticket0 = makeSignedTicket(0, 0xaa);
    const ticket1 = makeSignedTicket(1, 0xbb);
    const callerBatch = [ticket0, ticket1];

    const submitted = worker.offline.submitTickets(tryAsEpoch(2), callerBatch);
    callerBatch.reverse();
    ticket0.signature.raw.fill(0x00);
    ticket1.signature.raw.fill(0xff);
    releaseHandler();

    assert.strictEqual(await submitted, true);
    assert.deepStrictEqual(observedBeforeAwait, [
      { attempt: 0, firstByte: 0xaa },
      { attempt: 1, firstByte: 0xbb },
    ]);
    assert.deepStrictEqual(observedAfterAwait, [
      { attempt: 0, firstByte: 0xaa },
      { attempt: 1, firstByte: 0xbb },
    ]);

    await worker.finish();
    authorship.destroy();
  });

  it("completes protocol acks and cleanup even when observers throw", async () => {
    const [networkingPort, authorshipPort] = DirectPort.pair();
    const worker = startOfflineNetworkingWorker(networkingPort);
    const authorship = createAuthorshipNetworkingComms(authorshipPort);

    const block = reencodeAsView(Block.Codec, emptyBlock(), tinyChainSpec);
    const header = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header.view());
    const tickets = TicketsMessage.create({ epochIndex: tryAsEpoch(3), tickets: [] });

    let secondHeaderReceived: typeof header | null = null;
    let secondTicketsReceived: TicketsMessage | null = null;
    let secondReplacementReceived: TicketsMessage | null = null;

    worker.offline.announcedHeaders.on(() => {
      throw new Error("header observer failed");
    });
    worker.offline.announcedHeaders.on((value) => {
      secondHeaderReceived = value;
    });
    worker.offline.announcedTickets.on(() => {
      throw new Error("tickets observer failed");
    });
    worker.offline.announcedTickets.on((value) => {
      secondTicketsReceived = value;
    });
    worker.offline.ticketPoolReplacements.on(() => {
      throw new Error("replacement observer failed");
    });
    worker.offline.ticketPoolReplacements.on((value) => {
      secondReplacementReceived = value;
    });

    await worker.network.sendNewHeader(header);
    await authorship.sendTickets(tickets);
    await authorship.sendReplaceTicketPool(tickets);

    assert.strictEqual(secondHeaderReceived, header);
    assert.strictEqual(secondTicketsReceived, tickets);
    assert.strictEqual(secondReplacementReceived, tickets);

    worker.network.setOnBlocks(async () => {
      throw new Error("importer failed");
    });
    await assert.rejects(worker.offline.submitBlock(block), /importer failed/);

    const doneEvents: string[] = [];
    worker.offline.announcedHeaders.onceDone(() => {
      doneEvents.push("headers-1");
      throw new Error("headers onceDone failed");
    });
    worker.offline.announcedHeaders.onceDone(() => {
      doneEvents.push("headers-2");
    });
    worker.offline.announcedTickets.onceDone(() => {
      doneEvents.push("tickets");
    });
    worker.offline.ticketPoolReplacements.onceDone(() => {
      doneEvents.push("replacements");
    });

    await worker.finish();
    assert.deepStrictEqual(doneEvents, ["headers-1", "headers-2", "tickets", "replacements"]);
    authorship.destroy();
  });

  it("returns the same promise when finish() is called re-entrantly from onceDone", async () => {
    const worker = startOfflineNetworkingWorker();
    let reentrantPromise: Promise<void> | null = null;
    worker.offline.announcedHeaders.onceDone(() => {
      reentrantPromise = worker.finish();
    });

    const firstPromise = worker.finish();
    assert.strictEqual(reentrantPromise, firstPromise);
    await firstPromise;
  });

  it("rejects in-flight submitTickets on finish() for both DirectPort and ThreadPort", async () => {
    for (const [networkingPort, authorshipPort] of [DirectPort.pair(), ThreadPort.pair(tinyChainSpec)]) {
      const worker = startOfflineNetworkingWorker(networkingPort);
      const authorship = createAuthorshipNetworkingComms(authorshipPort);

      let notifyStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        notifyStarted = resolve;
      });
      let releaseValidation!: () => void;
      const validationGate = new Promise<void>((resolve) => {
        releaseValidation = resolve;
      });

      authorship.setOnReceivedTickets(async () => {
        notifyStarted();
        await validationGate;
        return true;
      });

      const inFlight = worker.offline.submitTickets(tryAsEpoch(4), []);
      await started;
      await worker.finish();
      releaseValidation();

      await assert.rejects(inFlight, /closing channel/);
      authorship.destroy();
    }
  });

  it("captures an initial ticket pool snapshot sent before worker startup", async () => {
    const [networkingPort, authorshipPort] = DirectPort.pair();
    const authorship = createAuthorshipNetworkingComms(authorshipPort);
    const snapshot = TicketsMessage.create({ epochIndex: tryAsEpoch(5), tickets: [makeSignedTicket(0, 0x11)] });

    const sent = authorship.sendReplaceTicketPool(snapshot);
    const worker = startOfflineNetworkingWorker(networkingPort);
    await sent;

    assert.strictEqual(worker.offline.lastTicketPoolReplacement, snapshot);
    await worker.finish();
    authorship.destroy();
  });

  it("guards direct OfflineNetworking handlers against duplicate finish and post-finish messages", async () => {
    const { api: network, internal } = startSameThread(networkingProtocol);
    const [networkingPort, authorshipPort] = DirectPort.pair();
    const authorshipRx = Channel.rx(authorshipProtocol, networkingPort);
    const authorshipTx = createAuthorshipNetworkingComms(authorshipPort);
    const offline = OfflineNetworking.start(internal, authorshipRx);

    let doneCount = 0;
    offline.announcedHeaders.onceDone(() => {
      doneCount++;
    });

    await network.sendFinish();
    await offline.finished;

    let lateHeaders = 0;
    let lateTickets = 0;
    let lateReplacements = 0;
    offline.announcedHeaders.on(() => {
      lateHeaders++;
    });
    offline.announcedTickets.on(() => {
      lateTickets++;
    });
    offline.ticketPoolReplacements.on(() => {
      lateReplacements++;
    });
    offline.announcedHeaders.onceDone(() => {
      doneCount++;
    });

    const block = reencodeAsView(Block.Codec, emptyBlock(), tinyChainSpec);
    const header = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header.view());
    const tickets = TicketsMessage.create({ epochIndex: tryAsEpoch(6), tickets: [] });

    await network.sendFinish();
    await network.sendNewHeader(header);
    await authorshipTx.sendTickets(tickets);
    await authorshipTx.sendReplaceTicketPool(tickets);

    assert.strictEqual(doneCount, 1);
    assert.strictEqual(lateHeaders, 0);
    assert.strictEqual(lateTickets, 0);
    assert.strictEqual(lateReplacements, 0);

    network.destroy();
    authorshipRx.destroy();
    authorshipTx.destroy();
  });

  it("keeps @typeberry/networking-offline and @typeberry/crypto/browser.js browser-safe", () => {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const repoRoot = path.resolve(thisDir, "../../..");
    const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
    const forbiddenPackages = new Set(["@typeberry/native", "@noble/ed25519"]);

    const entryFiles = [
      path.join(repoRoot, "packages/jam/networking-offline/index.ts"),
      path.join(repoRoot, "packages/core/crypto/browser.ts"),
    ];

    const visited = new Set<string>();
    const violations: string[] = [];

    const extractRuntimeSpecifiers = (filePath: string): string[] => {
      const source = fs
        .readFileSync(filePath, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      const specifiers: string[] = [];
      const stmtRegex = /(?:^|\n)\s*(import|export)\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
      for (const match of source.matchAll(stmtRegex)) {
        const clause = match[2].trim();
        const spec = match[3];
        if (clause.startsWith("type ") || clause.startsWith("type{")) {
          continue;
        }
        if (clause.startsWith("{") && clause.endsWith("}")) {
          const items = clause
            .slice(1, -1)
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s.length > 0);
          if (items.length > 0 && items.every((item) => item.startsWith("type "))) {
            continue;
          }
        }
        specifiers.push(spec);
      }
      const sideEffectRegex = /(?:^|\n)\s*import\s+["']([^"']+)["']/g;
      for (const match of source.matchAll(sideEffectRegex)) {
        specifiers.push(match[1]);
      }
      return specifiers;
    };

    const resolveWorkspaceFile = (fromFile: string, specifier: string): string | null => {
      if (specifier.startsWith(".")) {
        const base = path.resolve(path.dirname(fromFile), specifier);
        const candidates = [base.replace(/\.js$/, ".ts"), base, path.join(base, "index.ts")];
        for (const candidate of candidates) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return candidate;
          }
        }
        return null;
      }

      if (specifier.startsWith("@typeberry/")) {
        const parts = specifier.split("/");
        const pkgName = `${parts[0]}/${parts[1]}`;
        const subpath = parts.slice(2).join("/");
        const pkgDir = fs.realpathSync(path.join(repoRoot, "node_modules", pkgName));
        if (subpath.length === 0) {
          const pkgJson: unknown = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
          const mainField: unknown =
            typeof pkgJson === "object" && pkgJson !== null ? Reflect.get(pkgJson, "main") : undefined;
          const mainFile = typeof mainField === "string" ? mainField : "index.ts";
          return path.join(pkgDir, mainFile);
        }
        const target = path.join(pkgDir, subpath.replace(/\.js$/, ".ts"));
        if (fs.existsSync(target) && fs.statSync(target).isFile()) {
          return target;
        }
      }

      return null;
    };

    const walk = (filePath: string) => {
      const canonical = fs.realpathSync(filePath);
      if (visited.has(canonical)) {
        return;
      }
      visited.add(canonical);

      for (const specifier of extractRuntimeSpecifiers(canonical)) {
        if (specifier.startsWith("node:") || nodeBuiltins.has(specifier) || forbiddenPackages.has(specifier)) {
          violations.push(`${path.relative(repoRoot, canonical)} -> ${specifier}`);
          continue;
        }
        const resolved = resolveWorkspaceFile(canonical, specifier);
        if (resolved !== null) {
          walk(resolved);
        }
      }
    };

    for (const entry of entryFiles) {
      walk(entry);
    }

    assert.ok(visited.size > 10, `Expected full runtime graph traversal, visited only ${visited.size} files`);
    assert.deepStrictEqual(violations, []);
  });
});
