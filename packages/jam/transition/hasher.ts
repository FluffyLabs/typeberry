import { type Extrinsic, type ExtrinsicHash, Header, type HeaderHash, type WorkReportHash } from "@typeberry/block";
import { assurancesExtrinsicCodec } from "@typeberry/block/assurances.js";
import { DisputesExtrinsic } from "@typeberry/block/disputes.js";
import { Credential } from "@typeberry/block/guarantees.js";
import { preimagesExtrinsicCodec } from "@typeberry/block/preimage.js";
import { ticketsExtrinsicCodec } from "@typeberry/block/tickets.js";
import { WorkReport } from "@typeberry/block/work-report.js";
import { BytesBlob } from "@typeberry/bytes";
import { codec, Encoder } from "@typeberry/codec";
import type { ChainSpec } from "@typeberry/config";
import { Blake2b, type KeccakHash, keccak, WithHash } from "@typeberry/crypto";
import type { MmrHasher } from "@typeberry/mmr";
import { tryAsU32 } from "@typeberry/utils";

export type ExtrinsicWithHash = WithHash<ExtrinsicHash, Extrinsic> & { encoded: BytesBlob };

/** Helper function to create most used hashes in the block */
export class TransitionHasher implements MmrHasher<KeccakHash> {
  static async create() {
    return new TransitionHasher(await keccak.KeccakHasher.create(), await Blake2b.createHasher());
  }

  static new(keccakHasher: keccak.KeccakHasher, blake2b: Blake2b) {
    return new TransitionHasher(keccakHasher, blake2b);
  }

  private constructor(
    private readonly keccakHasher: keccak.KeccakHasher,
    public readonly blake2b: Blake2b,
  ) {}

  hashConcat(a: KeccakHash, b: KeccakHash): KeccakHash {
    return keccak.hashBlobs(this.keccakHasher, [a, b]);
  }

  hashConcatPrepend(id: BytesBlob, a: KeccakHash, b: KeccakHash): KeccakHash {
    return keccak.hashBlobs(this.keccakHasher, [id, a, b]);
  }

  /** Creates hash from the block header */
  header(header: Header, spec: ChainSpec): WithHash<HeaderHash, Header> {
    const encoded = Encoder.encodeObject(Header.Codec, header, spec);
    return WithHash.new(this.blake2b.hashBytes(encoded).asOpaque(), header);
  }

  /**
   * Merkle commitment of the extrinsic data
   *
   * https://graypaper.fluffylabs.dev/#/ab2cdbd/0c9f000cd300?v=0.7.2
   */
  extrinsic(extrinsic: Extrinsic, spec: ChainSpec): ExtrinsicWithHash {
    const guaranteesCount = tryAsU32(extrinsic.guarantees.length);
    const countEncoded = Encoder.encodeObject(codec.varU32, guaranteesCount);
    const guaranteesBlobs = extrinsic.guarantees.reduce(
      (aggregated, guarantee) => {
        const reportHash = this.blake2b
          .hashBytes(Encoder.encodeObject(WorkReport.Codec, guarantee.report, spec))
          .asOpaque<WorkReportHash>();
        aggregated.push(reportHash.raw);
        aggregated.push(Encoder.encodeObject(codec.u32, guarantee.slot).raw);
        aggregated.push(
          Encoder.encodeObject(codec.sequenceVarLen(Credential.Codec), Array.from(guarantee.credentials)).raw,
        );
        return aggregated;
      },
      [countEncoded.raw],
    );

    const et = this.blake2b
      .hashBytes(Encoder.encodeObject(ticketsExtrinsicCodec, extrinsic.tickets, spec))
      .asOpaque<ExtrinsicHash>();
    const ep = this.blake2b
      .hashBytes(Encoder.encodeObject(preimagesExtrinsicCodec, extrinsic.preimages, spec))
      .asOpaque<ExtrinsicHash>();
    const eg = this.blake2b.hashBlobs(guaranteesBlobs).asOpaque<ExtrinsicHash>();
    const ea = this.blake2b
      .hashBytes(Encoder.encodeObject(assurancesExtrinsicCodec, extrinsic.assurances, spec))
      .asOpaque<ExtrinsicHash>();
    const ed = this.blake2b
      .hashBytes(Encoder.encodeObject(DisputesExtrinsic.Codec, extrinsic.disputes, spec))
      .asOpaque<ExtrinsicHash>();

    const encoded = BytesBlob.blobFromParts([et.raw, ep.raw, eg.raw, ea.raw, ed.raw]);

    return Object.assign(WithHash.new(this.blake2b.hashBytes(encoded).asOpaque<ExtrinsicHash>(), extrinsic), {
      encoded,
    });
  }
}
