import { Bytes, BytesBlob } from "@typeberry/bytes";
import { type CodecRecord, codec, Encoder } from "@typeberry/codec";
import type { ChainSpec } from "@typeberry/config";
import {
  BANDERSNATCH_KEY_BYTES,
  BANDERSNATCH_VRF_SIGNATURE_BYTES,
  type BandersnatchKey,
  type BandersnatchVrfSignature,
  ED25519_KEY_BYTES,
  type Ed25519Key,
} from "@typeberry/crypto/browser.js";
import { HASH_SIZE, WithHash } from "@typeberry/crypto/hash.js";
import { WithDebug } from "@typeberry/utils";
import {
  codecPerEpochBlock,
  codecPerValidator,
  type EntropyHash,
  type PerEpochBlock,
  type PerValidator,
  type StateRootHash,
  type TimeSlot,
  tryAsTimeSlot,
  tryAsValidatorIndex,
  type ValidatorIndex,
} from "./common.js";
import type { ExtrinsicHash, HeaderHash } from "./hash.js";
import { Ticket } from "./tickets.js";

/**
 * Encoded validator keys.
 * https://graypaper.fluffylabs.dev/#/68eaa1f/0e34030e3603?v=0.6.4
 */
export class ValidatorKeys extends WithDebug {
  static Codec = codec.Class(ValidatorKeys, {
    bandersnatch: codec.bytes(BANDERSNATCH_KEY_BYTES).asOpaque<BandersnatchKey>(),
    ed25519: codec.bytes(ED25519_KEY_BYTES).asOpaque<Ed25519Key>(),
  });

  static create({ bandersnatch, ed25519 }: CodecRecord<ValidatorKeys>) {
    return new ValidatorKeys(bandersnatch, ed25519);
  }

  private constructor(
    /** `kappa_b`: Bandersnatch validator keys for the NEXT epoch. */
    public readonly bandersnatch: BandersnatchKey,
    /** `kappa_e`: Ed25519 validator keys for the NEXT epoch. */
    public readonly ed25519: Ed25519Key,
  ) {
    super();
  }
}

export class TicketsMarker extends WithDebug {
  static Codec = codec.Class(TicketsMarker, {
    tickets: codecPerEpochBlock(Ticket.Codec),
  });

  static create({ tickets }: CodecRecord<TicketsMarker>) {
    return new TicketsMarker(tickets);
  }

  private constructor(public readonly tickets: PerEpochBlock<Ticket>) {
    super();
  }
}

/**
 * For the first block in a new epoch, the epoch marker is set
 * and contains the epoch randomness and validator keys
 * for the NEXT epoch.
 *
 * https://graypaper.fluffylabs.dev/#/579bd12/0e30030e6603
 */
export class EpochMarker extends WithDebug {
  static Codec = codec.Class(EpochMarker, {
    entropy: codec.bytes(HASH_SIZE).asOpaque<EntropyHash>(),
    ticketsEntropy: codec.bytes(HASH_SIZE).asOpaque<EntropyHash>(),
    validators: codecPerValidator(ValidatorKeys.Codec),
  });

  static create({ entropy, ticketsEntropy, validators }: CodecRecord<EpochMarker>) {
    return new EpochMarker(entropy, ticketsEntropy, validators);
  }

  private constructor(
    /** `eta_1'`: Randomness for the NEXT epoch. */
    public readonly entropy: EntropyHash,
    /** `eta_2'`: Randomness for the CURRENT epoch. */
    public readonly ticketsEntropy: EntropyHash,
    /** `kappa_b`: Bandersnatch validator keys for the NEXT epoch. */
    public readonly validators: PerValidator<ValidatorKeys>,
  ) {
    super();
  }
}

/**
 * Return an encoded header without the seal components.
 *
 * https://graypaper.fluffylabs.dev/#/68eaa1f/370202370302?v=0.6.4
 */
export const encodeUnsealedHeader = (header: Header, spec: ChainSpec): BytesBlob => {
  const encodedFullHeader = Encoder.encodeObject(Header.Codec, header, spec).raw;
  const encodedUnsealedLen = encodedFullHeader.length - BANDERSNATCH_VRF_SIGNATURE_BYTES;
  return BytesBlob.blobFrom(encodedFullHeader.subarray(0, encodedUnsealedLen));
};

