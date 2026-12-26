import type { BytesBlob } from "@typeberry/bytes";
import type { ChainSpec } from "@typeberry/config";
import type { Blake2b, ValueHash } from "@typeberry/crypto";
import { Logger, OK, Result } from "@typeberry/utils";
import { InMemorySerializedStates, type ValuesStore } from "../serialized-states-db.js";
import { StateUpdateError } from "../states.js";
import { FjallRoot, type Partition, toUint8Array } from "./root.js";

const logger = Logger.new(import.meta.filename, "db");

/** Fjall-backed content-addressed values store for hybrid serialized states. */
class FjallValuesStore implements ValuesStore {
  private pendingCleanup: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly root: FjallRoot,
    private readonly values: Partition,
    private readonly ownsRoot: boolean,
  ) {}

  get(key: ValueHash): Uint8Array {
    const val = toUint8Array(this.values.get(key.raw));
    if (val === null) {
      throw new Error(`Missing value at key: ${key}`);
    }
    return val;
  }

  async insertBatch(values: [ValueHash, BytesBlob][]): Promise<Result<OK, StateUpdateError>> {
    if (values.length === 0) {
      return Result.ok(OK);
    }
    try {
      // Flush queued removals first so a re-inserted hash cannot be deleted afterward.
      await this.pendingCleanup;
      await this.values.insertBatch(values.map(([hash, val]) => ({ key: hash.raw, value: val.raw })));
      await this.root.persist();
    } catch (e) {
      logger.error`${e}`;
      return Result.error(StateUpdateError.Commit, () => `Failed to commit values: ${e}`);
    }
    return Result.ok(OK);
  }

  removeValues(hashes: ValueHash[]): void {
    this.pendingCleanup = this.pendingCleanup
      .then(() => Promise.all(hashes.map((v) => this.values.remove(v.raw))))
      .catch((e) => {
        logger.error`Failed to remove unreferenced values: ${e}`;
      });
  }

  diskSizeInBytes(): number | null {
    return this.root.sizeInBytes();
  }

  async close(): Promise<void> {
    await this.pendingCleanup;
    if (this.ownsRoot) {
      await this.root.close();
    }
  }
}

/** Open hybrid serialized states backed by fjall values and in-memory leaf sets. */
export async function openHybridSerializedStates(options: {
  spec: ChainSpec;
  blake2b: Blake2b;
  dbPath?: string;
  sharedRoot?: FjallRoot;
  ephemeral?: boolean;
  cacheSizeBytes?: number;
}): Promise<InMemorySerializedStates> {
  const ownsRoot = options.sharedRoot === undefined;
  let root: FjallRoot;
  if (options.sharedRoot !== undefined) {
    root = options.sharedRoot;
  } else {
    if (options.dbPath === undefined) {
      throw new Error("Either dbPath or sharedRoot is required for hybrid serialized states.");
    }
    root = await FjallRoot.open(options.dbPath, {
      ephemeral: options.ephemeral,
      cacheSizeBytes: options.cacheSizeBytes,
    });
  }
  try {
    const values = await root.writablePartition("values");
    const store = new FjallValuesStore(root, values, ownsRoot);
    return InMemorySerializedStates.withHasher({
      chainSpec: options.spec,
      blake2b: options.blake2b,
      valuesStore: store,
    });
  } catch (e) {
    if (ownsRoot) {
      await root.close();
    }
    throw e;
  }
}
