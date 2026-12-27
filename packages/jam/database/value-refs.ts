import type { HeaderHash } from "@typeberry/block";
import { HashDictionary } from "@typeberry/collections";
import type { ValueHash } from "@typeberry/crypto";

/** The value hashes a single block introduced and stopped referencing. */
export interface ValueDelta {
  inserted: ValueHash[];
  removed: ValueHash[];
}

/**
 * Mutable in-memory refcounter for content-addressed values.
 *
 * Tracks:
 * - `finalized`: references held by the finalized-tip state;
 * - `pending`: speculative references held by unfinalized blocks.
 *
 * A value is removable when both counts reach zero.
 */
export class ValueRefs {
  private readonly finalized: HashDictionary<ValueHash, number> = HashDictionary.new();
  private readonly pending: HashDictionary<ValueHash, number> = HashDictionary.new();
  private readonly deltas: HashDictionary<HeaderHash, ValueDelta> = HashDictionary.new();

  /** Record values referenced by the initial finalized state. */
  onInitial(inserted: ValueHash[]): void {
    for (const v of inserted) {
      inc(this.finalized, v);
    }
  }

  /** Record a freshly imported unfinalized block (duplicate header is a no-op). */
  onImport(header: HeaderHash, delta: ValueDelta): void {
    if (this.deltas.has(header)) {
      return;
    }
    this.deltas.set(header, delta);
    for (const v of delta.inserted) {
      inc(this.pending, v);
    }
  }

  /** Commit newly finalized blocks (ancestor-first) and return unreferenced value hashes. */
  commitFinalized(headers: HeaderHash[]): ValueHash[] {
    const candidates = HashDictionary.new<ValueHash, ValueHash>();
    for (const header of headers) {
      const delta = this.deltas.get(header);
      if (delta === undefined) {
        continue;
      }
      for (const v of delta.inserted) {
        inc(this.finalized, v);
        dec(this.pending, v);
        candidates.set(v, v);
      }
      for (const v of delta.removed) {
        dec(this.finalized, v);
        candidates.set(v, v);
      }
      this.deltas.delete(header);
    }
    return this.collectZeroRefs(candidates);
  }

  /** Release speculative references of a discarded unfinalized block. */
  releaseUnfinalized(header: HeaderHash): ValueHash[] {
    const delta = this.deltas.get(header);
    if (delta === undefined) {
      return [];
    }
    const candidates = HashDictionary.new<ValueHash, ValueHash>();
    for (const v of delta.inserted) {
      dec(this.pending, v);
      candidates.set(v, v);
    }
    this.deltas.delete(header);
    return this.collectZeroRefs(candidates);
  }

  private collectZeroRefs(candidates: HashDictionary<ValueHash, ValueHash>): ValueHash[] {
    const removable: ValueHash[] = [];
    for (const v of candidates.values()) {
      if ((this.finalized.get(v) ?? 0) === 0 && (this.pending.get(v) ?? 0) === 0) {
        removable.push(v);
      }
    }
    return removable;
  }
}

function inc(store: HashDictionary<ValueHash, number>, hash: ValueHash): void {
  store.set(hash, (store.get(hash) ?? 0) + 1);
}

function dec(store: HashDictionary<ValueHash, number>, hash: ValueHash): void {
  const next = (store.get(hash) ?? 0) - 1;
  if (next <= 0) {
    store.delete(hash);
  } else {
    store.set(hash, next);
  }
}