/**
 * The header of the JAM block.
 *
 * https://graypaper.fluffylabs.dev/#/ab2cdbd/0c66000c7200?v=0.7.2
 */
export class Header extends WithDebug {
  static Codec = codec.Class(Header, {
    parentHeaderHash: codec.bytes(HASH_SIZE).asOpaque<HeaderHash>(),
    priorStateRoot: codec.bytes(HASH_SIZE).asOpaque<StateRootHash>(),
    extrinsicHash: codec.bytes(HASH_SIZE).asOpaque<ExtrinsicHash>(),
    timeSlotIndex: codec.u32.asOpaque<TimeSlot>(),
    epochMarker: codec.optional(EpochMarker.Codec),
    ticketsMarker: codec.optional(TicketsMarker.Codec),
    bandersnatchBlockAuthorIndex: codec.u16.asOpaque<ValidatorIndex>(),
    entropySource: codec.bytes(BANDERSNATCH_VRF_SIGNATURE_BYTES).asOpaque<BandersnatchVrfSignature>(),
    offendersMarker: codec.sequenceVarLen(codec.bytes(ED25519_KEY_BYTES).asOpaque<Ed25519Key>()),
    seal: codec.bytes(BANDERSNATCH_VRF_SIGNATURE_BYTES).asOpaque<BandersnatchVrfSignature>(),
  });

  static create(h: CodecRecord<Header>) {
    return Object.assign(Header.empty(), h);
  }

  /**
   * `H_p`: Hash of the parent header.
   *
   * In case of the genesis block, the hash will be zero.
   */
  public readonly parentHeaderHash: HeaderHash = Bytes.zero(HASH_SIZE).asOpaque();
  /** `H_r`: The state trie root hash before executing that block. */
  public readonly priorStateRoot: StateRootHash = Bytes.zero(HASH_SIZE).asOpaque();
  /** `H_x`: The hash of block extrinsic. */
  public readonly extrinsicHash: ExtrinsicHash = Bytes.zero(HASH_SIZE).asOpaque();
  /** `H_t`: JAM time-slot index. */
  public readonly timeSlotIndex: TimeSlot = tryAsTimeSlot(0);
  /**
   * `H_e`: Key and entropy relevant to the following epoch in case the ticket
   *        contest does not complete adequately.
   */
  public readonly epochMarker: EpochMarker | null = null;
  /**
   * `H_w`: Winning tickets provides the series of 600 slot sealing "tickets"
   *        for the next epoch.
   */
  public readonly ticketsMarker: TicketsMarker | null = null;
  /** `H_i`: Block author's index in the current validator set. */
  public readonly bandersnatchBlockAuthorIndex: ValidatorIndex = tryAsValidatorIndex(0);
  /** `H_v`: Entropy-yielding VRF signature. */
  public readonly entropySource: BandersnatchVrfSignature = Bytes.zero(BANDERSNATCH_VRF_SIGNATURE_BYTES).asOpaque();
  /** `H_o`: Sequence of keys of newly misbehaving validators. */
  public readonly offendersMarker: Ed25519Key[] = [];
  /**
   * `H_s`: Block seal.
   *
   * https://graypaper.fluffylabs.dev/#/579bd12/0d0c010d1101
   */
  public readonly seal: BandersnatchVrfSignature = Bytes.zero(BANDERSNATCH_VRF_SIGNATURE_BYTES).asOpaque();

  private constructor() {
    super();
  }

  /** Create an empty header with some dummy values. */
  public static empty() {
    return new Header();
  }
}

class HeaderViewWithHash extends WithHash<HeaderHash, Header> {
  static Codec = codec.Class(HeaderViewWithHash, {
    hash: codec.bytes(HASH_SIZE).asOpaque<HeaderHash>(),
    data: Header.Codec,
  });

  static create({ hash, data }: CodecRecord<HeaderViewWithHash>) {
    return WithHash.new(hash, data);
  }
}
/** Encoding of header + hash. */
export const headerWithHashCodec = HeaderViewWithHash.Codec;
