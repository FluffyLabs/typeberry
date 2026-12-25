// Real end-to-end Typeberry Importer benchmark on 300 real W3F binary JAM trace blocks:
//   - test-vectors/w3f-davxy_072/traces/storage (100 blocks)
//   - test-vectors/w3f-davxy_072/traces/fuzzy (200 blocks)
// Runs the FULL Typeberry stack: BlockVerifier + OnChain STF + PVM + State Serialization + StatesDb + Merkle Root + Finality/Pruning.
// Compares original JS StatesDb vs Bloodberry CoW WASM StateStore (both in-memory and Fjall hybrid).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import { Block, emptyBlock } from "@typeberry/block";
import { Decoder, Encoder } from "@typeberry/codec";
import { PvmBackend, tinyChainSpec } from "@typeberry/config";
import { initWasm } from "@typeberry/crypto";
import {
  BloodberrySerializedStates,
  InMemoryBlocks,
  InMemorySerializedStates,
  type SerializedStatesDb,
} from "@typeberry/database";
import { BloodberryHybridStates, HybridSerializedStates } from "@typeberry/database-fjall";
import { Blake2b, keccak, WithHash } from "@typeberry/hash";
import { Importer } from "@typeberry/importer/importer.js";
import { DummyFinalizer } from "@typeberry/importer/finality.js";
import { Level, Logger } from "@typeberry/logger";
import { AnanasInterpreter } from "@typeberry/pvm-interpreter-ananas";
import { StateEntries } from "@typeberry/state-merkleization";
import { StateTransition, StateTransitionGenesis } from "@typeberry/state-vectors";
import { TransitionHasher } from "@typeberry/transition";
import { resultToString } from "@typeberry/utils";

Logger.configureAll("error", Level.ERROR);
await initWasm();

let pvmRunMs = 0;
let pvmResetMs = 0;
let pvmRunCalls = 0;
let pvmResetCalls = 0;
const origRun = AnanasInterpreter.prototype.runProgram;
const origReset = AnanasInterpreter.prototype.resetJam;
AnanasInterpreter.prototype.runProgram = function () {
  const t0 = performance.now();
  origRun.call(this);
  pvmRunMs += performance.now() - t0;
  pvmRunCalls++;
};
AnanasInterpreter.prototype.resetJam = function (...a: Parameters<typeof origReset>) {
  const t0 = performance.now();
  origReset.apply(this, a);
  pvmResetMs += performance.now() - t0;
  pvmResetCalls++;
};

const spec = tinyChainSpec;
const blake2b = await Blake2b.createHasher();
const keccakHasher = await keccak.KeccakHasher.create();
const hasher = TransitionHasher.new(keccakHasher, blake2b);

function loadTraceSuite(dirPath: string) {
  const files = fs
    .readdirSync(dirPath)
    .filter((f) => f.endsWith(".bin"))
    .sort();
  const genFile = files.find((f) => f === "genesis.bin");
  if (!genFile) throw new Error(`Missing genesis.bin in ${dirPath}`);
  const genRaw = fs.readFileSync(path.join(dirPath, genFile));
  const genesis = Decoder.decodeObject(StateTransitionGenesis.Codec, genRaw, spec);
  const genesisBlock = Block.create({ header: genesis.header, extrinsic: emptyBlock().extrinsic });
  const encodedGenesis = Encoder.encodeObject(Block.Codec, genesisBlock, spec);
  const genesisView = Decoder.decodeObject(Block.Codec.View, encodedGenesis, spec);
  const genesisHeaderHash = hasher.header(genesisView.header.view()).hash;
  const genesisEntries = StateEntries.fromEntriesUnsafe(genesis.state.keyvals.map((kv) => [kv.key, kv.value]));

  const steps: Array<{ file: string; tv: StateTransition }> = [];
  for (const f of files) {
    if (f === "genesis.bin") continue;
    const raw = fs.readFileSync(path.join(dirPath, f));
    const tv = Decoder.decodeObject(StateTransition.Codec, raw, spec);
    steps.push({ file: f, tv });
  }
  return { genesisView, genesisHeaderHash, genesisEntries, steps };
}

