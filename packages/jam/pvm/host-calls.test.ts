import assert from "node:assert";
import { describe, it } from "node:test";
import {
  SEGMENT_BYTES,
  type Segment,
  tryAsSegmentIndex,
  tryAsServiceGas,
  tryAsServiceId,
  tryAsTimeSlot,
} from "@typeberry/block";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { tinyChainSpec } from "@typeberry/config";
import { HASH_SIZE } from "@typeberry/hash";
import { tryAsU32, tryAsU64 } from "@typeberry/numbers";
import { ServiceAccountInfo } from "@typeberry/state";
import { OK, Result } from "@typeberry/utils";
import {
  EjectError,
  NewServiceError,
  type PartialState,
  PreimageStatusKind,
  ProvidePreimageError,
  RequestPreimageError,
  TransferError,
  UpdatePrivilegesError,
} from "./externalities/partial-state.js";
import {
  MemoryOperation,
  PagesError,
  PeekPokeError,
  type RefineExternalities,
  SegmentExportError,
} from "./externalities/refine-externalities.js";
import { PvmExecution } from "./host-call-handler.js";
import { HostCallRegisters } from "./host-call-registers.js";
import {
  blessHostCall,
  checkpointHostCall,
  ejectHostCall,
  forgetHostCall,
  newServiceHostCall,
  provideHostCall,
  queryHostCall,
  solicitHostCall,
  transferHostCall,
  upgradeHostCall,
  yieldHostCall,
} from "./host-calls/accumulate.js";
import {
  FetchContext,
  fetchHostCall,
  gasHostCall,
  type IAccumulateFetch,
  infoHostCall,
  lookupHostCall,
  readHostCall,
  writeHostCall,
} from "./host-calls/general.js";
import {
  exportHostCall,
  expungeHostCall,
  historicalLookupHostCall,
  invokeHostCall,
  machineHostCall,
  pagesHostCall,
  peekHostCall,
  pokeHostCall,
} from "./host-calls/refine.js";
import { HostCallResult } from "./host-calls/results.js";
import { NO_OF_REGISTERS, REGISTER_BYTE_SIZE, Status, tryAsBigGas } from "./interface.js";
import { TestGasCounter, TestMemory } from "./test-helpers.js";

const SERVICE_ID = tryAsServiceId(42);
const BASE_ADDR = 0x1_0000;
const OTHER_ADDR = 0x2_0000;

function makePartialStateStub(overrides: Partial<PartialState> = {}): PartialState {
  return {
    checkPreimageStatus: () => null,
    requestPreimage: () => Result.ok(OK),
    forgetPreimage: () => Result.ok(OK),
    eject: () => Result.ok(OK),
    transfer: () => Result.ok(OK),
    newService: () => Result.ok(tryAsServiceId(100)),
    upgradeService: () => {},
    updateValidatorsData: () => Result.ok(OK),
    checkpoint: () => {},
    updateAuthorizationQueue: () => Result.ok(OK),
    updatePrivilegedServices: () => Result.ok(OK),
    yield: () => {},
    providePreimage: () => Result.ok(OK),
    ...overrides,
  };
}

function makeRefineStub(overrides: Partial<RefineExternalities> = {}): RefineExternalities {
  return {
    getExportedSegments: () => [],
    machineExpunge: async () => Result.ok(0n as never),
    machinePeekFrom: async () => Result.ok(OK),
    machinePokeInto: async () => Result.ok(OK),
    machineInit: async () => Result.ok(7n as never),
    machineInvoke: async () =>
      Result.ok({
        result: { status: Status.HALT },
        gas: tryAsBigGas(50n),
        registers: HostCallRegisters.empty(),
      }),
    exportSegment: () => Result.ok(tryAsSegmentIndex(3)),
    historicalLookup: async () => BytesBlob.blobFrom(new Uint8Array([1, 2, 3, 4])),
    machinePages: async () => Result.ok(OK),
    ...overrides,
  };
}

