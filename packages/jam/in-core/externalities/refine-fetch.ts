import type { Segment, SegmentIndex } from "@typeberry/block";
import type { WorkItemExtrinsic } from "@typeberry/block/work-item.js";
import { Bytes, type BytesBlob } from "@typeberry/bytes";
import type { KnownSizeArray } from "@typeberry/collections";
import type { ChainSpec } from "@typeberry/config";
import { HASH_SIZE } from "@typeberry/hash";
import type { U64 } from "@typeberry/numbers";
import { general } from "@typeberry/pvm";
import { u64ToArrayIndex, type WorkPackageFetchData } from "@typeberry/transition/externalities/fetch-externalities.js";
import { IsAuthorizedFetchExternalities } from "./is-authorized-fetch.js";

export type ImportedSegment = {
  index: SegmentIndex;
  data: Segment;
};

export type PerWorkItem<T> = KnownSizeArray<T, "for each work item">;

export type RefineFetchData = {
  packageData: WorkPackageFetchData;
  currentWorkItemIndex: number;
  imports: PerWorkItem<ImportedSegment[]>;
  extrinsics: PerWorkItem<WorkItemExtrinsic[]>;
  authorizerTrace: BytesBlob;
};

/** Reuses `IsAuthorizedFetchExternalities` for all shared work-package fetch kinds (0, 7-13). */
export class RefineFetchExternalities implements general.IRefineFetch {
  readonly context = general.FetchContext.Refine;
  private readonly base: IsAuthorizedFetchExternalities;

  constructor(
    chainSpec: ChainSpec,
    private readonly data: RefineFetchData,
  ) {
    this.base = new IsAuthorizedFetchExternalities(chainSpec, data.packageData);
  }

  constants(): BytesBlob {
    return this.base.constants();
  }

  entropy(): BytesBlob {
    return Bytes.zero(HASH_SIZE);
  }

  authorizerTrace(): BytesBlob {
    return this.data.authorizerTrace;
  }

  workItemExtrinsic(workItem: U64 | null, index: U64): BytesBlob | null {
    const itemIdx =
      workItem === null ? this.data.currentWorkItemIndex : u64ToArrayIndex(workItem, this.data.extrinsics.length);
    if (itemIdx === null) {
      return null;
    }
    const perItem = this.data.extrinsics[itemIdx];
    const xIdx = u64ToArrayIndex(index, perItem.length);
    return xIdx === null ? null : perItem[xIdx];
  }

  workItemImport(workItem: U64 | null, index: U64): BytesBlob | null {
    const itemIdx =
      workItem === null ? this.data.currentWorkItemIndex : u64ToArrayIndex(workItem, this.data.imports.length);
    if (itemIdx === null) {
      return null;
    }
    const perItem = this.data.imports[itemIdx];
    const segIdx = u64ToArrayIndex(index, perItem.length);
    return segIdx === null ? null : perItem[segIdx].data;
  }

  workPackage(): BytesBlob {
    return this.base.workPackage();
  }

  authConfiguration(): BytesBlob {
    return this.base.authConfiguration();
  }

  authToken(): BytesBlob {
    return this.base.authToken();
  }

  refineContext(): BytesBlob {
    return this.base.refineContext();
  }

  allWorkItems(): BytesBlob {
    return this.base.allWorkItems();
  }

  oneWorkItem(workItem: U64): BytesBlob | null {
    return this.base.oneWorkItem(workItem);
  }

  workItemPayload(workItem: U64): BytesBlob | null {
    return this.base.workItemPayload(workItem);
  }
}
