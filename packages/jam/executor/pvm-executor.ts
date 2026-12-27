import { type ServiceGas, type ServiceId, tryAsServiceGas } from "@typeberry/block";
import type { BytesBlob } from "@typeberry/bytes";
import type { ChainSpec, PvmBackend } from "@typeberry/config";
import { accumulate, general, refine } from "@typeberry/jam-host-calls";
import type { PartialState } from "@typeberry/jam-host-calls/externalities/partial-state.js";
import {
  type ProgramCounter,
  type RefineExternalities,
  tryAsProgramCounter,
} from "@typeberry/jam-host-calls/externalities/refine-externalities.js";
import { type HostCallHandler, HostCalls, HostCallsExecutor, PvmInstanceManager } from "@typeberry/pvm-host-calls";
import { type RunProgramAsyncOptions, tryAsGas } from "@typeberry/pvm-interface";

/**
 * Refine-specific host calls with common constructor.
 * https://graypaper.fluffylabs.dev/#/ab2cdbd/2fa7022fa702?v=0.7.2
 */
const REFINE_HOST_CALL_CLASSES = [
  refine.HistoricalLookup,
  refine.Export,
  refine.Machine,
  refine.Peek,
  refine.Poke,
  refine.Pages,
  refine.Invoke,
  refine.Expunge,
];

/**
 * Accumulate-specific host calls with common constructor.
 * https://graypaper.fluffylabs.dev/#/ab2cdbd/30d00130d001?v=0.7.2
 */
const ACCUMULATE_HOST_CALL_CLASSES = [
  accumulate.Bless,
  accumulate.Assign,
  accumulate.Designate,
  accumulate.Checkpoint,
  accumulate.New,
  accumulate.Upgrade,
  accumulate.Transfer,
  accumulate.Eject,
  accumulate.Query,
  accumulate.Solicit,
  accumulate.Forget,
  accumulate.Yield,
  accumulate.Provide,
];

export type RefineHostCallExternalities = {
  refine: RefineExternalities;
  fetchExternalities: general.IRefineFetch;
};

export type AccumulateHostCallExternalities = {
  partialState: PartialState;
  fetchExternalities: general.IAccumulateFetch;
  serviceExternalities: general.AccountsInfo & general.AccountsLookup & general.AccountsWrite & general.AccountsRead;
};

export type IsAuthorizedHostCallExternalities = {
  fetchExternalities: general.IIsAuthorizedFetch;
};

type OnTransferHostCallExternalities = {
  partialState: general.AccountsInfo & general.AccountsLookup & general.AccountsWrite & general.AccountsRead;
  fetchExternalities: general.IFetchExternalities;
};

namespace entrypoint {
  export const IS_AUTHORIZED = tryAsProgramCounter(0);
  export const REFINE = tryAsProgramCounter(0);
  export const ACCUMULATE = tryAsProgramCounter(5);
  /** @deprecated since 0.7.1 */
  export const ON_TRANSFER = tryAsProgramCounter(10);
}

/**
 * PVM exectutor class that prepares PVM together with host call handlers to be run in requested context
 */
export class PvmExecutor {
  private readonly pvm: HostCallsExecutor;
  private hostCalls: HostCalls;

  private constructor(
    private serviceCode: BytesBlob,
    hostCallHandlers: HostCallHandler[],
    private entrypoint: ProgramCounter,
    pvmInstanceManager: PvmInstanceManager,
    private readonly useAsync = false,
  ) {
    this.hostCalls = HostCalls.new({
      missing: new general.Missing(),
      handlers: hostCallHandlers,
    });
    this.pvm = HostCallsExecutor.new(pvmInstanceManager, this.hostCalls);
  }

  private static async prepareBackend(pvm: PvmBackend) {
    return PvmInstanceManager.new(pvm);
  }

  /** Prepare refine host call handlers */
  private static prepareRefineHostCalls(serviceId: ServiceId, externalities: RefineHostCallExternalities) {
    const refineHandlers: HostCallHandler[] = REFINE_HOST_CALL_CLASSES.map((HandlerClass) =>
      HandlerClass.new(externalities.refine),
    );

    /** https://graypaper.fluffylabs.dev/#/ab2cdbd/2fa7022fa702?v=0.7.2 */
    const generalHandlers: HostCallHandler[] = [
      general.LogHostCall.new(serviceId),
      general.GasHostCall.new(serviceId),
      general.Fetch.new(serviceId, externalities.fetchExternalities),
    ];

    return refineHandlers.concat(generalHandlers);
  }