describe("general host calls", () => {
  it("gas writes remaining gas to r7", () => {
    const gas = new TestGasCounter(1234n);
    const regs = HostCallRegisters.empty();
    const mem = new TestMemory().toHostCallMemory();
    assert.strictEqual(gasHostCall(SERVICE_ID).execute(gas, regs, mem), undefined);
    assert.strictEqual(regs.get(7), 1234n);
  });

  it("read and write round-trip storage values and handle missing keys", () => {
    const store = new Map<string, BytesBlob>();
    const key = new Uint8Array([1, 2, 3]);
    const val = new Uint8Array([9, 8, 7, 6]);
    const mem = new TestMemory()
      .setWriteablePages(BASE_ADDR, BASE_ADDR + 0x2000)
      .setWriteablePages(OTHER_ADDR, OTHER_ADDR + 0x2000);
    mem.store(tryAsU32(BASE_ADDR), key);
    mem.store(tryAsU32(OTHER_ADDR), val);
    const hcMem = mem.toHostCallMemory();
    const gas = new TestGasCounter(1000n);

    const writeRegs = HostCallRegisters.empty();
    writeRegs.set(7, tryAsU64(BASE_ADDR));
    writeRegs.set(8, tryAsU64(key.length));
    writeRegs.set(9, tryAsU64(OTHER_ADDR));
    writeRegs.set(10, tryAsU64(val.length));
    const write = writeHostCall(SERVICE_ID, {
      write: (k, v) => {
        const prev = store.get(k.toString())?.length ?? null;
        if (v === null) {
          store.delete(k.toString());
        } else {
          store.set(k.toString(), v);
        }
        return Result.ok(prev);
      },
    });
    assert.strictEqual(write.execute(gas, writeRegs, hcMem), undefined);
    assert.strictEqual(writeRegs.get(7), HostCallResult.NONE);

    const readRegs = HostCallRegisters.empty();
    readRegs.set(7, HostCallResult.NONE);
    readRegs.set(8, tryAsU64(BASE_ADDR));
    readRegs.set(9, tryAsU64(key.length));
    readRegs.set(10, tryAsU64(OTHER_ADDR + 0x100));
    readRegs.set(11, tryAsU64(0n));
    readRegs.set(12, tryAsU64(val.length));
    const read = readHostCall(SERVICE_ID, {
      read: (_sid, k) => store.get(k.toString()) ?? null,
    });
    assert.strictEqual(read.execute(gas, readRegs, hcMem), undefined);
    assert.strictEqual(readRegs.get(7), BigInt(val.length));
    assert.deepStrictEqual(mem.loadBytes(OTHER_ADDR + 0x100, val.length), val);

    // Missing key returns NONE
    mem.store(tryAsU32(BASE_ADDR), new Uint8Array([99, 99, 99]));
    readRegs.set(7, HostCallResult.NONE);
    assert.strictEqual(read.execute(gas, readRegs, hcMem), undefined);
    assert.strictEqual(readRegs.get(7), HostCallResult.NONE);
  });

  it("lookup returns preimage bytes or NONE and panics on bad hash pointer", () => {
    const hashBytes = Bytes.fill(HASH_SIZE, 0xaa);
    const hash = hashBytes.asOpaque();
    const preimage = new Uint8Array([42, 43, 44]);
    const mem = new TestMemory().setWriteablePages(BASE_ADDR, BASE_ADDR + 0x1000);
    mem.store(tryAsU32(BASE_ADDR), hashBytes.raw);
    const hcMem = mem.toHostCallMemory();
    const gas = new TestGasCounter(1000n);
    const lookup = lookupHostCall(SERVICE_ID, {
      lookup: (_sid, h) => (h.isEqualTo(hash) ? BytesBlob.blobFrom(preimage) : null),
    });

    const regs = HostCallRegisters.empty();
    regs.set(7, HostCallResult.NONE);
    regs.set(8, tryAsU64(BASE_ADDR));
    regs.set(9, tryAsU64(BASE_ADDR + 0x100));
    regs.set(10, tryAsU64(0n));
    regs.set(11, tryAsU64(10n));
    assert.strictEqual(lookup.execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), BigInt(preimage.length));
    assert.deepStrictEqual(mem.loadBytes(BASE_ADDR + 0x100, preimage.length), preimage);

    regs.set(8, tryAsU64(0xdead_0000n));
    assert.strictEqual(lookup.execute(gas, regs, hcMem), PvmExecution.Panic);
  });

  it("info encodes service info with threshold balance", () => {
    const info = ServiceAccountInfo.create({
      codeHash: Bytes.fill(HASH_SIZE, 1).asOpaque(),
      balance: tryAsU64(5000n),
      accumulateMinGas: tryAsServiceGas(10n),
      onTransferMinGas: tryAsServiceGas(20n),
      storageUtilisationBytes: tryAsU64(100n),
      storageUtilisationCount: tryAsU32(2),
      gratisStorage: tryAsU64(0n),
      created: tryAsTimeSlot(1),
      lastAccumulation: tryAsTimeSlot(2),
      parentService: tryAsServiceId(0),
    });
    const mem = new TestMemory().setWriteablePages(BASE_ADDR, BASE_ADDR + 0x1000);
    const regs = HostCallRegisters.empty();
    regs.set(7, HostCallResult.NONE);
    regs.set(8, tryAsU64(BASE_ADDR));
    regs.set(9, tryAsU64(0n));
    regs.set(10, tryAsU64(200n));
    const hc = infoHostCall(SERVICE_ID, { getServiceInfo: () => info });
    assert.strictEqual(hc.execute(new TestGasCounter(100n), regs, mem.toHostCallMemory()), undefined);
    assert.strictEqual(regs.get(7), 96n);
  });

  it("fetch returns constants in accumulate context and NONE for unsupported kind", () => {
    const constants = BytesBlob.blobFrom(new Uint8Array([7, 8, 9]));
    const ext: IAccumulateFetch = {
      context: FetchContext.Accumulate,
      constants: () => constants,
      entropy: () => BytesBlob.empty(),
      allTransfersAndOperands: () => null,
      oneTransferOrOperand: () => null,
    };
    const mem = new TestMemory().setWriteablePages(BASE_ADDR, BASE_ADDR + 0x1000);
    const regs = HostCallRegisters.empty();
    regs.set(7, tryAsU64(BASE_ADDR));
    regs.set(8, tryAsU64(0n));
    regs.set(9, tryAsU64(16n));
    regs.set(10, tryAsU64(0n));
    const fetch = fetchHostCall(SERVICE_ID, ext);
    assert.strictEqual(fetch.execute(new TestGasCounter(100n), regs, mem.toHostCallMemory()), undefined);
    assert.strictEqual(regs.get(7), 3n);
    assert.deepStrictEqual(mem.loadBytes(BASE_ADDR, 3), constants.raw);

    regs.set(10, tryAsU64(7n)); // WorkPackage not available in accumulate
    assert.strictEqual(fetch.execute(new TestGasCounter(100n), regs, mem.toHostCallMemory()), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.NONE);
  });
});

