import type { Epoch } from "@typeberry/block";
import { HashSet } from "@typeberry/collections";
import type { VerifiedTicket } from "./ticket-validator.js";

/**
 * In-memory pool of verified tickets for the current epoch, keyed by ticket id.
 *
 * Switching to a new epoch clears everything older.
 */
export class VerifiedTicketPool {
  private epoch: Epoch | null = null;
  private tickets: VerifiedTicket[] = [];
  private idSet = HashSet.new<VerifiedTicket["id"]>();

  static new() {
    return new VerifiedTicketPool();
  }

  private constructor() {}

  /** Add pre-verified tickets to the pool, deduping by id. */
  add(epochIndex: Epoch, verifiedTickets: readonly VerifiedTicket[]): void {
    if (this.epoch !== null && this.epoch !== epochIndex) {
      this.tickets = [];
      this.idSet = HashSet.new();
    }
    this.epoch = epochIndex;
    for (const entry of verifiedTickets) {
      if (!this.idSet.has(entry.id)) {
        this.tickets.push(entry);
        this.idSet.insert(entry.id);
      }
    }
  }

  /** Returns the verified tickets for the given epoch, or an empty array if none. */
  getForEpoch(epochIndex: Epoch): readonly VerifiedTicket[] {
    return this.epoch === epochIndex ? this.tickets : [];
  }
}
