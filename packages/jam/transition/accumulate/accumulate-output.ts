import { BytesBlob } from "@typeberry/bytes";
import type { SortedArray } from "@typeberry/collections";
import { binaryMerkleization, getKeccakTrieHasher, type keccak } from "@typeberry/crypto";
import type { AccumulationOutput } from "@typeberry/state";
import { u32AsLeBytes } from "@typeberry/utils";
import type { AccumulateRoot } from "./accumulate-state.js";

type AccumulateRootInput = {
  accumulationOutputLog: SortedArray<AccumulationOutput>;
};

export class AccumulateOutput {
  constructor(private readonly keccakHasher: keccak.KeccakHasher) {}

  async transition({ accumulationOutputLog }: AccumulateRootInput): Promise<AccumulateRoot> {
    const trieHasher = getKeccakTrieHasher(this.keccakHasher);
    const values = accumulationOutputLog.array.map(({ serviceId, output }) =>
      BytesBlob.blobFromParts([u32AsLeBytes(serviceId), output.raw]),
    );
    return binaryMerkleization(values, trieHasher);
  }
}