describe("accumulate host calls", () => {
  it("checkpoint records gas and calls partialState.checkpoint", () => {
    let called = false;
    const state = makePartialStateStub({
      checkpoint: () => {
        called = true;
      },
    });
    const regs = HostCallRegisters.empty();
    const gas = new TestGasCounter(777n);
    assert.strictEqual(
      checkpointHostCall(SERVICE_ID, state).execute(gas, regs, new TestMemory().toHostCallMemory()),
      undefined,
    );
    assert.strictEqual(called, true);
    assert.strictEqual(regs.get(7), 777n);
  });

  it("yield forwards hash and returns OK", () => {
    const hash = Bytes.fill(HASH_SIZE, 0x11);
    let yielded = Bytes.zero(HASH_SIZE);
    const mem = new TestMemory().setReadablePages(BASE_ADDR, BASE_ADDR + 0x1000, hash.raw);
    const regs = HostCallRegisters.empty();
    regs.set(7, tryAsU64(BASE_ADDR));
    const state = makePartialStateStub({
      yield: (h) => {
        yielded = Bytes.fromBlob(h.raw, HASH_SIZE);
      },
    });
    assert.strictEqual(
      yieldHostCall(SERVICE_ID, state).execute(new TestGasCounter(100n), regs, mem.toHostCallMemory()),
      undefined,
    );
    assert.strictEqual(regs.get(7), HostCallResult.OK);
    assert.ok(yielded.isEqualTo(hash));
  });

  it("bless decodes assigners and auto-accumulate items and maps errors", () => {
    const assignersBytes = new Uint8Array(tinyChainSpec.coresCount * 4);
    const mem = new TestMemory().setReadablePages(BASE_ADDR, BASE_ADDR + 0x1000, assignersBytes);
    const regs = HostCallRegisters.empty();
    regs.set(7, tryAsU64(1n));
    regs.set(8, tryAsU64(BASE_ADDR));
    regs.set(9, tryAsU64(2n));
    regs.set(10, tryAsU64(3n));
    regs.set(11, tryAsU64(BASE_ADDR + 0x100));
    regs.set(12, tryAsU64(0n));

    const okState = makePartialStateStub();
    assert.strictEqual(
      blessHostCall(SERVICE_ID, okState, tinyChainSpec).execute(new TestGasCounter(100n), regs, mem.toHostCallMemory()),
      undefined,
    );
    assert.strictEqual(regs.get(7), HostCallResult.OK);

    const errState = makePartialStateStub({
      updatePrivilegedServices: () => Result.error(UpdatePrivilegesError.UnprivilegedService, () => "nope"),
    });
    assert.strictEqual(
      blessHostCall(SERVICE_ID, errState, tinyChainSpec).execute(
        new TestGasCounter(100n),
        regs,
        mem.toHostCallMemory(),
      ),
      undefined,
    );
    assert.strictEqual(regs.get(7), HostCallResult.HUH);
  });

  it("transfer subtracts gas on OK and maps error codes", () => {
    const mem = new TestMemory().setReadablePages(BASE_ADDR, BASE_ADDR + 0x1000);
    const regs = HostCallRegisters.empty();
    regs.set(7, tryAsU64(5n));
    regs.set(8, tryAsU64(100n));
    regs.set(9, tryAsU64(25n));
    regs.set(10, tryAsU64(BASE_ADDR));
    const gas = new TestGasCounter(100n);
    assert.strictEqual(
      transferHostCall(SERVICE_ID, makePartialStateStub()).execute(gas, regs, mem.toHostCallMemory()),
      undefined,
    );
    assert.strictEqual(regs.get(7), HostCallResult.OK);
    assert.strictEqual(gas.get(), 75n);

    const errState = makePartialStateStub({
      transfer: () => Result.error(TransferError.BalanceBelowThreshold, () => "low balance"),
    });
    assert.strictEqual(transferHostCall(SERVICE_ID, errState).execute(gas, regs, mem.toHostCallMemory()), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.CASH);
  });

  it("new, upgrade, eject, query, solicit, forget, and provide handle results", () => {
    const hash = Bytes.fill(HASH_SIZE, 0x22);
    const mem = new TestMemory().setReadablePages(BASE_ADDR, BASE_ADDR + 0x1000, hash.raw);
    const hcMem = mem.toHostCallMemory();
    const gas = new TestGasCounter(100n);

    const regs = HostCallRegisters.empty();
    regs.set(7, tryAsU64(BASE_ADDR));
    assert.strictEqual(newServiceHostCall(SERVICE_ID, makePartialStateStub()).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), 100n);

    regs.set(7, tryAsU64(BASE_ADDR));
    const cashNew = makePartialStateStub({
      newService: () => Result.error(NewServiceError.InsufficientFunds, () => "no cash"),
    });
    assert.strictEqual(newServiceHostCall(SERVICE_ID, cashNew).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.CASH);

    regs.set(7, tryAsU64(BASE_ADDR));
    assert.strictEqual(upgradeHostCall(SERVICE_ID, makePartialStateStub()).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.OK);

    regs.set(7, tryAsU64(99n));
    regs.set(8, tryAsU64(BASE_ADDR));
    const ejectErr = makePartialStateStub({
      eject: () => Result.error(EjectError.InvalidPreimage, () => "bad"),
    });
    assert.strictEqual(ejectHostCall(SERVICE_ID, ejectErr).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.HUH);

    regs.set(7, tryAsU64(BASE_ADDR));
    regs.set(8, tryAsU64(32n));
    const queryState = makePartialStateStub({
      checkPreimageStatus: () => ({ status: PreimageStatusKind.Available, data: [tryAsTimeSlot(9)] }),
    });
    assert.strictEqual(queryHostCall(SERVICE_ID, queryState).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), (9n << 32n) + 1n);

    regs.set(7, tryAsU64(BASE_ADDR));
    const solicitErr = makePartialStateStub({
      requestPreimage: () => Result.error(RequestPreimageError.InsufficientFunds, () => "full"),
    });
    assert.strictEqual(solicitHostCall(SERVICE_ID, solicitErr).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.FULL);

    regs.set(7, tryAsU64(BASE_ADDR));
    assert.strictEqual(forgetHostCall(SERVICE_ID, makePartialStateStub()).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.OK);

    regs.set(7, HostCallResult.NONE);
    regs.set(8, tryAsU64(BASE_ADDR));
    regs.set(9, tryAsU64(4n));
    const provideErr = makePartialStateStub({
      providePreimage: () => Result.error(ProvidePreimageError.WasNotRequested, () => "nope"),
    });
    assert.strictEqual(provideHostCall(SERVICE_ID, provideErr).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.HUH);
  });
});

