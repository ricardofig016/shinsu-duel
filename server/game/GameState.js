import ShinsuService from "./services/ShinsuService.js";
import ZoneService from "./services/ZoneService.js";
import LifecycleEngine from "./services/LifecycleEngine.js";
import TriggerManager from "./services/TriggerManager.js";
import PassiveManager from "./services/PassiveManager.js";
import GlobalRuleRegistry from "./services/GlobalRuleRegistry.js";
import LighthouseService from "./services/LighthouseService.js";
import CombatSlotService from "./services/CombatSlotService.js";
import UnitService from "./services/UnitService.js";
import AttributeRegistry from "./attributes/AttributeRegistry.js";
import AnimaEngine from "./attributes/AnimaEngine.js";
import HwayeomsaEngine from "./attributes/HwayeomsaEngine.js";
import JeonsulsaEngine from "./attributes/JeonsulsaEngine.js";
import AbilityRegistry from "./registries/abilityRegistry.js";
import KeywordResolver from "./services/KeywordResolver.js";
import * as IdFactory from "./IdFactory.js";
import EVT from "./EventCatalog.js";
import cards from "../data/cards.json" with { type: "json" };
import positions from "../data/positions.json" with { type: "json" };
import GameClock from "./GameClock.js";
import EventBus from "./EventBus.js";
import ModifierStack, { getModifierCounter } from "./ModifierStack.js";
import createActionRegistry from "./registries/actionRegistry.js";
import Logger from "./Logger.js";
import Card from "./Card.js";
import { isTestCard } from "../utils/test-card.js";
import PendingDecisions, { ResolutionState } from "./PendingDecisions.js";
import { currentPlaybackCause, recordMatchStep, togetherInPlayback, withPlaybackCause } from "./MatchPlayback.js";
import { markInputFault } from "./InputFault.js";
import PlayTracking from "./PlayTracking.js";
import { projectClientState } from "./ClientProjection.js";
import { createSnapshot, serializeState } from "./StateSerialization.js";

export default class GameState {
  // game settings
  static INIT_HAND_SIZE = 5;
  static INIT_DECK_SIZE = 30;
  static MAX_CARD_COPIES = 3;
  static INIT_LIGHTHOUSE_AMOUNT = 20;
  static PER_ROUND_DRAW_AMOUNT = 1;
  static MAX_NORMAL_SHINSU = 10;
  static MAX_RECHARGED_SHINSU = 2;

  // data
  static cards = cards;
  static positions = positions;

