import type { Bytes } from "@typeberry/bytes";
import { type CodecRecord, codec } from "@typeberry/codec";
import type { KnownSizeArray } from "@typeberry/collections";
import { BANDERSNATCH_PROOF_BYTES, type BandersnatchProof } from "@typeberry/crypto/bandersnatch.js";
import { HASH_SIZE } from "@typeberry/hash";
import { tryAsU8, type U8 } from "@typeberry/numbers";
import { asOpaqueType, type Opaque, WithDebug } from "@typeberry/utils";
import { codecKnownSizeArray, codecWithContext } from "./codec-utils.js";

/**
 * The index of a ticket entry per validator.
 *
 * Constrained by `N = 2` (pre GP 0.8.0):
 * https://graypaper.fluffylabs.dev/#/ab2cdbd/446900446900?v=0.7.2
 *
 * Constrained by `ceil(2E / |gamma_k'|)` (post GP 0.7.2).
 * https://graypaper.fluffylabs.dev/#/b7044ad/0f70010f7f01?v=0.8.1
 */
export type TicketAttempt = Opaque<U8, "TicketAttempt[u8]">;
export function tryAsTicketAttempt(x: number): TicketAttempt {
  return asOpaqueType(tryAsU8(x));
}

// NOTE: one octet since GP 0.8.0, before it was compact, but for values < 128 the encoding is the same.
const ticketAttemptCodec = codec.u8.asOpaque<TicketAttempt>();

/* Bandersnatch-signed ticket contest entry. */
export class SignedTicket extends WithDebug {
  static Codec = codec.Class(SignedTicket, {
    attempt: ticketAttemptCodec,
    signature: codec.bytes(BANDERSNATCH_PROOF_BYTES).asOpaque<BandersnatchProof>(),
  });

  static create({ attempt, signature }: CodecRecord<SignedTicket>) {
    return new SignedTicket(attempt, signature);
  }

  private constructor(
    /** Which attempt was it? */
    public readonly attempt: TicketAttempt,
    /** The bandersnatch membership proof of knowledge. */
    public readonly signature: BandersnatchProof,
  ) {
    super();
  }
}

/** Anonymous? entry into the ticket contest. */
export class Ticket extends WithDebug {
  static Codec = codec.Class(Ticket, {
    id: codec.bytes(HASH_SIZE),
    attempt: ticketAttemptCodec,
  });

  static create({ id, attempt }: CodecRecord<Ticket>) {
    return new Ticket(id, attempt);
  }

  private constructor(
    /**
     * Ticket identifier - a high-entropy unbiasable 32-octet sequence.
     *
     * Used both as a score in the ticket contest and as input to the on-chain VRF.
     */
    public readonly id: Bytes<32>,
    /** Which attempt is it? */
    public readonly attempt: TicketAttempt,
  ) {
    super();
  }
}

/**
 * A sequence of proofs of valid tickets.
 *
 * https://graypaper.fluffylabs.dev/#/579bd12/0f13000f1800
 *
 * Constrained by `K = 16`:
 * https://graypaper.fluffylabs.dev/#/579bd12/416c00416e00
 */
const TicketsExtrinsicBounds = "Size: [0..chainSpec.maxTicketsPerExtrinsic)";
export type TicketsExtrinsic = KnownSizeArray<SignedTicket, typeof TicketsExtrinsicBounds>;

export const ticketsExtrinsicCodec = codecWithContext((context) => {
  return codecKnownSizeArray(
    SignedTicket.Codec,
    {
      minLength: 0,
      maxLength: context.maxTicketsPerExtrinsic,
      typicalLength: context.maxTicketsPerExtrinsic,
    },
    TicketsExtrinsicBounds,
  );
});