describe("refine host calls", () => {
  it("export copies segment bytes and maps FULL error", () => {
    let exported: Segment | null = null;
    const mem = new TestMemory().setReadablePages(BASE_ADDR, BASE_ADDR + 0x2000, new Uint8Array([1, 2, 3]));
    const regs = HostCallRegisters.empty();
    regs.set(7, tryAsU64(BASE_ADDR));
    regs.set(8, tryAsU64(3n));
    const ext = makeRefineStub({
      exportSegment: (seg) => {
        exported = seg;
        return Result.ok(tryAsSegmentIndex(5));
      },
    });
    assert.strictEqual(exportHostCall(ext).execute(new TestGasCounter(100n), regs, mem.toHostCallMemory()), undefined);
    assert.strictEqual(regs.get(7), 5n);
    assert.strictEqual((exported as unknown as Segment).length, SEGMENT_BYTES);

    regs.set(7, tryAsU64(BASE_ADDR));
    const fullExt = makeRefineStub({
      exportSegment: () => Result.error(SegmentExportError, () => "full"),
    });
    assert.strictEqual(
      exportHostCall(fullExt).execute(new TestGasCounter(100n), regs, mem.toHostCallMemory()),
      undefined,
    );
    assert.strictEqual(regs.get(7), HostCallResult.FULL);
  });

  it("machine, peek, poke, pages, invoke, expunge, and historicalLookup work", async () => {
    const hash = Bytes.fill(HASH_SIZE, 0x33);
    const mem = new TestMemory().setWriteablePages(BASE_ADDR, BASE_ADDR + 0x2000, hash.raw);
    const hcMem = mem.toHostCallMemory();
    const gas = new TestGasCounter(100n);
    const ext = makeRefineStub();

    const regs = HostCallRegisters.empty();
    regs.set(7, tryAsU64(BASE_ADDR));
    regs.set(8, tryAsU64(10n));
    regs.set(9, tryAsU64(0n));
    assert.strictEqual(await machineHostCall(ext).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), 7n);

    regs.set(7, tryAsU64(7n));
    assert.strictEqual(await peekHostCall(ext).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.OK);

    const oobExt = makeRefineStub({
      machinePokeInto: async () => Result.error(PeekPokeError.DestinationPageFault, () => "oob"),
    });
    assert.strictEqual(await pokeHostCall(oobExt).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.OOB);

    regs.set(10, tryAsU64(MemoryOperation.Read));
    const badPages = makeRefineStub({
      machinePages: async () => Result.error(PagesError.InvalidPage, () => "huh"),
    });
    assert.strictEqual(await pagesHostCall(badPages).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), HostCallResult.HUH);

    // invoke reads and writes 8-byte gas + 13*8-byte registers struct
    const invokeBuf = new Uint8Array(8 + NO_OF_REGISTERS * REGISTER_BYTE_SIZE);
    mem.store(tryAsU32(BASE_ADDR + 0x100), invokeBuf);
    regs.set(7, tryAsU64(7n));
    regs.set(8, tryAsU64(BASE_ADDR + 0x100));
    assert.strictEqual(await invokeHostCall(ext).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), BigInt(Status.HALT));

    regs.set(7, tryAsU64(7n));
    assert.strictEqual(await expungeHostCall(ext).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), 0n);

    regs.set(7, HostCallResult.NONE);
    regs.set(8, tryAsU64(BASE_ADDR));
    regs.set(9, tryAsU64(BASE_ADDR + 0x200));
    regs.set(10, tryAsU64(0n));
    regs.set(11, tryAsU64(10n));
    assert.strictEqual(await historicalLookupHostCall(ext).execute(gas, regs, hcMem), undefined);
    assert.strictEqual(regs.get(7), 4n);
    assert.deepStrictEqual(mem.loadBytes(BASE_ADDR + 0x200, 4), new Uint8Array([1, 2, 3, 4]));
  });
});
