import assert from "node:assert";
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type Block, emptyBlock, type HeaderHash, tryAsEpoch } from "@typeberry/block";
import { SignedTicket, tryAsTicketAttempt } from "@typeberry/block/tickets.js";
import { Bytes } from "@typeberry/bytes";
import { BANDERSNATCH_PROOF_BYTES } from "@typeberry/crypto/browser.js";
import { HASH_SIZE, WithHash } from "@typeberry/crypto/hash.js";
import { type AnnouncedHeader, createOfflineNetworking, type TicketsBatch } from "./index.js";

function makeSignedTicket(attempt: number, fillByte: number): SignedTicket {
  return SignedTicket.create({
    attempt: tryAsTicketAttempt(attempt),
    signature: Bytes.fill(BANDERSNATCH_PROOF_BYTES, fillByte).asOpaque<SignedTicket["signature"]>(),
  });
}

describe("OfflineNetworking", () => {
  it("routes all inbound and outbound networking messages", async () => {
    const controller = createOfflineNetworking();
    const block = emptyBlock();
    const receivedBatches: Block[][] = [];
    controller.network.setOnBlocks(async (blocks) => {
      receivedBatches.push(blocks);
    });

    await controller.offline.submitBlock(block);
    await controller.offline.submitBlocks([]);
    await controller.offline.submitBlocks([block, block]);
    assert.deepStrictEqual(receivedBatches, [[block], [], [block, block]]);

    const header: AnnouncedHeader = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header);
    let announcedHeader: AnnouncedHeader | null = null;
    controller.offline.announcedHeaders.once((value) => {
      announcedHeader = value;
    });
    await controller.network.sendNewHeader(header);
    assert.strictEqual(announcedHeader, header);

    const epochIndex = tryAsEpoch(1);
    const tickets: SignedTicket[] = [];
    let announcedTickets: TicketsBatch | null = null;
    controller.offline.announcedTickets.once((value) => {
      announcedTickets = value;
    });
    await controller.network.sendTickets(epochIndex, tickets);
    assert.deepStrictEqual(announcedTickets, { epochIndex, tickets });

    let replacement: TicketsBatch | null = null;
    controller.offline.ticketPoolReplacements.once((value) => {
      replacement = value;
    });
    await controller.network.sendReplaceTicketPool(epochIndex, tickets);
    assert.deepStrictEqual(replacement, { epochIndex, tickets });
    assert.deepStrictEqual(controller.offline.lastTicketPoolReplacement, { epochIndex, tickets });

    const receivedTickets: TicketsBatch[] = [];
    let acceptTickets = true;
    controller.network.setOnReceivedTickets(async (ep, batch) => {
      receivedTickets.push({ epochIndex: ep, tickets: batch });
      return acceptTickets;
    });
    assert.strictEqual(await controller.offline.submitTickets(epochIndex, tickets), true);
    acceptTickets = false;
    assert.strictEqual(await controller.offline.submitTickets(epochIndex, tickets), false);
    assert.deepStrictEqual(receivedTickets, [
      { epochIndex, tickets },
      { epochIndex, tickets },
    ]);

    const doneEvents: string[] = [];
    controller.offline.announcedHeaders.onceDone(() => doneEvents.push("headers"));
    controller.offline.announcedTickets.onceDone(() => doneEvents.push("tickets"));
    controller.offline.ticketPoolReplacements.onceDone(() => doneEvents.push("replacements"));

    const firstFinish = controller.finish();
    assert.strictEqual(controller.finish(), firstFinish);
    await firstFinish;
    assert.deepStrictEqual(doneEvents, ["headers", "tickets", "replacements"]);
    await assert.rejects(controller.offline.submitBlock(block), /Offline networking has finished/);
    await assert.rejects(controller.offline.submitTickets(epochIndex, tickets), /Offline networking has finished/);
  });

  it("defaults to rejecting tickets when onReceivedTickets is omitted", async () => {
    const controller = createOfflineNetworking();
    const accepted = await controller.offline.submitTickets(tryAsEpoch(0), [makeSignedTicket(0, 1)]);
    assert.strictEqual(accepted, false);
    await controller.finish();
  });

  it("isolates submitted ticket batches and signature bytes from caller mutations", async () => {
    let releaseHandler!: () => void;
    const handlerPaused = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });
    let observedBeforeAwait: { attempt: number; firstByte: number }[] = [];
    let observedAfterAwait: { attempt: number; firstByte: number }[] = [];

    const controller = createOfflineNetworking({
      onReceivedTickets: async (_epoch, tickets) => {
        observedBeforeAwait = tickets.map((t) => ({ attempt: t.attempt, firstByte: t.signature.raw[0] }));
        await handlerPaused;
        observedAfterAwait = tickets.map((t) => ({ attempt: t.attempt, firstByte: t.signature.raw[0] }));
        return true;
      },
    });

    const ticket0 = makeSignedTicket(0, 0xaa);
    const ticket1 = makeSignedTicket(1, 0xbb);
    const callerBatch = [ticket0, ticket1];

    const submitted = controller.offline.submitTickets(tryAsEpoch(2), callerBatch);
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

    await controller.finish();
  });

  it("completes cleanup and propagates importer errors even when observers throw", async () => {
    const controller = createOfflineNetworking();
    const block = emptyBlock();
    const header = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header);
    const epochIndex = tryAsEpoch(3);
    const tickets: SignedTicket[] = [];

    let secondHeaderReceived: AnnouncedHeader | null = null;
    let secondTicketsReceived: TicketsBatch | null = null;
    let secondReplacementReceived: TicketsBatch | null = null;

    controller.offline.announcedHeaders.on(() => {
      throw new Error("header observer failed");
    });
    controller.offline.announcedHeaders.on((value) => {
      secondHeaderReceived = value;
    });
    controller.offline.announcedTickets.on(() => {
      throw new Error("tickets observer failed");
    });
    controller.offline.announcedTickets.on((value) => {
      secondTicketsReceived = value;
    });
    controller.offline.ticketPoolReplacements.on(() => {
      throw new Error("replacement observer failed");
    });
    controller.offline.ticketPoolReplacements.on((value) => {
      secondReplacementReceived = value;
    });

    await controller.network.sendNewHeader(header);
    await controller.network.sendTickets(epochIndex, tickets);
    await controller.network.sendReplaceTicketPool(epochIndex, tickets);

    assert.strictEqual(secondHeaderReceived, header);
    assert.deepStrictEqual(secondTicketsReceived, { epochIndex, tickets });
    assert.deepStrictEqual(secondReplacementReceived, { epochIndex, tickets });

    controller.network.setOnBlocks(async () => {
      throw new Error("importer failed");
    });
    await assert.rejects(controller.offline.submitBlock(block), /importer failed/);

    const doneEvents: string[] = [];
    controller.offline.announcedHeaders.onceDone(() => {
      doneEvents.push("headers-1");
      throw new Error("headers onceDone failed");
    });
    controller.offline.announcedHeaders.onceDone(() => {
      doneEvents.push("headers-2");
    });
    controller.offline.announcedTickets.onceDone(() => {
      doneEvents.push("tickets");
    });
    controller.offline.ticketPoolReplacements.onceDone(() => {
      doneEvents.push("replacements");
    });

    await controller.finish();
    assert.deepStrictEqual(doneEvents, ["headers-1", "headers-2", "tickets", "replacements"]);
  });

  it("returns the same promise when finish() is called re-entrantly from onceDone", async () => {
    const controller = createOfflineNetworking();
    let reentrantPromise: Promise<void> | null = null;
    controller.offline.announcedHeaders.onceDone(() => {
      reentrantPromise = controller.finish();
    });

    const firstPromise = controller.finish();
    assert.strictEqual(reentrantPromise, firstPromise);
    await firstPromise;
  });

  it("rejects in-flight submitTickets when finish() is called", async () => {
    let notifyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    let releaseValidation!: () => void;
    const validationGate = new Promise<void>((resolve) => {
      releaseValidation = resolve;
    });

    const controller = createOfflineNetworking({
      onReceivedTickets: async () => {
        notifyStarted();
        await validationGate;
        return true;
      },
    });

    const inFlight = controller.offline.submitTickets(tryAsEpoch(4), []);
    await started;
    await controller.finish();
    releaseValidation();

    await assert.rejects(inFlight, /Offline networking has finished/);
  });

  it("captures an initial ticket pool snapshot sent before listeners attach", async () => {
    const controller = createOfflineNetworking();
    const epochIndex = tryAsEpoch(5);
    const tickets = [makeSignedTicket(0, 0x11)];

    await controller.network.sendReplaceTicketPool(epochIndex, tickets);

    assert.deepStrictEqual(controller.offline.lastTicketPoolReplacement, { epochIndex, tickets });
    await controller.finish();
  });

  it("ignores duplicate finish() and post-finish outbound emissions", async () => {
    const controller = createOfflineNetworking();
    let doneCount = 0;
    controller.offline.announcedHeaders.onceDone(() => {
      doneCount++;
    });

    await controller.finish();
    await controller.offline.finished;

    let lateHeaders = 0;
    let lateTickets = 0;
    let lateReplacements = 0;
    controller.offline.announcedHeaders.on(() => {
      lateHeaders++;
    });
    controller.offline.announcedTickets.on(() => {
      lateTickets++;
    });
    controller.offline.ticketPoolReplacements.on(() => {
      lateReplacements++;
    });
    controller.offline.announcedHeaders.onceDone(() => {
      doneCount++;
    });

    const block = emptyBlock();
    const header = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header);

    await controller.finish();
    await controller.network.sendNewHeader(header);
    await controller.network.sendTickets(tryAsEpoch(6), []);
    await controller.network.sendReplaceTicketPool(tryAsEpoch(6), []);

    assert.strictEqual(doneCount, 1);
    assert.strictEqual(lateHeaders, 0);
    assert.strictEqual(lateTickets, 0);
    assert.strictEqual(lateReplacements, 0);
  });

  it("keeps @typeberry/networking-offline, @typeberry/crypto/browser.js, and @typeberry/block browser-safe", () => {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const repoRoot = path.resolve(thisDir, "../../..");
    const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
    const forbiddenPackages = new Set(["@typeberry/native", "@noble/ed25519"]);

    const entryFiles = [
      path.join(repoRoot, "packages/jam/networking-offline/index.ts"),
      path.join(repoRoot, "packages/core/crypto/browser.ts"),
      path.join(repoRoot, "packages/jam/block/index.ts"),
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
