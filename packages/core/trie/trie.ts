import {
  getTrieEngineSync,
  type IncrementalStateTrie,
  type TrieBatchOp,
} from "@bloodberry/state-trie";
import { Bytes, type BytesBlob } from "@typeberry/bytes";

export { getTrieEngineSync, type IncrementalStateTrie, type TrieBatchOp };
import type { SortedSet } from "@typeberry/collections";
import { HASH_SIZE, TRUNCATED_HASH_SIZE } from "@typeberry/hash";
import { check } from "@typeberry/utils";
import {
  BranchNode,
  type InputKey,
  LeafNode,
  NodeType,
  type StateKey,
  TRUNCATED_KEY_BITS,
  type TrieNode,
  type TrieNodeHash,
  type TruncatedStateKey,
  type ValueHash,
} from "./nodes.js";
import { type NodesDb, type TrieHasher, WriteableNodesDb } from "./nodesDb.js";

/** Compare two trie `LeafNode`s only by their key. */
export const leafComparator = (x: LeafNode, y: LeafNode) => x.getKey().compare(y.getKey());
const zero = Bytes.zero(HASH_SIZE).asOpaque();

export class InMemoryTrie {
  /** Create an empty in-memory trie. */
  static empty(hasher: TrieHasher): InMemoryTrie {
    return new InMemoryTrie(WriteableNodesDb.new(hasher));
  }

  /** Given a collection of leaves, compute the state root. */
  static computeStateRoot(hasher: TrieHasher, leaves: SortedSet<LeafNode>): TrieNodeHash {
    if ((hasher as { isBlake2b?: boolean }).isBlake2b === true) {
      const arr = leaves.array;
      if (arr.length === 0) {
        return zero;
      }
      const rawLeaves = new Array<Uint8Array>(arr.length);
      for (let i = 0; i < arr.length; i++) {
        rawLeaves[i] = arr[i].node.raw;
      }
      return Bytes.fromBlob(getTrieEngineSync().computeStateRootFromRawLeaves(rawLeaves), HASH_SIZE).asOpaque();
    }

    const sorted = leaves.slice();
    const firstSorted = sorted.shift();
    if (firstSorted === undefined) {
      return zero;
    }

    const nodes = [
      {
        leaf: firstSorted,
        sharedBitsWithPrev: 0,
      },
    ];
    let last = nodes[0];
    // first we go through all of the sorted leaves and figure out how much in common
    // they have with the previous node.
    // If the shared-prefix drops, it means we are going up in depth (i.e. we are in different branch).
    for (const leaf of sorted) {
      const sharedBitsCount = findSharedPrefix(leaf.getKey(), last.leaf.getKey());
      last = {
        leaf,
        sharedBitsWithPrev: sharedBitsCount,
      };
      nodes.push(last);
    }
    // Now we will go backwards and hash them together (or create branch nodes).
    nodes.reverse();
    const stack: TrieNodeHash[] = [];
    let currentDepth = 0;
    const lastNode = nodes.length === 1 ? undefined : nodes[nodes.length - 1];
    for (const node of nodes) {
      const isLastNode = node === lastNode;
      const key = node.leaf.getKey();
      const prevDepth = currentDepth;
      currentDepth = node.sharedBitsWithPrev;

      // first push all missing right-hand zero nodes.
      // Handle the case if all nodes are on the left side and we need one more top-level
      // extra.
      const startDepth = isLastNode ? prevDepth : prevDepth + 1;
      for (let i = startDepth; i <= currentDepth; i++) {
        if (getBit(key, i) === false) {
          stack.push(zero);
        }
      }

      // now let's push the hash of the current leaf
      const hash = hasher.hashConcat(node.leaf.node.raw);
      stack.push(hash);
      // we are going further down, so no need to merge anything
      if (prevDepth < currentDepth) {
        continue;
      }
      // jumping back to some lower depth, we need to merge what we have on the stack.
      // we need to handle a case where we have no nodes on the top-most left side.
      // in such case we just add extra zero on the left.
      const endDepth = isLastNode ? currentDepth - 1 : currentDepth;
      for (let i = prevDepth; i > endDepth; i--) {
        if (getBit(key, i) === true) {
          stack.push(zero);
        }
        const current = stack.pop() ?? zero;
        const next = stack.pop() ?? zero;
        const branchNode = BranchNode.fromSubNodes(current, next);
        const hash = hasher.hashConcat(branchNode.node.raw);
        stack.push(hash);
      }
    }

    return stack.pop() ?? zero;
  }

