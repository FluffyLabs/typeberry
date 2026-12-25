import { type ServiceGas, type ServiceId, tryAsServiceGas } from "@typeberry/block";
import type { BytesBlob } from "@typeberry/bytes";
import type { ChainSpec } from "@typeberry/config";
import type { PartialState } from "./externalities/partial-state.js";
import {
  type ProgramCounter,
  type RefineExternalities,
  tryAsProgramCounter,
} from "./externalities/refine-externalities.js";
import type { HostCallHandler } from "./host-call-handler.js";
import { prepareAccumulateHandlers } from "./host-calls/accumulate.js";
import {
  type AccountsInfo,
  type AccountsLookup,
  type AccountsRead,
  type AccountsWrite,
  fetchHostCall,
  gasHostCall,
  type IAccumulateFetch,
  type IIsAuthorizedFetch,
  type IRefineFetch,
  infoHostCall,
  logHostCall,
  lookupHostCall,
  missingHostCall,
  readHostCall,
  writeHostCall,
} from "./host-calls/general.js";
import { prepareRefineHandlers } from "./host-calls/refine.js";
import { HostCalls } from "./host-calls.js";
import { HostCallsExecutor } from "./host-calls-executor.js";
import { tryAsGas } from "./interface.js";

export type RefineHostCallExternalities = {
  refine: RefineExternalities;
  fetchExternalities: IRefineFetch;
};

export type AccumulateHostCallExternalities = {
  partialState: PartialState;
  fetchExternalities: IAccumulateFetch;
  serviceExternalities: AccountsInfo & AccountsLookup & AccountsWrite & AccountsRead;
};

export type IsAuthorizedHostCallExternalities = {
  fetchExternalities: IIsAuthorizedFetch;
};

const ENTRYPOINT = {
  IS_AUTHORIZED: tryAsProgramCounter(0),
  REFINE: tryAsProgramCounter(0),
  ACCUMULATE: tryAsProgramCounter(5),
} as const;

export class PvmExecutor {
  private readonly pvm: HostCallsExecutor;

  private constructor(
    private readonly serviceCode: BytesBlob,
    hostCallHandlers: HostCallHandler[],
    private readonly entrypoint: ProgramCounter,
  ) {
    const hostCalls = HostCalls.new({
      missing: missingHostCall(),
      handlers: hostCallHandlers,
    });
    this.pvm = HostCallsExecutor.new(hostCalls);
  }

  async run(args: BytesBlob, gas: ServiceGas) {
    const ret = await this.pvm.runProgram(this.serviceCode.raw, args.raw, Number(this.entrypoint), tryAsGas(gas));
    return {
      ...ret,
      consumedGas: tryAsServiceGas(ret.consumedGas),
    };
  }

  static createRefineExecutor(
    serviceId: ServiceId,
    serviceCode: BytesBlob,
    externalities: RefineHostCallExternalities,
  ) {
    const handlers: HostCallHandler[] = [
      ...prepareRefineHandlers(externalities.refine),
      logHostCall(serviceId),
      gasHostCall(serviceId),
      fetchHostCall(serviceId, externalities.fetchExternalities),
    ];
    return new PvmExecutor(serviceCode, handlers, ENTRYPOINT.REFINE);
  }

  static createIsAuthorizedExecutor(
    serviceId: ServiceId,
    serviceCode: BytesBlob,
    externalities: IsAuthorizedHostCallExternalities,
  ) {
    const handlers: HostCallHandler[] = [
      logHostCall(serviceId),
      gasHostCall(serviceId),
      fetchHostCall(serviceId, externalities.fetchExternalities),
    ];
    return new PvmExecutor(serviceCode, handlers, ENTRYPOINT.IS_AUTHORIZED);
  }

  static createAccumulateExecutor(
    serviceId: ServiceId,
    serviceCode: BytesBlob,
    externalities: AccumulateHostCallExternalities,
    chainSpec: ChainSpec,
  ) {
    const handlers: HostCallHandler[] = [
      ...prepareAccumulateHandlers(serviceId, externalities.partialState, chainSpec),
      logHostCall(serviceId),
      gasHostCall(serviceId),
      readHostCall(serviceId, externalities.serviceExternalities),
      writeHostCall(serviceId, externalities.serviceExternalities),
      fetchHostCall(serviceId, externalities.fetchExternalities),
      lookupHostCall(serviceId, externalities.serviceExternalities),
      infoHostCall(serviceId, externalities.serviceExternalities),
    ];
    return new PvmExecutor(serviceCode, handlers, ENTRYPOINT.ACCUMULATE);
  }
}