  /**
   *
   * @param {string} roomCode unique room code for this game
   * @param {Array<string>} usernames array of exactly 2 usernames
   * @param {Object} decks (optional) dictionary mapping each username to an array of cardIds to use as that player's deck. If omitted, a deterministic default deck is generated.
   * @param {string} firstPlayer (optional) username of the player to take the first turn. If omitted, the first username is chosen deterministically.
   * @param {Object} options (optional) additional configuration options.
   * @param {SeededRng} options.rng required seeded RNG (implementing next() and getState()) for deterministic random events (Blinded targeting, etc.). There is no Math.random fallback.
   * @param {boolean} [options.enforceDeckRules] whether deck construction enforces the RULES.md deck rules (default true); dev rooms pass false to deal anything buildable
   * @param {Array} [options.loggerBackends] extra Logger backends attached at construction so they observe every entry, including InitialState.
   */
  constructor(roomCode, usernames, decks = {}, firstPlayer = null, options = {}) {
    if (!roomCode || !usernames || usernames.length !== 2)
      throw new Error(
        "Invalid arguments: roomCode and usernames are required and must have exactly 2 usernames."
      );
    if (firstPlayer && !usernames.includes(firstPlayer))
      throw new Error("firstPlayer must be one of the usernames in the game");

    // Capture the ID counters BEFORE this game generates any entities, so a
    // replay can restore the exact starting position and reproduce identical ids.
    this._startingCounters = IdFactory.getCounters();
    this._startingModifierCounter = getModifierCounter();

    this._clock = new GameClock();
    this.eventBus = new EventBus(this._clock);
    this.modifierStack = new ModifierStack(this.eventBus, this._clock);

    // Injectable card catalog: tests supply a stable fixture set; production
    // falls back to the compiled static catalog.
    this.cards = options.cards ?? GameState.cards;

    // Deck-rule enforcement mode. Default (and replay default for artifacts
    // recorded before the option existed) is strict RULES.md enforcement;
    // dev rooms deal player decks that only satisfy the buildable contract,
    // so they construct their games with `enforceDeckRules: false`.
    this._enforceDeckRules = options.enforceDeckRules !== false;

    // Trigger and passive managers own event subscriptions for field units.
    this._triggerManager = new TriggerManager(this.eventBus);
    this._passiveManager = new PassiveManager(this.eventBus);
    this._globalRuleRegistry = new GlobalRuleRegistry();

    // Ability Registry for runtime-granted abilities
    this._abilityRegistry = new AbilityRegistry();

    // Cross-system cleanup: when an ability modifier is revoked,
    // remove the corresponding AbilityRegistry entry; when an HP stat
    // modifier is revoked (equipment detach), restore the raised max/current HP.
    this.modifierStack.onRevoke((mod) => {
      if (mod.type === "ability" && this._abilityRegistry) {
        this._abilityRegistry.revokeBySource(mod.targetId, mod.sourceId);
      }
      if (mod.type === "stat" && mod.key === "hp" && typeof mod.value === "number") {
        const unit = this._findUnit(mod.targetId);
        if (unit && unit.card) {
          unit.card.maxHp = Math.max(0, unit.card.maxHp - mod.value);
          unit.currentHp = Math.max(1, Math.min(unit.currentHp, unit.card.maxHp));
        }
      }
      // A trait change (e.g. Immune revoked) can change which units a
      // landmark's global grant/cap should affect.
      if (mod.type === "trait" && mod.sourceType !== "landmark") {
        this._globalRuleRegistry?.reconcile(this);
      }
    });

    // Symmetric to onRevoke: a trait grant (e.g. Immune) can also change
    // which units a landmark's global grant/cap should affect.
    this.modifierStack.onApply((mod) => {
      if (mod.type === "trait" && mod.sourceType !== "landmark") {
        this._globalRuleRegistry?.reconcile(this);
      }
    });

    this.actionRegistry = createActionRegistry();
    this.logger = new Logger(this.eventBus, {
      snapshotFn: () => this._createSnapshot(),
      serializeFn: () => this.toSerializedState(),
      backends: options.loggerBackends ?? [],
    });

    // Attribute Registry
    this._attributeRegistry = new AttributeRegistry();
    this._attributeRegistry.register("anima", new AnimaEngine(this.eventBus));
    this._attributeRegistry.register("hwayeomsa", new HwayeomsaEngine(this.eventBus, this.cards));
    // `cards` is passed so the engine can look up the Conduit card data to
    // summon; the injectable catalog keeps production and tests aligned.
    this._attributeRegistry.register("jeonsulsa", new JeonsulsaEngine(this.eventBus, this.cards));

    this._playTracking = new PlayTracking();

    // Equipment-scoped triggered-effect subscriptions (equipmentId → unsubscribe).
    this._equipmentTriggerSubscriptions = new Map();

    // Unit lookup index (O(1) by id)
    this._unitIndex = new Map();

    // Injectable RNG for deterministic random behavior (Blinded, etc.)
    if (!options.rng || typeof options.rng.next !== "function" || typeof options.rng.getState !== "function") {
      throw new Error(
        "GameState requires a seeded RNG (options.rng) implementing next() and getState(); " +
          "construct one with `new SeededRng(seed)`."
      );
    }
    this._rng = options.rng;

    // Deterministic first player
    this.roomCode = roomCode;
    this.usernames = usernames;
    this.round = 1;
    this.currentTurn = firstPlayer || this.usernames[0];
    this.roundEndOnTurnEnd = false;
    this.gameOver = null; // { winner, reason }

    this._decisions = new PendingDecisions({
      eventBus: this.eventBus,
      logger: this.logger,
      findUnit: (unitId) => this._findUnit(unitId),
      usernames: this.usernames,
    });

    // initialize game state
    this.playerStates = {
      [this.usernames[0]]: this.#initializePlayerState(this.usernames[0], decks[this.usernames[0]]),
      [this.usernames[1]]: this.#initializePlayerState(this.usernames[1], decks[this.usernames[1]]),
    };

    // Capture the FULL deck before the initial draw so a replay
    // can reconstruct the identical starting deck.
    const decksMeta = {};
    for (const username of this.usernames) {
      decksMeta[username] = this.playerStates[username].deck.map((c) => c.cardId);
    }

    for (const username of this.usernames) {
      ZoneService.draw(this.playerStates[username], GameState.INIT_HAND_SIZE, this);
    }
    this.#resetShinsu(this.usernames);

    this.#wireLifecycleEvents();

    // Record the initial state for replay before any event fires.
    const rngState = typeof this._rng?.getState === "function" ? this._rng.getState() : null;
    const rngSeed = rngState ? rngState.seed : null;
    this.logger.recordInitialState({
      roomCode,
      usernames: [...this.usernames],
      decks: decksMeta,
      firstPlayer: this.currentTurn,
      rngSeed,
      rngState,
      enforceDeckRules: this._enforceDeckRules,
      startingCounters: this._startingCounters,
      startingModifierCounter: this._startingModifierCounter,
    });

    // Emit initial game events using canonical names
    this.eventBus.emit(EVT.GAME_STARTED, this.playerStates);
    this.eventBus.emit(EVT.ROUND_START, {
      username: this.currentTurn,
      round: this.round,
      playerStates: this.playerStates,
    });
    this.eventBus.emit(EVT.TURN_START, {
      username: this.currentTurn,
      round: this.round,
    });
  }

