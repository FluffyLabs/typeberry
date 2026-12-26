import assert from "node:assert";
import { describe, it } from "node:test";
import type { HeaderHash } from "@typeberry/block";
import { Bytes } from "@typeberry/bytes";
import type { ValueHash } from "@typeberry/crypto";
import { HASH_SIZE } from "@typeberry/crypto";
import { type ValueDelta, ValueRefs } from "./value-refs.js";

function vh(n: number): ValueHash {
  return Bytes.fill(HASH_SIZE, n).asOpaque();
}

function hh(n: number): HeaderHash {
  return Bytes.fill(HASH_SIZE, n).asOpaque();
}

class TrackingValues {
  readonly present = new Set<string>();
  write(h: ValueHash): void {
    this.present.add(h.toString());
  }
  remove(hashes: ValueHash[]): void {
    for (const h of hashes) {
      this.present.delete(h.toString());
    }
  }
  has(h: ValueHash): boolean {
    return this.present.has(h.toString());
  }
}

function importBlock(refs: ValueRefs, values: TrackingValues, header: HeaderHash, delta: Partial<ValueDelta>): void {
  const full: ValueDelta = { inserted: delta.inserted ?? [], removed: delta.removed ?? [] };
  for (const v of full.inserted) {
    values.write(v);
  }
  refs.onImport(header, full);
}

describe("ValueRefs", () => {
  it("deletes a value once its only finalized reference is removed", () => {
    const refs = new ValueRefs();
    const values = new TrackingValues();
    const V = vh(1);

    importBlock(refs, values, hh(1), { inserted: [V] });
    values.remove(refs.commitFinalized([hh(1)]));
    assert.ok(values.has(V));

    importBlock(refs, values, hh(2), { removed: [V] });
    values.remove(refs.commitFinalized([hh(2)]));
    assert.ok(!values.has(V));
  });

  it("keeps a value referenced under multiple keys until all references are gone", () => {
    const refs = new ValueRefs();
    const values = new TrackingValues();
    const V = vh(1);

    importBlock(refs, values, hh(1), { inserted: [V] });
    values.remove(refs.commitFinalized([hh(1)]));
    importBlock(refs, values, hh(2), { inserted: [V] });
    values.remove(refs.commitFinalized([hh(2)]));

    importBlock(refs, values, hh(3), { removed: [V] });
    values.remove(refs.commitFinalized([hh(3)]));
    assert.ok(values.has(V));

    importBlock(refs, values, hh(4), { removed: [V] });
    values.remove(refs.commitFinalized([hh(4)]));
    assert.ok(!values.has(V));
  });

  it("keeps a value removed on the finalized chain while an unfinalized fork re-adds it", () => {
    const refs = new ValueRefs();
    const values = new TrackingValues();
    const V = vh(1);

    refs.onInitial([V]);
    values.write(V);

    importBlock(refs, values, hh(10), { removed: [V] });
    importBlock(refs, values, hh(20), { inserted: [V] });

    values.remove(refs.commitFinalized([hh(10)]));
    assert.ok(values.has(V));
  });

  it("collects a value that lived only on a discarded fork", () => {
    const refs = new ValueRefs();
    const values = new TrackingValues();
    const W = vh(2);

    importBlock(refs, values, hh(30), { inserted: [W] });
    const removed = refs.releaseUnfinalized(hh(30));
    values.remove(removed);

    assert.strictEqual(removed.length, 1);
    assert.ok(!values.has(W));
  });

  it("does not touch finalized references when releasing an already finalized header", () => {
    const refs = new ValueRefs();
    const values = new TrackingValues();
    const V = vh(1);

    importBlock(refs, values, hh(1), { inserted: [V] });
    values.remove(refs.commitFinalized([hh(1)]));

    const removed = refs.releaseUnfinalized(hh(1));
    values.remove(removed);

    assert.strictEqual(removed.length, 0);
    assert.ok(values.has(V));
  });

  it("ignores unknown headers in commitFinalized", () => {
    const refs = new ValueRefs();
    assert.strictEqual(refs.commitFinalized([hh(99)]).length, 0);
  });

  it("ignores a duplicate import of the same header", () => {
    const refs = new ValueRefs();
    const values = new TrackingValues();
    const V = vh(1);

    importBlock(refs, values, hh(1), { inserted: [V] });
    refs.onImport(hh(1), { inserted: [V], removed: [] });

    values.remove(refs.releaseUnfinalized(hh(1)));
    assert.ok(!values.has(V));
  });

  it("counts a header only once within a single commitFinalized call", () => {
    const refs = new ValueRefs();
    const values = new TrackingValues();
    const V = vh(1);

    importBlock(refs, values, hh(1), { inserted: [V] });
    values.remove(refs.commitFinalized([hh(1), hh(1)]));

    importBlock(refs, values, hh(2), { removed: [V] });
    values.remove(refs.commitFinalized([hh(2)]));
    assert.ok(!values.has(V));
  });

  it("does not remove a value re-referenced later within the same batch", () => {
    const refs = new ValueRefs();
    const values = new TrackingValues();
    const V = vh(1);

    refs.onInitial([V]);
    values.write(V);

    importBlock(refs, values, hh(1), { removed: [V] });
    importBlock(refs, values, hh(2), { inserted: [V] });
    const removed = refs.commitFinalized([hh(1), hh(2)]);
    values.remove(removed);

    assert.strictEqual(removed.length, 0);
    assert.ok(values.has(V));
  });
});
