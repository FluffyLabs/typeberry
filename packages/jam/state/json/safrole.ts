import { tryAsPerEpochBlock } from "@typeberry/block";
import { fromJson } from "@typeberry/block/json/index.js";
import { Ticket } from "@typeberry/block/tickets.js";
import type { ChainSpec } from "@typeberry/config";
import type { BandersnatchKey } from "@typeberry/crypto";
import { type FromJson, json } from "@typeberry/utils";
import { type SafroleSealingKeys, SafroleSealingKeysData } from "../index.js";

export const ticketFromJson: FromJson<Ticket> = json.object<Ticket>(
  {
    id: fromJson.bytes32(),
    attempt: fromJson.ticketAttempt,
  },
  Ticket.create,
);

export class TicketsOrKeys {
  static fromJson(): FromJson<TicketsOrKeys> {
    return {
      keys: json.optional<BandersnatchKey[]>(json.array(fromJson.bytes32())),
      tickets: json.optional<Ticket[]>(json.array(ticketFromJson)),
    };
  }

  keys?: BandersnatchKey[];
  tickets?: Ticket[];

  static toSafroleSealingKeys(data: TicketsOrKeys, chainSpec: ChainSpec): SafroleSealingKeys {
    if (data.keys !== undefined) {
      return SafroleSealingKeysData.keys(tryAsPerEpochBlock(data.keys, chainSpec));
    }

    if (data.tickets !== undefined) {
      return SafroleSealingKeysData.tickets(tryAsPerEpochBlock(data.tickets, chainSpec));
    }

    throw new Error("Neither tickets nor keys are defined!");
  }
}
