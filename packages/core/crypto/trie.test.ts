import assert from "node:assert";
import { before, describe, it } from "node:test";
import { Bytes, BytesBlob } from "@typeberry/bytes";
import { SortedSet } from "@typeberry/collections";
import { Blake2b } from "./blake2b.js";
import { HASH_SIZE } from "./hash.js";
import {
  computeStateRoot,
  constructLeaf,
  getBlake2bTrieHasher,
  type InputKey,
  LeafNode,
  leafComparator,
  type TrieHasher,
} from "./trie.js";

let hasher: TrieHasher;

before(async () => {
  hasher = getBlake2bTrieHasher(await Blake2b.createHasher());
});

const parseKey = (v: string): InputKey =>
  v.length === HASH_SIZE * 2
    ? Bytes.parseBytesNoPrefix(v, HASH_SIZE).asOpaque()
    : Bytes.parseBytesNoPrefix(v, 31).asOpaque();

describe("computeStateRoot", () => {
  it("returns zero hash for empty leaves", () => {
    assert.deepStrictEqual(computeStateRoot(hasher, SortedSet.fromArray(leafComparator, [])), Bytes.zero(HASH_SIZE));
  });

  it("matches LeafNode encoding for non-embedded values", () => {
    const key = parseKey("16c72e0c2e0b78157e3a116d86d90461a199e439325317aea160b30347adb8ec");
    const value = BytesBlob.parseBlob("0x4227b4a465084852cd87d8f23bec0db6fa7766b9685ab5e095ef9cda9e15e49dff");
    const valueHash = () => hasher.hashConcat(value.raw).asOpaque();
    const node = LeafNode.fromValue(key, value, valueHash);
    assert.deepStrictEqual(
      node.getKey(),
      Bytes.parseBytes("0x16c72e0c2e0b78157e3a116d86d90461a199e439325317aea160b30347adb8", 31),
    );
    assert.strictEqual(node.getValueLength(), 0);
    assert.deepStrictEqual(node.getValueHash(), valueHash());
  });

  it("matches known W3F-style test vectors", () => {
    const vectors: Array<{ input: Record<string, string>; output: string }> = [
      {
        input: {
          "16c72e0c2e0b78157e3a116d86d90461a199e439325317aea160b30347adb8ec": "",
        },
        output: "99ecb1509d2cbc16bab389714e5933932977e742472fcd9277d67f45699e076a",
      },
      {
        input: {
          d7f99b746f23411983df92806725af8e5cb66eba9f200737accae4a1ab7f47b9:
            "24232437f5b3f2380ba9089bdbc45efaffbe386602cb1ecc2c17f1d0",
          "59ee947b94bcc05634d95efb474742f6cd6531766e44670ec987270a6b5a4211":
            "72fdb0c99cf47feb85b2dad01ee163139ee6d34a8d893029a200aff76f4be5930b9000a1bbb2dc2b6c79f8f3c19906c94a3472349817af21181c3eef6b",
          a3dc3bed1b0727caf428961bed11c9998ae2476d8a97fad203171b628363d9a2: "8a0dafa9d6ae6177",
          "15207c233b055f921701fc62b41a440d01dfa488016a97cc653a84afb5f94fd5": "157b6c821169dacabcf26690df",
          b05ff8a05bb23c0d7b177d47ce466ee58fd55c6a0351a3040cf3cbf5225aab19: "6a208734106f38b73880684b",
        },
        output: "f6ac87ea6258a68bd3288cf73ac9d03419b548858c5466b1927b796f29db13fc",
      },
      {
        input: {
          "5dffe0e2c9f089d30e50b04ee562445cf2c0e7e7d677580ef0ccf2c6fa3522dd":
            "bb11c256876fe10442213dd78714793394d2016134c28a64eb27376ddc147fc6044df72bdea44d9ec66a3ea1e6d523f7de71db1d05a980e001e9fa",
          df08871e8a54fde4834d83851469e635713615ab1037128df138a6cd223f1242: "b8bded4e1c",
          "7723a8383e43a1713eb920bae44880b2ae9225ea2d38c031cf3b22434b4507e7":
            "e46ddd41a5960807d528f5d9282568e622a023b94b72cb63f0353baff189257d",
          "3e7d409b9037b1fd870120de92ebb7285219ce4526c54701b888c5a13995f73c": "9bc5d0",
          c2d3bda8f77cc483d2f4368cf998203097230fd353d2223e5a333eb58f76a429:
            "9ae1dc59670bd3ef6fb51cbbbc05f1d2635fd548cb31f72500000a",
          "6bf8460545baf5b0af874ebbbd56ae09ee73cd24926b4549238b797b447e050a":
            "0964801caa928bc8c1869d60dbf1d8233233e0261baf725f2631d2b27574efc0316ce3067b4fccfa607274",
          "832c15668a451578b4c69974085280b4bac5b01e220398f06e06a1d0aff2859a": "4881dd3238fd6c8af1090d455e7b449a",
          c7a04effd2c0cede0279747f58bd210d0cc9d65c2eba265c6b4dfbc058a7047b:
            "d1fddfd63fd00cd6749a441b6ceaea1f250982a3a6b6d38f1b40cae00972cce3f9f4eaf7f9d7bc3070bd1e8d088500b10ca72e5ed5956f62",
          "9e78a15cc0b45c83c83218efadd234cbac22dbffb24a76e2eb5f6a81d32df616":
            "e8256c6b5a9623cf2b293090f78f8fbceea6fc3991ac5f872400608f14d2a8b3d494fcda1c51d93b9904e3242cdeaa4b227c68cea89cca05ab6b5296edf105",
          "03345958f90731bce89d07c2722dc693425a541b5230f99a6867882993576a23":
            "cd759a8d88edb46dda489a45ba6e48a42ce7efd36f1ca31d3bdfa40d2091f27740c5ec5de746d90d9841b986f575d545d0fb642398914eaab5",
        },
        output: "7d874bf70ea045e278f5cd2eafb28b74cdaee9c225ca884dee82532caa7bad0f",
      },
    ];

    for (const v of vectors) {
      const leaves = SortedSet.fromArray(
        leafComparator,
        Object.entries(v.input).map(([k, val]) => constructLeaf(hasher, parseKey(k), BytesBlob.parseBlobNoPrefix(val))),
      );
      assert.strictEqual(computeStateRoot(hasher, leaves).toString(), `0x${v.output}`);
    }
  });
});
