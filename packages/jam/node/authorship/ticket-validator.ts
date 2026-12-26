import type { EntropyHash, Epoch } from "@typeberry/block";
import type { SignedTicket } from "@typeberry/block/tickets.js";
import type { ChainSpec } from "@typeberry/config";
import { type TicketValidator, ValidationError, type VerifiedTicket } from "@typeberry/jamnp-s";
import type { State } from "@typeberry/state";
import bandersnatchVrf from "@typeberry/transition/safrole/bandersnatch-vrf.js";
import { Result } from "@typeberry/utils";

export class BandersnatchTicketValidator implements TicketValidator {
  static new(chainSpec: ChainSpec, getState: () => State) {
    return new BandersnatchTicketValidator(chainSpec, getState);
  }

  private constructor(
    private readonly chainSpec: ChainSpec,
    private readonly getState: () => State,
  ) {}

  async validate(epochIndex: Epoch, inTickets: SignedTicket[]): Promise<Result<VerifiedTicket[], ValidationError>> {
    const state = this.getState();
    const stateEpoch = Math.floor(state.timeslot / this.chainSpec.epochLength);
    if (epochIndex < stateEpoch || epochIndex > stateEpoch + 1) {
      return Result.error(ValidationError.InvalidProof, () => `ticket batch targets an invalid epoch ${epochIndex}`);
    }
    const entropy = this.getTicketEntropy(epochIndex, state);
    const { isValid, tickets } = await bandersnatchVrf.verifyTickets(
      state.designatedValidatorData.length,
      state.epochRoot,
      inTickets,
      entropy,
    );

    if (tickets.length !== inTickets.length) {
      return Result.error(
        ValidationError.ValidatorUnavailable,
        () => `io size mismatch got: ${tickets.length}, expected ${inTickets.length}`,
      );
    }

    if (!isValid) {
      return Result.error(ValidationError.InvalidProof, () => "bandersnatch proof rejected");
    }

    return Result.ok(inTickets.map((ticket, index) => ({ ticket, id: tickets[index] })));
  }

  private getTicketEntropy(epochIndex: Epoch, state: State): EntropyHash {
    const stateEpoch = Math.floor(state.timeslot / this.chainSpec.epochLength);
    return epochIndex > stateEpoch ? state.entropy[1] : state.entropy[2];
  }
}
