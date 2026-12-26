import type { ChainSpec } from "@typeberry/config";
import type { Blake2b } from "@typeberry/crypto";
import type { BlocksDb } from "../blocks.js";
import type { RootDb } from "../root.js";
import type { SerializedStatesDb } from "../serialized-states-db.js";
import { FjallBlocks } from "./blocks.js";
import { openHybridSerializedStates } from "./hybrid-states.js";
import { FjallRoot } from "./root.js";
import { FjallStates } from "./states.js";

export * from "./blocks.js";
export * from "./hybrid-states.js";
export * from "./root.js";
export * from "./states.js";

export type FjallRootDbOptions = {
  chainSpec: ChainSpec;
  blake2b: Blake2b;
  dbPath: string;
  readOnly?: boolean;
  ephemeral?: boolean;
  hybrid?: boolean;
  sharedRoot?: FjallRoot;
};

/** Fjall-backed root database owning (or borrowing) a {@link FjallRoot} keyspace. */
export class FjallRootDb implements RootDb<BlocksDb, SerializedStatesDb> {
  private constructor(
    private readonly root: FjallRoot,
    private readonly blocks: FjallBlocks,
    private readonly states: SerializedStatesDb,
    private readonly ownsRoot: boolean,
  ) {}

  static async open(options: FjallRootDbOptions): Promise<FjallRootDb> {
    const ownsRoot = options.sharedRoot === undefined;
    const root =
      options.sharedRoot ??
      (await FjallRoot.open(options.dbPath, {
        readOnly: options.readOnly,
        ephemeral: options.ephemeral,
      }));
    try {
      const blocks = await FjallBlocks.open(options.chainSpec, root);
      const states =
        options.hybrid === true
          ? await openHybridSerializedStates({
              spec: options.chainSpec,
              blake2b: options.blake2b,
              sharedRoot: root,
              ephemeral: options.ephemeral,
            })
          : await FjallStates.open(options.chainSpec, options.blake2b, root);
      return new FjallRootDb(root, blocks, states, ownsRoot);
    } catch (e) {
      if (ownsRoot) {
        await root.close();
      }
      throw e;
    }
  }

  getBlocksDb(): BlocksDb {
    return this.blocks;
  }

  getStatesDb(): SerializedStatesDb {
    return this.states;
  }

  async close(): Promise<void> {
    await this.blocks.close();
    await this.states.close();
    if (this.ownsRoot) {
      await this.root.close();
    }
  }
}
