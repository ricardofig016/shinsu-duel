import * as IdFactory from "./IdFactory.js";
import { markInputFault } from "./InputFault.js";
import EVT from "./EventCatalog.js";

/**
 * Explicit lifecycle state for the game engine.
 *
 * IDLE       — no pending decisions; accepting player actions and normal
 *              event flow.
 * RESOLVING  — one or more pending decisions exist; player actions are
 *              blocked; the game is waiting for a human choice before
 *              continuing resolution.
 */
export const ResolutionState = Object.freeze({
  IDLE: "idle",
  RESOLVING: "resolving",
});

/** Maximum nested pending decision depth before the engine rejects
 *  re-entrancy as a probable infinite loop. */
export const MAX_RESOLUTION_DEPTH = 16;

/**
 * The pending player decisions of one game: the active decision, the LIFO
 * stack of decisions it interrupted, the resolution state and depth, the
 * re-entrancy guard, and each decision's continuation queue.
 *
 * `GameState` owns the instance and is the only caller; its decision methods
 * delegate here.
 */
export default class PendingDecisions {
  #eventBus;
  #logger;
  #findUnit;
  #usernames;
  #active = null;
  #stack = [];
  #state = ResolutionState.IDLE;
  #depth = 0;
  #isExecutingResolution = false;

  /**
   * @param {object} deps
   * @param {import("./EventBus.js").default} deps.eventBus publishes DECISION_PENDING / DECISION_RESOLVED
   * @param {{ beginUserInput: Function, endUserInput: Function }} deps.logger brackets each resolution as user input
   * @param {(unitId: string) => object|null} deps.findUnit resolves live units, for stale-candidate checks
   * @param {string[]} deps.usernames the players allowed to own a decision
   */
  constructor({ eventBus, logger, findUnit, usernames }) {
    this.#eventBus = eventBus;
    this.#logger = logger;
    this.#findUnit = findUnit;
    this.#usernames = usernames;
  }

  get active() {
    return this.#active;
  }

  get state() {
    return this.#state;
  }

  get depth() {
    return this.#depth;
  }

  get isExecutingResolution() {
    return this.#isExecutingResolution;
  }