  /**
   * Construct a `LeafNode` from given `key` and `value`.
   *
   * NOTE: for large value it WILL NOT be embedded in the leaf node,
   * and should rather be stored separately.
   */
  static constructLeaf(hasher: TrieHasher, key: InputKey, value: BytesBlob, maybeValueHash?: ValueHash) {
    const valueHash = () => maybeValueHash ?? hasher.hashConcat(value.raw).asOpaque();
    return LeafNode.fromValue(key, value, valueHash);
  }

  /**
   * Reconstruct the entire trie from it's leaves.
   *
   * Note that if only the state root is needed, this is rather inefficient.
   */
  static fromLeaves(hasher: TrieHasher, leaves: readonly LeafNode[]) {
    // TODO [ToDr] [opti] Pair up the leaves and build upper levels.
    let root: TrieNode | null = null;
    const nodes = WriteableNodesDb.new(hasher);
    for (const leaf of leaves) {
      root = trieInsert(root, nodes, leaf);
    }
    return new InMemoryTrie(nodes, root);
  }

  private constructor(
    // Exposed for trie-visualiser
    public readonly nodes: WriteableNodesDb,
    private root: TrieNode | null = null,
  ) {}

  set(key: InputKey, value: BytesBlob, maybeValueHash?: ValueHash) {
    const leafNode = InMemoryTrie.constructLeaf(this.nodes.hasher, key, value, maybeValueHash);
    this.root = trieInsert(this.root, this.nodes, leafNode);
    return leafNode;
  }

  remove(_: StateKey) {
    // TODO [ToDr] Trie removal is most likely not needed. If we run into this issue,
    // we should most likely decide to optimize the code that requires removal.
    // NOTE: we pretty much NEVER need the full trie at all. We only need to compute the
    // state root (from time to time), but we can easily just operate on the leafs.
    // Removal should happen on the leaf level as well. Most likey the whole
    // `InMemoryTrie` stuff should be eradicated in favor of leaves-operating methods.
    throw new Error("Removing from the trie not implemented yet.");
  }

  getRootNode(): TrieNode | null {
    return this.root;
  }

  getRootHash(): TrieNodeHash {
    if (this.root === null) {
      return Bytes.zero(HASH_SIZE).asOpaque();
    }

    return this.nodes.hashNode(this.root);
  }

  toString(): string {
    return trieStringify(this.root, this.nodes);
  }
}

/**
 * Insert a new leaf node into a trie starting at the given `root` node.
 *
 * The function will find a place where the leaf node should be present and update
 * the entire branch up to the trie root.
 *
 * New root node is returned.
 */
function trieInsert(root: TrieNode | null, nodes: WriteableNodesDb, leaf: LeafNode): TrieNode {
  if (root === null) {
    nodes.insert(leaf.node);
    return leaf.node;
  }

  // first we look up a good place to insert the node to the tree, based on it's key.
  const traversedPath = findNodeToReplace(root, nodes, leaf.getKey());

  // now we analyze two possible situations:
  // 1. We found a leaf node - that means we need to create a branch node (and possible
  //    extra branch nodes for a common prefix) with these two leaves. Finally we update the
  //    traversed path from root.
  // 2. We found an empty spot (i.e. branch node with zero hash) - we can just update already
  //    traversed path from root.
  const nodeToInsert: [TrieNode, TrieNodeHash] =
    traversedPath.leafToReplace !== undefined
      ? createSubtreeForBothLeaves(traversedPath, nodes, traversedPath.leafToReplace, leaf)
      : [leaf.node, nodes.insert(leaf.node)];

  // finally update the traversed path from `root` to the insertion location.
  let historicalBranch = traversedPath.branchingHistory.pop();
  let [lastNode, lastHash] = nodeToInsert;

  while (historicalBranch !== undefined) {
    const [branchNode, branchHash, bit] = historicalBranch;
    nodes.remove(branchHash);

    // TODO [ToDr] [opti] Avoid allocation here by re-using the old branch node?
    const newBranchNode = bit
      ? BranchNode.fromSubNodes(branchNode.getLeft(), lastHash)
      : BranchNode.fromSubNodes(lastHash, branchNode.getRight());
    lastHash = nodes.insert(newBranchNode.node);
    lastNode = newBranchNode.node;

    historicalBranch = traversedPath.branchingHistory.pop();
  }

  return lastNode;
}