async function runSuite(
  suiteName: string,
  suite: ReturnType<typeof loadTraceSuite>,
  backendName: string,
  createStates: () => Promise<{ states: SerializedStatesDb; cleanup: () => Promise<void> }>,
) {
  const blocks = InMemoryBlocks.new();
  const { states, cleanup } = await createStates();
  try {
    await blocks.insertBlock(WithHash.new(suite.genesisHeaderHash, suite.genesisView));
    await blocks.setBestHeaderHash(suite.genesisHeaderHash);
    const initRes = await states.insertInitialState(suite.genesisHeaderHash, suite.genesisEntries);
    if (initRes.isError) throw new Error(resultToString(initRes));
    const genState = states.getState(suite.genesisHeaderHash);
    if (!genState) throw new Error("missing genesis state");
    const genRoot = await states.getStateRoot(genState);
    await blocks.setPostStateRoot(suite.genesisHeaderHash, genRoot);

    const importer = Importer.open({
      spec,
      pvm: PvmBackend.Ananas,
      hasher,
      logger: Logger.new("bench", "importer"),
      blocks,
      states,
      options: {
        initGenesisFromAncestry: false,
        finalizer: DummyFinalizer.create(blocks, 4),
        pruneBlocks: true,
      },
    });
    await importer.prepareForNextEpoch();

    let imported = 0;
    let rejected = 0;
    pvmRunMs = 0;
    pvmResetMs = 0;
    pvmRunCalls = 0;
    pvmResetCalls = 0;
    const t0 = performance.now();
    for (const { file, tv } of suite.steps) {
      const expectReject = tv.pre_state.state_root.isEqualTo(tv.post_state.state_root);
      const res = await importer.importBlockWithStateRoot(tv.block);
      if (expectReject) {
        if (res.isOk) {
          throw new Error(`${suiteName}/${file} (${backendName}): expected reject, got ok`);
        }
        rejected++;
      } else {
        if (res.isError) {
          throw new Error(`${suiteName}/${file} (${backendName}): unexpected error: ${resultToString(res)}`);
        }
        if (!res.ok.isEqualTo(tv.post_state.state_root)) {
          throw new Error(
            `${suiteName}/${file} (${backendName}): root mismatch got=${res.ok} want=${tv.post_state.state_root}`,
          );
        }
        imported++;
      }
    }
    const ms = performance.now() - t0;
    console.log(
      `  ${backendName.padEnd(36)} | ${ms.toFixed(1).padStart(7)} ms (${(ms / suite.steps.length).toFixed(2)} ms/blk) | pvmRun=${pvmRunMs.toFixed(1)} ms (${pvmRunCalls}) pvmReset=${pvmResetMs.toFixed(1)} ms (${pvmResetCalls}) | ok=${imported} rej=${rejected}`,
    );
    return ms;
  } finally {
    await states.close();
    await cleanup();
  }
}

const tvRoot = path.resolve(import.meta.dirname, "../../../test-vectors/w3f-davxy_072/traces");
const suites = [
  { name: "traces/storage (100 blks)", data: loadTraceSuite(path.join(tvRoot, "storage")) },
  { name: "traces/fuzzy (200 blks)", data: loadTraceSuite(path.join(tvRoot, "fuzzy")) },
];

for (const { name, data } of suites) {
  console.log(`\n=== END-TO-END Typeberry Importer: ${name} ===`);
  const tJsMem = await runSuite(name, data, "InMemorySerializedStates (JS)", async () => ({
    states: InMemorySerializedStates.withHasher({ chainSpec: spec, blake2b }),
    cleanup: async () => {},
  }));
  const tBbMem = await runSuite(name, data, "BloodberrySerializedStates (WASM)", async () => ({
    states: BloodberrySerializedStates.withHasher({ chainSpec: spec, blake2b }),
    cleanup: async () => {},
  }));

  const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), "tb-imp-orig-"));
  const tJsFjall = await runSuite(name, data, "HybridSerializedStates+Fjall (JS)", async () => ({
    states: await HybridSerializedStates.new({ spec, blake2b, dbPath: tmp1, ephemeral: true }),
    cleanup: async () => fs.rmSync(tmp1, { recursive: true, force: true }),
  }));

  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "tb-imp-bb-"));
  const tBbFjall = await runSuite(name, data, "BloodberryHybridStates+Fjall (WASM)", async () => ({
    states: await BloodberryHybridStates.new({ spec, blake2b, dbPath: tmp2, ephemeral: true }),
    cleanup: async () => fs.rmSync(tmp2, { recursive: true, force: true }),
  }));

  console.log(
    `  -> Speedup (end-to-end Importer): InMem ${(tJsMem / tBbMem).toFixed(2)}x | Fjall-Hybrid ${(tJsFjall / tBbFjall).toFixed(2)}x`,
  );
}
