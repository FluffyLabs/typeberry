import { Bytes, BytesBlob } from "@typeberry/bytes";
import type { SortedSet } from "@typeberry/collections";
import { check, type Opaque, safeAllocUint8Array } from "@typeberry/utils";
import type { Blake2b } from "./blake2b.js";
import { HASH_SIZE, type OpaqueHash, TRUNCATED_HASH_SIZE } from "./hash.js";
import { hashBlobs, type KeccakHasher } from "./keccak.js";

const FIRST_BIT_SET = 0b10_00_00_00;
const FIRST_BIT_SET_NEG = 0b01_11_11_11;
const FIRST_TWO_BITS_SET = 0b11_00_00_00;
const FIRST_TWO_BITS_SET_NEG = 0b00_11_11_11;

export type StateKey = Opaque<OpaqueHash, "trieStateKey">;
export type TruncatedStateKey = Opaque<Bytes<TRUNCATED_KEY_BYTES>, "trieStateKey">;
export type InputKey = StateKey | TruncatedStateKey;
export type TrieNodeHash = Opaque<OpaqueHash, "trie">;
export type ValueHash = Opaque<OpaqueHash, "trieValue">;

export const TRUNCATED_KEY_BYTES = 31;
export type TRUNCATED_KEY_BYTES = 31;
export const TRUNCATED_KEY_BITS = TRUNCATED_KEY_BYTES * 8;
export const TRIE_NODE_BYTES = 64;

export interface TrieHasher {
  hashConcat(n: Uint8Array, rest?: Uint8Array[]): TrieNodeHash;
}

export function getBlake2bTrieHasher(hasher: Blake2b): TrieHasher {
  return {
    hashConcat(n: Uint8Array, rest: Uint8Array[] = []): TrieNodeHash {
      return hasher.hashBlobs([n, ...rest]);
    },
  };
}

export function getKeccakTrieHasher(hasher: KeccakHasher): TrieHasher {
  return {
    hashConcat(n: Uint8Array, rest: Uint8Array[] = []): TrieNodeHash {
      return hashBlobs(hasher, [n, ...rest].map(BytesBlob.blobFrom)).asOpaque();
    },
  };
}

export enum NodeType {
  Branch = 0,
  Leaf = 1,
  EmbedLeaf = 2,
}

export class TrieNode {
  constructor(public readonly raw: Uint8Array = safeAllocUint8Array(TRIE_NODE_BYTES)) {}

  getNodeType(): NodeType {
    if ((this.raw[0] & FIRST_BIT_SET) === 0) {
      return NodeType.Branch;
    }
    if ((this.raw[0] & FIRST_TWO_BITS_SET) === FIRST_TWO_BITS_SET) {
      return NodeType.Leaf;
    }
    return NodeType.EmbedLeaf;
  }

  asLeafNode(): LeafNode {
    return LeafNode.viewOf(this);
  }

  toString() {
    return BytesBlob.blobFrom(this.raw).toString();
  }
}

export class LeafNode {
  readonly node: TrieNode;

  static fromValue(key: InputKey, value: BytesBlob, valueHash: () => ValueHash): LeafNode {
    const node = new TrieNode();
    if (value.length <= HASH_SIZE) {
      node.raw[0] = FIRST_BIT_SET | value.length;
      node.raw.set(key.raw.subarray(0, TRUNCATED_KEY_BYTES), 1);
      node.raw.set(value.raw, TRUNCATED_KEY_BYTES + 1);
    } else {
      node.raw[0] = FIRST_TWO_BITS_SET;
      node.raw.set(key.raw.subarray(0, TRUNCATED_KEY_BYTES), 1);
      node.raw.set(valueHash().raw, TRUNCATED_KEY_BYTES + 1);
    }
    return new LeafNode(node);
  }

  static viewOf(node: TrieNode): LeafNode {
    check`${node.getNodeType() !== NodeType.Branch} not a leaf!`;
    return new LeafNode(node);
  }

  private constructor(node: TrieNode) {
    this.node = node;
  }

  getKey(): TruncatedStateKey {
    return Bytes.fromBlob(this.node.raw.subarray(1, TRUNCATED_KEY_BYTES + 1), TRUNCATED_KEY_BYTES).asOpaque();
  }

