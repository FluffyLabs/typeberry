import { RefineContext } from "@typeberry/block/refine-context.js";
import { WorkPackage } from "@typeberry/block/work-package.js";
import type { BytesBlob } from "@typeberry/bytes";
import { Encoder } from "@typeberry/codec";
import type { ChainSpec } from "@typeberry/config";
import { general } from "@typeberry/pvm";
import {
  getEncodedConstants,
  u64ToArrayIndex,
  type WorkPackageFetchData,
} from "@typeberry/transition/externalities/fetch-externalities.js";
import type { U64 } from "@typeberry/utils";

export class IsAuthorizedFetchExternalities implements general.IIsAuthorizedFetch {
  readonly context = general.FetchContext.IsAuthorized;

  constructor(
    private readonly chainSpec: ChainSpec,
    private readonly pkg: WorkPackageFetchData,
  ) {}

  constants(): BytesBlob {
    return getEncodedConstants(this.chainSpec);
  }

  workPackage(): BytesBlob {
    return Encoder.encodeObject(WorkPackage.Codec, this.pkg.workPackage, this.chainSpec);
  }

  authConfiguration(): BytesBlob {
    return this.pkg.workPackage.authConfiguration;
  }

  authToken(): BytesBlob {
    return this.pkg.workPackage.authToken;
  }

  refineContext(): BytesBlob {
    return Encoder.encodeObject(RefineContext.Codec, this.pkg.workPackage.context, this.chainSpec);
  }

  allWorkItems(): BytesBlob {
    return this.pkg.allWorkItemSummaries;
  }

  oneWorkItem(workItem: U64): BytesBlob | null {
    const idx = u64ToArrayIndex(workItem, this.pkg.workItemSummaries.length);
    return idx === null ? null : (this.pkg.workItemSummaries[idx] ?? null);
  }

  workItemPayload(workItem: U64): BytesBlob | null {
    const items = this.pkg.workPackage.items;
    const idx = u64ToArrayIndex(workItem, items.length);
    return idx === null ? null : (items[idx]?.payload ?? null);
  }
}
