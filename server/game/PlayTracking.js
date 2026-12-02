/** Sentinel key for a repeat_play with no card name — "the next card you
 *  play" applies to any card. Card names are never `*`. */
const WILDCARD_REPEAT_KEY = "*";

/**
 * Per-player and per-unit play counters the rules read: cards played this
 * round (`first_card_this_round`), skills played this game (evolution
 * counters), pending repeat plays, units that used an ability this round
 * (`modify_keyword` `first`), and units whose Barrier absorbed a hit this round.
 *
 * `GameState` owns the instance and exposes these operations as its own
 * methods; it calls `resetRound()` on round start and `resetTurn()` on turn end.
 */
export default class PlayTracking {
  #cardsPlayedThisRound = new Map();
  // Game-long and cumulative: never cleared mid-game.
  #skillsPlayedThisGame = new Map();
  // username → Map<lower-cased card name | WILDCARD_REPEAT_KEY, remaining plays>.
  #repeatPlays = new Map();
  #abilitiesUsedThisRound = new Set();
  #barrierUsedThisRound = new Set();

  recordCardPlayed(username) {
    this.#cardsPlayedThisRound.set(username, this.getCardsPlayedThisRound(username) + 1);
  }

  getCardsPlayedThisRound(username) {
    return this.#cardsPlayedThisRound.get(username) || 0;
  }

  recordSkillPlayed(username) {
    this.#skillsPlayedThisGame.set(username, this.getSkillsPlayedThisGame(username) + 1);
  }

  getSkillsPlayedThisGame(username) {
    return this.#skillsPlayedThisGame.get(username) || 0;
  }

  /**
   * Queue `amount` extra plays of `cardName` for `username`. An omitted
   * `cardName` is a wildcard: the next card the player plays is replayed.
   */
  queueRepeatPlay(username, cardName, amount) {
    if (!this.#repeatPlays.has(username)) this.#repeatPlays.set(username, new Map());
    const byName = this.#repeatPlays.get(username);
    const key = cardName ? String(cardName).toLowerCase() : WILDCARD_REPEAT_KEY;
    byName.set(key, (byName.get(key) || 0) + amount);
  }

  /**
   * Consume and clear the repeat count for `cardName` plus any wildcard count.
   * @returns {number} the number of extra plays queued (0 if none).
   */
  consumeRepeatPlays(username, cardName) {
    const byName = this.#repeatPlays.get(username);
    if (!byName) return 0;
    const key = String(cardName).toLowerCase();
    const named = byName.get(key) || 0;
    const wildcard = byName.get(WILDCARD_REPEAT_KEY) || 0;
    byName.delete(key);
    byName.delete(WILDCARD_REPEAT_KEY);
    return named + wildcard;
  }

  markAbilityUsed(unitId) {
    this.#abilitiesUsedThisRound.add(unitId);
  }

  hasUsedAbilityThisRound(unitId) {
    return this.#abilitiesUsedThisRound.has(unitId);
  }

  /**
   * Spend `unitId`'s Barrier for this round.
   * @returns {boolean} true when this call spent it, false when it was already spent.
   */
  consumeBarrier(unitId) {
    if (this.#barrierUsedThisRound.has(unitId)) return false;
    this.#barrierUsedThisRound.add(unitId);
    return true;
  }

  resetRound() {
    this.#barrierUsedThisRound.clear();
    this.#cardsPlayedThisRound.clear();
    this.#abilitiesUsedThisRound.clear();
  }

  /** Repeat plays are turn-scoped. */
  resetTurn() {
    this.#repeatPlays.clear();
  }

  /**
   * Sets serialize sorted. Maps serialize in insertion order, which is a
   * function of the action stream: canonicalizing it would desynchronize the
   * serialization from the diff-based replay reconstruction, which rebuilds
   * keys in event order.
   */
  toSerializedState() {
    const repeatPlays = {};
    for (const [username, byName] of this.#repeatPlays) {
      repeatPlays[username] = Object.fromEntries(byName);
    }
    return {
      barrierUsedThisRound: [...this.#barrierUsedThisRound].sort(),
      abilitiesUsedThisRound: [...this.#abilitiesUsedThisRound].sort(),
      cardsPlayedThisRound: Object.fromEntries(this.#cardsPlayedThisRound),
      skillsPlayedThisGame: Object.fromEntries(this.#skillsPlayedThisGame),
      repeatPlays,
    };
  }
}