  /**
   * Wire authoritative lifecycle event handlers.
   *
   * Centralised here so every rule backed by a lifecycle phase
   * is clearly visible and testable by emitting the matching event.
   */
  #wireLifecycleEvents() {
    // Undying: intercept lethal damage, restore to 1 HP, consume trait.
    this.eventBus.on(EVT.UNIT_DEATH_INTENT, (payload, context) => {
      const { targetId } = payload;
      const unit = this._findUnit(targetId);
      if (!unit || !this.modifierStack.has(targetId, "trait", "undying")) return;
      UnitService.setHp(unit, 1);
      this.modifierStack.removeWhere(
        (m) => m.targetId === targetId && m.type === "trait" && m.key === "undying"
      );
      this.eventBus.emit(EVT.UNIT_UNDYING_TRIGGERED, { unitId: targetId, unit });
      context.cancel("undying");
    }, { phase: "pre" });

    // Game-over: deck exhausted
    this.eventBus.on(EVT.GAME_DECK_EMPTY, ({ username, owner }) => {
      const loser = username || owner;
      if (!loser || this.gameOver) return;
      this.gameOver = { winner: this.opponentOf(loser), reason: "deck exhausted" };
      this.eventBus.emit(EVT.GAME_OVER, this.gameOver);
    }, { phase: "execute" });

    // Game-over: lighthouses depleted
    this.eventBus.on(EVT.GAME_LIGHTHOUSES_DEPLETED, ({ owner, loser }) => {
      const defeatedPlayer = owner || loser;
      if (!defeatedPlayer || this.gameOver) return;
      this.gameOver = { winner: this.opponentOf(defeatedPlayer), reason: "lighthouses depleted" };
      this.eventBus.emit(EVT.GAME_OVER, this.gameOver);
    }, { phase: "execute" });

    // Round start: reset per-round play tracking and combat slots
    this.eventBus.on(EVT.ROUND_START, () => {
      this._playTracking.resetRound();
      for (const username of this.usernames) {
        CombatSlotService.resetAll(this.playerStates[username], this.eventBus);
      }
    }, { phase: "execute" });

    // Round end: remove conditions, reset Shinheuh slot
    this.eventBus.on(EVT.ROUND_END, () => this.completeActionAfterDecision(() => {
      for (const username of this.usernames) {
        const field = this.playerStates[username]?.field;
        if (!field) continue;
        const allUnits = [...(field.frontline || []), ...(field.backline || [])];
        for (const unit of allUnits) {
          this.modifierStack.removeWhere(
            (m) => m.targetId === unit.id && m.type === "condition",
            "round-end"
          );
        }
        CombatSlotService.resetShinheuhSlot(this.playerStates[username], this.eventBus);
      }
      // A continuous grant_global_condition (e.g. Name Hunt Station's Rooted)
      // is a condition, so the wipe above just removed it too — reapply it
      // for every unit that still matches an active grant.
      this._globalRuleRegistry?.reconcile(this);
    }), { phase: "post", priority: 100 });

