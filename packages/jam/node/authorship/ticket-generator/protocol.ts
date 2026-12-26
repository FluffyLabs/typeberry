/** Request sent to a ticket-generation worker thread. */
export type TicketGenRequest = {
  id: number;
  ringKeysData: Uint8Array;
  proverKeyIndices: Uint32Array;
  secretSeedsData: Uint8Array;
  secretSeedDataLen: number;
  inputsData: Uint8Array;
  vrfInputDataLen: number;
};

/** Plain structured-cloneable reply from a ticket-generation worker thread. */
export type TicketGenResponse =
  { id: number; ok: true; signatures: Uint8Array } | { id: number; ok: false; error: string };