/**
 * Path of branch nodes traversed while looking for the best place to put a new leaf.
 */
class TraversedPath {
  /** history of branch nodes (with their hashes) and the branching bit. */
  branchingHistory: [BranchNode, TrieNodeHash, boolean][] = [];
  /** last bitIndex */
  bitIndex = 0;
  /** in case of a leaf node at destination, details of that leaf node */
  leafToReplace?: [LeafNode, TrieNodeHash];
}

/**
 * Traverse the trie starting from root and return the path leading to the destination
 * where leaf with `key` should be placed.
 */
function findNodeToReplace(root: TrieNode, nodes: NodesDb, key: TruncatedStateKey): TraversedPath {
  const traversedPath = new TraversedPath();
  let currentNode = root;
  let currentNodeHash = nodes.hashNode(root);

  while (true) {
    const kind = currentNode.getNodeType();
    if (kind !== NodeType.Branch) {
      // we found a leaf that needs to be merged with the one being inserted.
      const leaf = currentNode.asLeafNode();
      traversedPath.leafToReplace = [leaf, currentNodeHash];
      return traversedPath;
    }

    // going down the trie
    const branch = currentNode.asBranchNode();
    const currBit = getBit(key, traversedPath.bitIndex);
    const nextHash = currBit ? branch.getRight() : branch.getLeft();
    traversedPath.branchingHistory.push([branch, currentNodeHash, currBit]);

    const nextNode = nodes.get(nextHash);
    if (nextNode === null) {
      if (nextHash.isEqualTo(zero)) {
        return traversedPath;
      }

      throw new Error(`Missing trie node '${nextHash}' with key prefix: ${key}[0..${traversedPath.bitIndex}]`);
    }

    currentNode = nextNode;
    currentNodeHash = nextHash;
    traversedPath.bitIndex += 1;
  }
}

/**
 * Handle a situation where we replace an existing leaf node at destination.
 *
 * In such case we need to create a subtree that will hold both of the leaves.
 *
 * The function returns a root of the subtree.
 */