    this.eventBus.on(EVT.TURN_END, () => {
      this._playTracking.resetTurn();
    }, { phase: "execute" });
  }

  #initializePlayerState(username, deck = null) {
    if (!deck) deck = this.#defaultDeckOfCardIds();

    // Codes for the five main positions (special kinds carry no combat slot).
    const combatSlotCodes = Object.keys(GameState.positions);

    const builtDeck = this.#buildDeckFromCardIds(deck, username);

    return {
      combatSlotCodes: combatSlotCodes,
      combatSlots: Object.fromEntries(combatSlotCodes.map((code) => [code, { available: true }])),
      deck: builtDeck,
      // Immutable record of the starting deck composition, used by the
      // `started_with_card` predicate. Card names suffice: a name is present
      // exactly when the starting deck held at least one copy of that card.
      startingDeck: builtDeck.map((card) => card.name),
      discard: [],
      lighthouses: { amount: GameState.INIT_LIGHTHOUSE_AMOUNT, max: 40 },
      field: { frontline: [], backline: [] },
      hand: [],
      shinsu: {},
      shinheuhSlot: { available: false, used: false },
      fireCharges: 0,
      username: username,
    };
  }

  /**
   * Build a deck from an array of card ids.
   * Under strict enforcement (default) a deck holds exactly
   * `INIT_DECK_SIZE` cards and up to `MAX_CARD_COPIES` copies of each card,
   * with no Unreachable and no test cards (RULES.md). When rule enforcement
   * is off (dev rooms), only the buildable contract applies: every id must
   * resolve in the catalog.
   * @param {Array<number>} cardIds array of card ids
   * @returns {Array<Card>} Array of Card objects
   */
  #buildDeckFromCardIds(cardIds, username) {
    if (!Array.isArray(cardIds)) throw new Error("deck must be an array of cardIds.");
    if (this._enforceDeckRules && cardIds.length !== GameState.INIT_DECK_SIZE)
      throw new Error(`deck must be an array of ${GameState.INIT_DECK_SIZE} cardIds.`);

    const deck = [];
    const copyCounts = new Map();
    cardIds.forEach((cardId) => {
      const cardData = this.cards[cardId];
      if (cardData === undefined) throw new Error(`Card with cardId ${cardId} does not exist`);
      if (!this._enforceDeckRules) {
        deck.push(new Card(cardId, cardData, username, this.eventBus));
        return;
      }
      if ((cardData.deckConstraints || []).some((constraint) => constraint.type === "unreachable")) {
        throw new Error(`Card "${cardData.name}" is unreachable and cannot be included in a deck.`);
      }
      if (isTestCard(cardData)) {
        throw new Error(`Card "${cardData.name}" is a test card and cannot be included in a deck.`);
      }
      const copies = (copyCounts.get(cardId) || 0) + 1;
      if (copies > GameState.MAX_CARD_COPIES) {
        throw new Error(
          `Card "${cardData.name}" appears ${copies} times; a deck may contain up to ${GameState.MAX_CARD_COPIES} copies of each card.`
        );
      }
      copyCounts.set(cardId, copies);
      deck.push(new Card(cardId, cardData, username, this.eventBus));
    });
    return deck;
  }

  /**
   * Card ids eligible for deck construction (excludes `unreachable` cards).
   * Single source of truth shared by the default-deck fallbacks.
   * @returns {Array<number>}
   */
  static getEligibleCardIds(cards = GameState.cards) {
    return Object.values(cards)
      .filter((card) => !(card.deckConstraints || []).some((constraint) => constraint.type === "unreachable"))
      .map((card) => card.cardId);
  }

  /**
   * The default-deck pool: every deck-legal card repeated up to
   * `MAX_CARD_COPIES` times, so a legal deck can be drawn from the pool by
   * taking `INIT_DECK_SIZE` entries. Test cards are excluded: they never
   * belong in a dealt deck.
   * @returns {Array<number>}
   */
  static getDeckPoolCardIds(cards = GameState.cards) {
    const pool = [];
    for (const card of Object.values(cards)) {
      if ((card.deckConstraints || []).some((constraint) => constraint.type === "unreachable")) continue;
      if (isTestCard(card)) continue;
      for (let copy = 0; copy < GameState.MAX_CARD_COPIES; copy++) pool.push(card.cardId);
    }
    return pool;
  }

  /**
   * Deterministic fallback deck used only when a caller omits `decks`.
   * Randomized deck generation (shuffling) is handled by `gameFactory` so the
   * engine's constructor never consumes RNG — keeping replay construction
   * RNG-neutral.
   * @returns {Array<number>} Array of cardIds
   */
  #defaultDeckOfCardIds() {
    const pool = GameState.getDeckPoolCardIds(this.cards);
    if (pool.length < GameState.INIT_DECK_SIZE) {
      throw new Error("Not enough eligible cards to generate a legal deck.");
    }
    return pool.slice(0, GameState.INIT_DECK_SIZE);
  }

  /** The per-seat client view; see `ClientProjection.js`. */
  getClientState(username) {
    return projectClientState(this, username);
  }

  /** The other player of this two-player game. */
  opponentOf(username) {
    const opponent = this.usernames.find((u) => u !== username);
    if (!opponent) throw new Error(`Opponent for ${username} not found.`);
    return opponent;
  }

  endTurn(isPassAction = false) {
    this.eventBus.emit(EVT.TURN_END, {
      username: this.currentTurn,
      round: this.round,
    });

    this.completeActionAfterDecision(() => {
      if (this.gameOver) return;
      if (isPassAction && this.roundEndOnTurnEnd) this.#endRound();
      else this.roundEndOnTurnEnd = isPassAction;
      this.completeActionAfterDecision(() => this.#startNextTurn());
    });
  }

  #startNextTurn() {
    if (this.gameOver) return;
    this.currentTurn = this.usernames.find((p) => p !== this.currentTurn);
    this.eventBus.emit(EVT.TURN_START, {
      username: this.currentTurn,
      round: this.round,
    });
  }

  /**
   * End the current round now, without flipping the turn. Runs the same
   * processing a round-ending pass does: conditions are removed, shinsu
   * resets to the new round, both players draw, and the round-start phase
   * runs. The pending pass flag is cleared, so the next turn belongs to the
   * new round.
   *
   * The game-over and pending-decision guards make this safe to call outside
   * an action when a caller resolved its own preconditions.
   */
  endRoundNow() {
    if (this.gameOver) throw new Error("The game is over.");
    if (this.hasUnresolvedDecisions()) {
      throw new Error("A player decision must be resolved before the round can end.");
    }
    this.#endRound();
  }

  /**
   * Hand the turn to the other player. Reuses the turn lifecycle, so the
   * turn-end and turn-start phases run exactly as they do after a player
   * action. The pass flag is cleared, so a forced switch never ends the round.
   */
  forceTurn() {
    this.endTurn(false);
  }

  /**
   * Set the round counter directly. No round processing runs: conditions,
   * shinsu, and the per-round draw are left exactly as they are.
   */
  setRound(round) {
    if (!Number.isInteger(round) || round < 1) {
      throw new Error("round must be a positive integer.");
    }
    this.round = round;
  }

  /**
   * End the current round. This method does not flip the turn.
   */
  #endRound() {
    this.eventBus.emit(EVT.ROUND_END, {
      username: this.currentTurn,
      round: this.round,
    });
    this.completeActionAfterDecision(() => this.#startNextRound());
  }

  #startNextRound() {
    if (this.gameOver) return;
    recordMatchStep(this, "round.ended", { round: this.round });
    this.round++;
    togetherInPlayback(this, () => {
      for (const username of this.usernames) ShinsuService.reset(this.playerStates[username], this.round, this.eventBus);
    });
    this.roundEndOnTurnEnd = false; // reset the flag for the next round
    this.#drawForRound(0);
  }

  #drawForRound(index) {
    if (this.gameOver) return;
    const username = this.usernames[index];
    if (username !== undefined) {
      // The per-round draw is a draw like any other: announce each card so
      // `draw` passives observe it. The opening-hand deal stays silent
      // because no unit exists to observe it.
      const { cards: drawn } = ZoneService.draw(this.playerStates[username], GameState.PER_ROUND_DRAW_AMOUNT, this);
      for (const card of drawn) {
        this.eventBus.emit(EVT.CARD_DRAWN, {
          owner: username,
          cardId: card.cardId,
          cardName: card.name,
          card,
          handSize: this.playerStates[username].hand.length,
          deckSize: this.playerStates[username].deck.length,
        });
      }
      this.completeActionAfterDecision(() => this.#drawForRound(index + 1));
      return;
    }
    this.eventBus.emit(EVT.ROUND_START, {
      username: this.currentTurn,
      round: this.round,
      playerStates: this.playerStates,
    });
  }

  getTotalShinsu(username) {
    const player = this.playerStates[username];
    if (!player) throw new Error(`Player ${username} not found.`);
    return ShinsuService.getTotal(player);
  }

  /**
   * Whether the game is currently waiting for one or more player decisions
   * and must not accept new actions or modify the board outside the
   * resolution pipeline.
   */
  hasUnresolvedDecisions() {
    return this._decisions.state === ResolutionState.RESOLVING;
  }

  processAction(action) {
    if (this.gameOver) throw new Error("The game is over.");
    if (this.hasUnresolvedDecisions()) {
      throw new Error("A player decision must be resolved before another action.");
    }

    const { type, data } = action;
    const handler = this.actionRegistry[type];
    if (!handler)
      throw new Error(
        `${type} is an invalid action type\nAvailable types: ${Object.keys(this.actionRegistry).join(", ")}`
      );

    this.logger.beginUserInput({ kind: "action", payload: action });
    try {
      handler.validate(data, this);
      const before = JSON.stringify(this.toSerializedState());
      try { handler.execute(data, this); }
      catch (error) {
        if (JSON.stringify(this.toSerializedState()) !== before) throw markInputFault(error);
        throw error;
      }
      this.logger.endUserInput({ ok: true });
    } catch (error) {
      this.logger.endUserInput({ ok: false, error });
      throw error;
    }
  }

  /**
   * End a player action now, or defer it until an active decision has resolved.
   * Actions that produce a choice must not advance the turn before that choice
   * has changed the authoritative state.
   */
  completeActionAfterDecision(completion) {
    if (this.pendingDecision) {
      this.appendPendingDecisionContinuation(completion);
      return { pending: true };
    }
    completion();
    return { pending: false };
  }

  /** Add FIFO work that must run after the current decision resolves. */
  appendPendingDecisionContinuation(continuation) {
    this._decisions.appendContinuation(continuation);
  }

  /**
   * Find a unit by its instance ID — O(1) via index, with linear fallback
   * for test-created unit stubs that bypass the LifecycleEngine.
   */
  _findUnit(unitId) {
    const indexed = this._unitIndex.get(unitId);
    if (indexed) return indexed;
    // Fallback linear scan (test harnesses that push raw objects)
    for (const username of this.usernames) {
      const field = this.playerStates[username]?.field;
      if (!field) continue;
      for (const unit of [...(field.frontline || []), ...(field.backline || [])]) {
        if (unit.id === unitId) return unit;
      }
    }
    return null;
  }

  /** Index a newly deployed unit for O(1) lookup. */
  _indexUnit(unit) {
    if (unit?.id) this._unitIndex.set(unit.id, unit);
  }

  /** Remove a unit from the index. */
  _unindexUnit(unitId) {
    this._unitIndex.delete(unitId);
  }

  /** The Logger's flat diff view; see `StateSerialization.js`. */
  _createSnapshot() {
    return createSnapshot(this);
  }

  /** The complete deterministic serialization replay uses; see `StateSerialization.js`. */
  toSerializedState() {
    return serializeState(this);
  }

  /**
   * Reset shinsu for both players at game start.
   */
  #resetShinsu(usernames) {
    usernames.forEach((username) => {
      const player = this.playerStates[username];
      if (player) {
        ShinsuService.reset(player, this.round);
      }
    });
  }
  modifyLighthouses(username, amount) {
    return LighthouseService.modify(this, username, amount);
  }

  /** Record a card play for "first card this round" requirement tracking. */
  recordCardPlayed(username) {
    this._playTracking.recordCardPlayed(username);
  }

  /** Number of cards the player has played this round. */
  getCardsPlayedThisRound(username) {
    return this._playTracking.getCardsPlayedThisRound(username);
  }

  /**
   * Record a skill play for game-long evolution counters ("when you have
   * played N skills this game"). Cumulative across the whole game.
   */
  recordSkillPlayed(username) {
    this._playTracking.recordSkillPlayed(username);
  }

  /** Number of skills the player has played this game. */
  getSkillsPlayedThisGame(username) {
    return this._playTracking.getSkillsPlayedThisGame(username);
  }

  /** Mark that `unitId` used an ability this round (for `modify_keyword` `first`). */
  markAbilityUsed(unitId) {
    this._playTracking.markAbilityUsed(unitId);
  }

  /** Whether `unitId` has already used an ability this round. */
  hasUsedAbilityThisRound(unitId) {
    return this._playTracking.hasUsedAbilityThisRound(unitId);
  }

  /**
   * Spend `unitId`'s Barrier for this round: it negates the first damage the
   * unit takes each round.
   * @returns {boolean} true when this call spent it, false when it was already spent.
   */
  consumeBarrier(unitId) {
    return this._playTracking.consumeBarrier(unitId);
  }

  /**
   * The keyword set `unitId` currently carries, through the shared
   * `KeywordResolver`. This is the same call `UseAbilityAction` makes, so the
   * keywords a seat reads off the board are the keywords the engine acts on.
   * `first: true` keyword grants count while the unit has taken no ability
   * this round and stop counting once it has. An unknown unit carries none.
   */
  effectiveKeywords(unitId) {
    return KeywordResolver.forUnit(this, unitId);
  }

  /**
   * Subscribe an equipment-scoped triggered effect (e.g. "the bearer's
   * damage-dealing abilities give Exhausted 1"). Removed on detach via
   * `unregisterEquipmentTriggers`.
   */
  registerEquipmentTriggeredEffect(equipmentId, eventName, matches, resolveFn) {
    const unsubscribe = this.eventBus.on(eventName, (payload, context) => {
      if (matches(payload)) resolveFn(payload, context);
    }, { phase: "execute", priority: -100 });
    this._equipmentTriggerSubscriptions.set(equipmentId, unsubscribe);
  }

  /** Remove a single equipment's triggered-effect subscription. */
  unregisterEquipmentTriggers(equipmentId) {
    const unsubscribe = this._equipmentTriggerSubscriptions.get(equipmentId);
    if (unsubscribe) {
      unsubscribe();
      this._equipmentTriggerSubscriptions.delete(equipmentId);
    }
  }

  /**
   * Queue `amount` extra plays of `cardName` for `username` ("the next time
   * you play X, play it N more times"). When `cardName` is omitted the
   * repeat is a wildcard — the next card the player plays is replayed.
   * Turn-scoped; cleared on turn end.
   */
  queueRepeatPlay(username, cardName, amount) {
    this._playTracking.queueRepeatPlay(username, cardName, amount);
  }

  /**
   * Consume and clear the pending repeat count for `cardName` for `username`.
   * A wildcard repeat ("the next card you play") also applies, so the total
   * is the named count plus any wildcard count.
   * @returns {number} the number of extra plays queued (0 if none).
   */
  consumeRepeatPlays(username, cardName) {
    return this._playTracking.consumeRepeatPlays(username, cardName);
  }

  /**
   * Whether a player's starting deck contained a card with the given name.
   * Backs the `started_with_card` predicate. The starting deck is captured at
   * construction (before the initial draw) and never changes.
   */
  startedWithCard(username, cardName) {
    const startingDeck = this.playerStates[username]?.startingDeck || [];
    const expected = String(cardName).toLowerCase();
    return startingDeck.some((name) => String(name).toLowerCase() === expected);
  }

  /**
   * Modify player's Fire Charges. Used by HwayeomsaEngine.
   * All fire charge mutations must go through this method.
   */
  _modifyFireCharges(username, delta) {
    const player = this.playerStates[username];
    if (!player) return;
    player.fireCharges = Math.max(0, (player.fireCharges || 0) + delta);
    return player.fireCharges;
  }

  /** The active pending decision, or null. Read-only; see `PendingDecisions.js`. */
  get pendingDecision() {
    return this._decisions.active;
  }

  /**
   * Create and publish a pending decision, transitioning the game into
   * RESOLVING. A decision created while another is pending is stacked LIFO.
   * @returns {string} the new decision's id
   */
  createPendingDecision(spec) {
    const cause = currentPlaybackCause(this);
    const resolve = spec.resolve && cause
      ? (choices) => withPlaybackCause(this, cause, () => spec.resolve(choices))
      : spec.resolve;
    return this._decisions.create({ ...spec, resolve });
  }

  /**
   * Resolve the active decision with a validated selection. Not re-entrant:
   * nested decisions use `createPendingDecision` instead.
   */
  resolveDecision(submission) {
    this._decisions.resolve(submission);
  }

  /**
   * Cancel pending decisions matching `predicate` without running their
   * resolve callbacks or continuations. Used when a decision's source leaves
   * play, e.g. a landmark destroyed while its `position_selection` is open.
   *
   * @param {(decision: object) => boolean} predicate
   * @returns {number} the number of decisions cancelled
   */
  cancelPendingDecisions(predicate) {
    return this._decisions.cancel(predicate);
  }
}