  /** Prepare accumulation host call handlers */
  private static prepareAccumulateHostCalls(
    serviceId: ServiceId,
    externalities: AccumulateHostCallExternalities,
    chainSpec: ChainSpec,
  ) {
    const accumulateHandlers: HostCallHandler[] = ACCUMULATE_HOST_CALL_CLASSES.map((HandlerClass) =>
      HandlerClass.new(serviceId, externalities.partialState, chainSpec),
    );

    /** https://graypaper.fluffylabs.dev/#/ab2cdbd/30d00130d001?v=0.7.2 */
    const generalHandlers: HostCallHandler[] = [
      general.LogHostCall.new(serviceId),
      general.GasHostCall.new(serviceId),
      general.Read.new(serviceId, externalities.serviceExternalities),
      general.Write.new(serviceId, externalities.serviceExternalities),
      general.Fetch.new(serviceId, externalities.fetchExternalities),
      general.Lookup.new(serviceId, externalities.serviceExternalities),
      general.Info.new(serviceId, externalities.serviceExternalities),
    ];

    return accumulateHandlers.concat(generalHandlers);
  }

  /** Prepare is-authorized host call handlers */
  private static prepareIsAuthorizedHostCalls(serviceId: ServiceId, externalities: IsAuthorizedHostCallExternalities) {
    const generalHandlers: HostCallHandler[] = [
      general.LogHostCall.new(serviceId),
      general.GasHostCall.new(serviceId),
      general.Fetch.new(serviceId, externalities.fetchExternalities),
    ];

    return generalHandlers;
  }

  /** Prepare on transfer host call handlers */
  private static prepareOnTransferHostCalls(serviceId: ServiceId, externalities: OnTransferHostCallExternalities) {
    const generalHandlers: HostCallHandler[] = [
      general.LogHostCall.new(serviceId),
      general.GasHostCall.new(serviceId),
      general.Fetch.new(serviceId, externalities.fetchExternalities),
      general.Read.new(serviceId, externalities.partialState),
      general.Write.new(serviceId, externalities.partialState),
      general.Lookup.new(serviceId, externalities.partialState),
      general.Info.new(serviceId, externalities.partialState),
    ];

    return generalHandlers;
  }
  /**
   * Execute provided program
   *
   * @param args additional arguments that will be placed in PVM memory before execution
   * @param gas gas limit
   * @returns `ReturnValue` object containing consumed gas, status and an optional memory slice
   */
  async run(args: BytesBlob, gas: ServiceGas, options?: RunProgramAsyncOptions) {
    const runOpts =
      this.useAsync || options?.signal !== undefined ? { async: true, ...options } : undefined;
    const ret = await this.pvm.runProgram(
      this.serviceCode.raw,
      args.raw,
      Number(this.entrypoint),
      tryAsGas(gas),
      runOpts,
    );
    return {
      ...ret,
      consumedGas: tryAsServiceGas(ret.consumedGas),
    };
  }

  /** A utility function that can be used to prepare refine executor (non-blocking off-event-loop PVM). */
  static async createRefineExecutor(
    serviceId: ServiceId,
    serviceCode: BytesBlob,
    externalities: RefineHostCallExternalities,
    pvm: PvmBackend,
  ) {
    const hostCallHandlers = PvmExecutor.prepareRefineHostCalls(serviceId, externalities);
    const instances = await PvmExecutor.prepareBackend(pvm);
    return new PvmExecutor(serviceCode, hostCallHandlers, entrypoint.REFINE, instances, true);
  }

  /** A utility function that can be used to prepare is-authorized executor (non-blocking off-event-loop PVM). */
  static async createIsAuthorizedExecutor(
    serviceId: ServiceId,
    serviceCode: BytesBlob,
    externalities: IsAuthorizedHostCallExternalities,
    pvm: PvmBackend,
  ) {
    const hostCallHandlers = PvmExecutor.prepareIsAuthorizedHostCalls(serviceId, externalities);
    const instances = await PvmExecutor.prepareBackend(pvm);
    return new PvmExecutor(serviceCode, hostCallHandlers, entrypoint.IS_AUTHORIZED, instances, true);
  }

  /** A utility function that can be used to prepare accumulate executor */
  static async createAccumulateExecutor(
    serviceId: ServiceId,
    serviceCode: BytesBlob,
    externalities: AccumulateHostCallExternalities,
    chainSpec: ChainSpec,
    pvm: PvmBackend,
  ) {
    const hostCallHandlers = PvmExecutor.prepareAccumulateHostCalls(serviceId, externalities, chainSpec);

    const instances = await PvmExecutor.prepareBackend(pvm);
    return new PvmExecutor(serviceCode, hostCallHandlers, entrypoint.ACCUMULATE, instances);
  }

  /** A utility function that can be used to prepare on transfer executor */
  static async createOnTransferExecutor(
    serviceId: ServiceId,
    serviceCode: BytesBlob,
    externalities: OnTransferHostCallExternalities,
    pvm: PvmBackend,
  ) {
    const hostCallHandlers = PvmExecutor.prepareOnTransferHostCalls(serviceId, externalities);
    const instances = await PvmExecutor.prepareBackend(pvm);
    return new PvmExecutor(serviceCode, hostCallHandlers, entrypoint.ON_TRANSFER, instances);
  }
}
