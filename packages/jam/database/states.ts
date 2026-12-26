import type { HeaderHash, StateRootHash } from "@typeberry/block";
import type { ServicesUpdate, State } from "@typeberry/state";
import type { OK, Result } from "@typeberry/utils";

/** A potential error that occured during state update. */
export enum StateUpdateError {
  /** A conflicting state update has been provided. */
  Conflict = 0,
  /** There was an error committing the changes. */
  Commit = 1,
}

/** Interface to initialize states db. Typically used in conjunction with `StatesDb`. */
export interface InitStatesDb<T = State> {
  /** Insert a pre-defined initial state directly into the database. */
  insertInitialState(headerHash: HeaderHash, initialState: T): Promise<Result<OK, StateUpdateError>>;
}

/** Interface for accessing states stored in the database. */
export interface StatesDb<T extends State = State> {
  /** Compute a state root for given state. */
  getStateRoot(state: T): Promise<StateRootHash>;

  /**
   * Apply & commit a state update.
   *
   * NOTE: for efficiency, the implementation MAY alter given `state` object.
   */
  updateAndSetState(
    header: HeaderHash,
    state: T,
    update: Partial<State & ServicesUpdate>,
  ): Promise<Result<OK, StateUpdateError>>;

  /** Retrieve posterior state of given header. */
  getState(header: HeaderHash): T | null;

  /**
   * Notify the backend about newly finalized blocks, in ancestor-first order.
   *
   * Backends that share data between states (e.g. a content-addressed values DB)
   * use this to move the blocks' references from speculative to finalized.
   * MUST be called before `markUnused` of the same finality round, otherwise
   * the newly finalized blocks would be treated as dead forks and values still
   * referenced by the finalized state could be dropped.
   */
  commitFinalized(headers: HeaderHash[]): void;

  /** Mark state as no longer needed. Backend may remove it asynchronously. */
  markUnused(header: HeaderHash): void;

  /**
   * Apparent on-disk size of the database in bytes, used for monitoring.
   *
   * Returns `null` when the size is unknown. Backends that are not persisted
   * (e.g. in-memory) may omit the method entirely.
   */
  diskSizeInBytes?(): number | null;

  /** Close the database and free resources. */
  close(): Promise<void>;
}
