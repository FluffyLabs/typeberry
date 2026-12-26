// biome-ignore-all lint/suspicious/noConsole: worker bootstrap
import { parentPort } from "node:worker_threads";
import { initWasm } from "@typeberry/crypto";
import { BandernsatchWasm } from "@typeberry/safrole/bandersnatch-wasm.js";
import type { TicketGenRequest, TicketGenResponse } from "./protocol.js";

async function main() {
  if (parentPort === null) {
    throw new Error("ticket-generator bootstrap must run inside a worker thread");
  }
  const port = parentPort;
  await initWasm();
  const bandersnatch = await BandernsatchWasm.new();

  port.on("message", async (req: TicketGenRequest) => {
    try {
      const signatures = await bandersnatch.batchGenerateRingVrfForValidators(
        req.ringKeysData,
        req.proverKeyIndices,
        req.secretSeedsData,
        req.secretSeedDataLen,
        req.inputsData,
        req.vrfInputDataLen,
      );
      const reply: TicketGenResponse = { id: req.id, ok: true, signatures };
      port.postMessage(reply);
    } catch (e) {
      const reply: TicketGenResponse = { id: req.id, ok: false, error: e instanceof Error ? e.message : String(e) };
      port.postMessage(reply);
    }
  });
}

main().catch((e) => {
  console.error("ticket-generator worker failed to start:", e);
  process.exit(1);
});
