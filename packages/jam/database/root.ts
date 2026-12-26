import type { ChainSpec } from "@typeberry/config";
import type { Blake2b } from "@typeberry/crypto";
import { type BlocksDb, InMemoryBlocks } from "./blocks.js";
import { InMemorySerializedStates, type SerializedStatesDb } from "./serialized-states-db.js";
import type { StatesDb } from "./states.js";

/** Root database. */
export interface RootDb<TBlocks = BlocksDb, TStates = StatesDb> {
  /** Blocks DB. */
  getBlocksDb(): TBlocks;

  /** States DB. */
  getStatesDb(): TStates;

  /** Close access to the DB. */
  close(): Promise<void>;
}

/** In-memory root database pairing {@link InMemoryBlocks} and {@link InMemorySerializedStates}. */
export class InMemoryRootDb implements RootDb<BlocksDb, SerializedStatesDb> {
  private constructor(
    private readonly blocks: InMemoryBlocks,
    private readonly states: InMemorySerializedStates,
  ) {}

  static open(chainSpec: ChainSpec, blake2b: Blake2b): InMemoryRootDb {
    return new InMemoryRootDb(InMemoryBlocks.new(), InMemorySerializedStates.withHasher({ chainSpec, blake2b }));
  }

  getBlocksDb(): BlocksDb {
    return this.blocks;
  }

  getStatesDb(): SerializedStatesDb {
    return this.states;
  }

  async close(): Promise<void> {
    await this.states.close();
  }
}