  hasEmbeddedValue(): boolean {
    return this.node.getNodeType() === NodeType.EmbedLeaf;
  }

  getValueLength(): number {
    return this.node.raw[0] & FIRST_TWO_BITS_SET_NEG;
  }

  getValue(): BytesBlob {
    const len = this.getValueLength();
    return BytesBlob.blobFrom(this.node.raw.subarray(HASH_SIZE, HASH_SIZE + len));
  }

  getValueHash(): ValueHash {
    return Bytes.fromBlob(this.node.raw.subarray(HASH_SIZE), HASH_SIZE).asOpaque();
  }

  toString() {
    return `LeafNode {\n key: ${this.getKey()},\n valueHash: ${this.getValueHash()}\n}`;
  }
}

export const leafComparator = (x: LeafNode, y: LeafNode) => x.getKey().compare(y.getKey());

const ZERO_NODE_HASH: TrieNodeHash = Bytes.zero(HASH_SIZE).asOpaque();
const branchScratch = new Uint8Array(TRIE_NODE_BYTES);

export function constructLeaf(
  hasher: TrieHasher,
  key: InputKey,
  value: BytesBlob,
  maybeValueHash?: ValueHash,
): LeafNode {
  const valueHash = () => maybeValueHash ?? hasher.hashConcat(value.raw).asOpaque();
  return LeafNode.fromValue(key, value, valueHash);
}

/** Compute the GP binary Merkle Patricia trie state root from a sorted set of leaves. */
export function computeStateRoot(hasher: TrieHasher, leaves: SortedSet<LeafNode>): TrieNodeHash {
  const sorted = leaves.slice();
  const firstSorted = sorted.shift();
  if (firstSorted === undefined) {
    return ZERO_NODE_HASH;
  }

  const nodes = [{ leaf: firstSorted, sharedBitsWithPrev: 0 }];
  let last = nodes[0];
  for (const leaf of sorted) {
    last = { leaf, sharedBitsWithPrev: findSharedPrefix(leaf.getKey(), last.leaf.getKey()) };
    nodes.push(last);
  }

  nodes.reverse();
  const stack: TrieNodeHash[] = [];
  let currentDepth = 0;
  const lastNode = nodes.length === 1 ? undefined : nodes[nodes.length - 1];
  for (const node of nodes) {
    const isLastNode = node === lastNode;
    const key = node.leaf.getKey();
    const prevDepth = currentDepth;
    currentDepth = node.sharedBitsWithPrev;

    const startDepth = isLastNode ? prevDepth : prevDepth + 1;
    for (let i = startDepth; i <= currentDepth; i++) {
      if (!getBit(key, i)) {
        stack.push(ZERO_NODE_HASH);
      }
    }

    stack.push(hasher.hashConcat(node.leaf.node.raw));
    if (prevDepth < currentDepth) {
      continue;
    }
    const endDepth = isLastNode ? currentDepth - 1 : currentDepth;
    for (let i = prevDepth; i > endDepth; i--) {
      if (getBit(key, i)) {
        stack.push(ZERO_NODE_HASH);
      }
      const left = stack.pop() ?? ZERO_NODE_HASH;
      const right = stack.pop() ?? ZERO_NODE_HASH;
      branchScratch.set(left.raw, 0);
      branchScratch.set(right.raw, HASH_SIZE);
      branchScratch[0] &= FIRST_BIT_SET_NEG;
      stack.push(hasher.hashConcat(branchScratch));
    }
  }

  return stack.pop() ?? ZERO_NODE_HASH;
}

function getBit(key: TruncatedStateKey, bitIndex: number): boolean {
  check`${bitIndex < TRUNCATED_KEY_BITS} invalid bit index passed ${bitIndex}`;
  const byte = bitIndex >>> 3;
  return (key.raw[byte] & (0b10_00_00_00 >>> (bitIndex - (byte << 3)))) !== 0;
}

function findSharedPrefix(a: TruncatedStateKey, b: TruncatedStateKey): number {
  for (let i = 0; i < TRUNCATED_HASH_SIZE; i++) {
    const diff = a.raw[i] ^ b.raw[i];
    if (diff !== 0) {
      return i * 8 + Math.clz32(diff) - 24;
    }
  }
  return TRUNCATED_HASH_SIZE * 8;
}