  /**
   * Create and publish a pending decision, transitioning into RESOLVING.
   * A decision created while another is pending is stacked LIFO, so the
   * newest is resolved first. Nesting is capped at MAX_RESOLUTION_DEPTH.
   */
  create({ owner, type, candidates, minChoices = 1, maxChoices = minChoices, resolve, lockedIds = [], unitId = null }) {
    if (this.#depth >= MAX_RESOLUTION_DEPTH) {
      throw new Error(
        `Maximum nested pending decision depth (${MAX_RESOLUTION_DEPTH}) exceeded. ` +
        "Check for infinite decision loops in resolution callbacks."
      );
    }
    if (!this.#usernames.includes(owner)) throw new Error("Decision owner must be a game player.");
    if (!Array.isArray(candidates) || candidates.length < minChoices) {
      throw new Error("Not enough valid candidates for the requested decision.");
    }

    const decision = {
      decisionId: IdFactory.decisionId(),
      owner,
      type,
      candidates: candidates.map((candidate) => {
        const { id, name, hp, ...extra } = candidate;
        // Marks real game units so a choice of a unit destroyed while the
        // decision was pending can be rejected. Card selections are not units.
        const isUnit = Boolean(this.#findUnit(id));
        return { id, name, hp, ...extra, _isUnit: isUnit };
      }),
      minChoices,
      maxChoices,
      lockedIds: [...lockedIds],
      // Internal lifecycle binding: which unit's choice this is, so a unit
      // leaving play can cancel its own pending decisions. Never serialized.
      unitId,
      resolve,
      continuations: [],
    };

    // Inside a resolve callback the active decision is the one being resolved;
    // resolve()'s finally block retires it, so it must not be stacked as well.
    if (this.#active && !this.#isExecutingResolution) {
      this.#stack.push(this.#active);
    }
    this.#active = decision;
    this.#state = ResolutionState.RESOLVING;
    this.#depth++;

    this.#publish(decision);
    return decision.decisionId;
  }

  /**
   * Resolve the active decision. Not re-entrant: a resolve callback or
   * continuation that calls this throws; nested decisions use `create`.
   */
  resolve({ decisionId, choices, username } = {}) {
    if (this.#isExecutingResolution) {
      throw new Error(
        "Cannot resolve a decision from within a resolution callback. " +
        "Use createPendingDecision for nested decisions."
      );
    }
    const pending = this.#active;
    if (!pending) throw new Error("There is no pending decision.");
    if (username && username !== pending.owner) throw new Error("Only the decision owner may resolve it.");
    if (decisionId !== pending.decisionId) throw new Error("Decision ID does not match the pending decision.");
    if (!Array.isArray(choices)) throw new Error("Decision choices must be an array.");
    if (choices.length < pending.minChoices || choices.length > pending.maxChoices) {
      throw new Error("Invalid number of selected choices.");
    }
    if (new Set(choices).size !== choices.length) throw new Error("Decision choices must be unique.");

    const candidateIds = new Set(pending.candidates.map((candidate) => candidate.id));
    if (choices.some((choice) => !candidateIds.has(choice))) {
      throw new Error("Decision contains an invalid candidate.");
    }

    // Engine-committed candidates (e.g. mandatory Taunt targets) are rendered
    // pre-selected and are never part of the player's selection.
    const lockedIdSet = new Set(pending.lockedIds ?? []);
    if (choices.some((choice) => lockedIdSet.has(choice))) {
      throw new Error("Decision choices must not include engine-committed targets.");
    }

    const stale = choices.filter((id) => {
      const candidate = pending.candidates.find((c) => c.id === id);
      return candidate?._isUnit && !this.#findUnit(id);
    });
    if (stale.length > 0) {
      throw new Error(`Cannot select destroyed unit(s): ${stale.join(", ")}.`);
    }

    // Resolve the selected state first, then retire this decision before
    // running continuations so a later effect may create its own choice.
    this.#logger.beginUserInput({ kind: "decision", payload: { decisionId, choices, username } });
    try {
      this.#isExecutingResolution = true;
      try {
        pending.resolve?.(choices);
      } finally {
        this.#isExecutingResolution = false;
        // The resolve callback may have replaced the active decision with a
        // nested one; only a still-active decision is popped.
        if (this.#active === pending) {
          this.#active = this.#stack.pop() || null;
        }
        this.#depth = Math.max(0, this.#depth - 1);
        if (!this.#active) {
          this.#state = ResolutionState.IDLE;
        }
      }

      this.#runContinuations(pending);

      this.#eventBus.emit(EVT.DECISION_RESOLVED, { decisionId, owner: pending.owner, type: pending.type, choices });

      // A stacked decision that became active again is re-announced.
      if (this.#active) this.#publish(this.#active);

      this.#logger.endUserInput({ ok: true });
    } catch (error) {
      this.#logger.endUserInput({ ok: false, error });
      throw markInputFault(error);
    }
  }

  /** Add FIFO work that runs after the active decision resolves, or now when none is pending. */
  appendContinuation(continuation) {
    if (!this.#active) {
      continuation();
      return;
    }
    this.#active.continuations.push(continuation);
  }

  /**
   * Cancel pending decisions matching `predicate` without running their
   * resolve callbacks or continuations. Matching decisions are popped from
   * the top first, then dropped from the stack; the next stacked decision,
   * if any, becomes active.
   *
   * @param {(decision: object) => boolean} predicate
   * @returns {number} the number of decisions cancelled
   */
  cancel(predicate) {
    if (typeof predicate !== "function") return 0;
    const cancelled = [];
    let removed = 0;
    while (this.#active && predicate(this.#active)) {
      cancelled.push(this.#active);
      this.#active = this.#stack.pop() || null;
      removed++;
    }
    const kept = this.#stack.filter((d) => {
      if (!predicate(d)) return true;
      cancelled.push(d);
      return false;
    });
    removed += this.#stack.length - kept.length;
    this.#stack = kept;
    if (removed > 0) {
      this.#depth = Math.max(0, this.#depth - removed);
      if (!this.#active) this.#state = ResolutionState.IDLE;
    }
    for (const decision of cancelled) {
      this.#eventBus.emit(EVT.DECISION_CANCELLED, { decisionId: decision.decisionId, owner: decision.owner, type: decision.type });
    }
    return removed;
  }

  /**
   * The resolution fields of `GameState.toSerializedState()`, keyed by their
   * serialized names. Candidates keep only their public fields; callbacks,
   * continuations, and the unit binding are never serialized.
   */
  toSerializedState() {
    const pending = this.#active;
    return {
      resolutionState: this.#state,
      resolutionDepth: this.#depth,
      isExecutingResolution: this.#isExecutingResolution,
      pendingDecision: pending
        ? {
            decisionId: pending.decisionId,
            owner: pending.owner,
            type: pending.type,
            candidates: pending.candidates.map(({ id, name, hp }) => ({ id, name, hp })),
            minChoices: pending.minChoices,
            maxChoices: pending.maxChoices,
            lockedIds: pending.lockedIds,
          }
        : null,
      pendingDecisionStackDepth: this.#stack.length,
    };
  }

  /**
   * Run a decision's continuations in FIFO order. A continuation that creates
   * a new decision suspends the queue: the rest move onto the new decision and
   * run once it resolves, so an action's completion never runs ahead of a
   * nested choice.
   */
  #runContinuations(decision) {
    while (decision.continuations.length > 0) {
      const next = decision.continuations.shift();
      next();
      if (this.#active && this.#active !== decision) {
        this.#active.continuations.push(...decision.continuations);
        decision.continuations.length = 0;
        return;
      }
    }
  }

  #publish(decision) {
    this.#eventBus.emit(EVT.DECISION_PENDING, {
      decisionId: decision.decisionId,
      owner: decision.owner,
      type: decision.type,
      candidates: decision.candidates,
      minChoices: decision.minChoices,
      maxChoices: decision.maxChoices,
      lockedIds: decision.lockedIds,
    });
  }
}