function createSubtreeForBothLeaves(
  traversedPath: TraversedPath,
  nodes: WriteableNodesDb,
  leafToReplace: [LeafNode, TrieNodeHash],
  leaf: LeafNode,
): [TrieNode, TrieNodeHash] {
  const key = leaf.getKey();
  let [existingLeaf, existingLeafHash] = leafToReplace;
  const existingLeafKey = existingLeaf.getKey();

  // TODO [ToDr] [opti] instead of inserting/removing a bunch of nodes, it might be
  // better to return a changeset that can be batch-applied to the DB.
  const leafNodeHash = nodes.insert(leaf.node);
  if (existingLeafKey.isEqualTo(key)) {
    // remove only if we are not inserting the same value twice
    // we compare values only, since the hashes might have a difference at first
    // bit.
    if (!existingLeaf.getValueHash().isEqualTo(leaf.getValueHash())) {
      nodes.remove(existingLeafHash);
    }
    // just replacing an existing value
    return [leaf.node, leafNodeHash];
  }

  // In case both keys share a prefix we need to add a bunch of branch
  // nodes up until the keys start diverging.
  // Here we identify the common bit prefix that will later be used
  // in reverse to construct required branch nodes.
  const commonBits: boolean[] = [];
  let divergingBit = getBit(key, traversedPath.bitIndex);
  while (traversedPath.bitIndex < TRUNCATED_KEY_BITS) {
    divergingBit = getBit(key, traversedPath.bitIndex);
    const bit2 = getBit(existingLeafKey, traversedPath.bitIndex);
    if (divergingBit === bit2) {
      commonBits.push(bit2);
      traversedPath.bitIndex += 1;
    } else {
      break;
    }
  }

  // Now construct the common branches, and insert zero hash in place of other sub-trees.
  const zero = Bytes.zero(HASH_SIZE).asOpaque();

  // In case we move the leaf from left to right it's hash needs to be re-calculated (missing bit).
  // TODO [ToDr] [opti] might be better to store the original bit value instead of recalculating.
  const leafWasInLeftBranch = (() => {
    const l = traversedPath.branchingHistory.length;
    if (l > 0) {
      return traversedPath.branchingHistory[l - 1][2] === false;
    }
    return false;
  })();
  if (leafWasInLeftBranch && !divergingBit) {
    existingLeafHash = nodes.hashNode(existingLeaf.node);
  }

  let lastBranch = divergingBit
    ? BranchNode.fromSubNodes(existingLeafHash, leafNodeHash)
    : BranchNode.fromSubNodes(leafNodeHash, existingLeafHash);
  let lastHash = nodes.insert(lastBranch.node);
  let bit = commonBits.pop();

  // go up and create branch nodes for the common prefix
  while (bit !== undefined) {
    lastBranch = bit ? BranchNode.fromSubNodes(zero, lastHash) : BranchNode.fromSubNodes(lastHash, zero);
    lastHash = nodes.insert(lastBranch.node);
    bit = commonBits.pop();
  }

  // let's return the top branch to join with the history
  return [lastBranch.node, lastHash];
}

/**
 * Return a single bit from `key` located at `bitIndex`.
 */
function getBit(key: TruncatedStateKey, bitIndex: number): boolean {
  check`${bitIndex < TRUNCATED_KEY_BITS} invalid bit index passed ${bitIndex}`;
  const byte = bitIndex >>> 3;
  const bit = bitIndex - (byte << 3);
  const mask = 0b10_00_00_00 >>> bit;
  const val = key.raw[byte] & mask;
  return val !== 0;
}

function trieStringify(root: TrieNode | null, nodes: NodesDb): string {
  if (root === null) {
    return "<empty tree>";
  }

  const kind = root.getNodeType();
  if (kind === NodeType.Branch) {
    const branch = root.asBranchNode();
    const leftHash = branch.getLeft();
    const rightHash = branch.getRight();
    const indent = (v: string) =>
      v
        .split("\n")
        .map((v) => `\t\t${v}`)
        .join("\n");
    const left = trieStringify(nodes.get(leftHash), nodes);
    const right = trieStringify(nodes.get(rightHash), nodes);

    return `<branch>
	-- ${leftHash}: ${indent(left)}
	-- ${rightHash}: ${indent(right)}
`;
  }

  const leaf = root.asLeafNode();
  const valueLength = leaf.getValueLength();
  const value = valueLength > 0 ? `'${leaf.getValue()}'(len:${valueLength})` : `'<hash>${leaf.getValueHash()}'`;
  return `\nLeaf('${leaf.getKey().toString()}',${value})`;
}

export function findSharedPrefix(a: TruncatedStateKey, b: TruncatedStateKey) {
  for (let i = 0; i < TRUNCATED_HASH_SIZE; i++) {
    const diff = a.raw[i] ^ b.raw[i];
    if (diff === 0) {
      continue;
    }
    // check how many bits match
    for (const [mask, matchingBits] of bitLookup) {
      if ((mask & diff) !== 0) {
        return i * 8 + matchingBits;
      }
    }
    return i;
  }
  return TRUNCATED_HASH_SIZE * 8;
}

const bitLookup = [
  [0b10000000, 0],
  [0b01000000, 1],
  [0b00100000, 2],
  [0b00010000, 3],
  [0b00001000, 4],
  [0b00000100, 5],
  [0b00000010, 6],
  [0b00000001, 7],
  [0b00000000, 8],
];
