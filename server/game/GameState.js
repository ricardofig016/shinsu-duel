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
import ModifierService from "./services/ModifierService.js";
import * as IdFactory from "./IdFactory.js";
import EVT from "./EventCatalog.js";
import cards from "../data/cards.json" with { type: "json" };
import conditions from "../data/conditions.json" with { type: "json" };
import positions from "../data/positions.json" with { type: "json" };
import traitsSource from "../data/traits.json" with { type: "json" };
import attributesSource from "../data/attributes.json" with { type: "json" };
import affiliationsSource from "../data/affiliations.json" with { type: "json" };
import { getAttributes, getConditions, getTraits } from "./displayCatalogs.js";
import GameClock from "./GameClock.js";
import EventBus from "./EventBus.js";
import ModifierStack, { getModifierCounter } from "./ModifierStack.js";
import createActionRegistry from "./registries/actionRegistry.js";
import Logger from "./Logger.js";
import Card from "./Card.js";
import { isTestCard } from "../utils/test-card.js";
import { switchDestinations } from "./placement.js";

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
const MAX_RESOLUTION_DEPTH = 16;

/** Sentinel key for a repeat_play with no card name — "the next card you
 *  play" applies to any card. Card names are never `*`. */
const WILDCARD_REPEAT_KEY = "*";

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

    // Barrier tracking (reset on round start)
    this._barrierUsedThisRound = new Set();

    // Units that have used an ability this round (for `modify_keyword` `first`).
    this._abilitiesUsedThisRound = new Set();

    // Equipment-scoped triggered-effect subscriptions (equipmentId → unsubscribe).
    this._equipmentTriggerSubscriptions = new Map();

    // Unit lookup index (O(1) by id)
    this._unitIndex = new Map();

    // Track cards played per player per round for "first card" requirements
    this._cardsPlayedThisRound = new Map();

    // Track skills played per player for the whole game (evolution counters).
    // Game-long and cumulative: it is never cleared mid-game.
    this._skillsPlayedThisGame = new Map();

    // Pending repeat_play queues: username → Map<cardName, remaining plays>.
    // "The next time you play X, play it N more times" (turn-scoped).
    this._repeatPlays = new Map();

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

    // ── Pending decision lifecycle ──────────────────────────────────────
    this._resolutionState = ResolutionState.IDLE;
    this._resolutionDepth = 0;
    this._isExecutingResolution = false;
    this.pendingDecision = null;
    this._pendingDecisions = []; // LIFO stack for nested pending decisions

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
      this.gameOver = { winner: this.#getOpponentUsername(loser), reason: "deck exhausted" };
      this.eventBus.emit(EVT.GAME_OVER, this.gameOver);
    }, { phase: "execute" });

    // Game-over: lighthouses depleted
    this.eventBus.on(EVT.GAME_LIGHTHOUSES_DEPLETED, ({ owner, loser }) => {
      const defeatedPlayer = owner || loser;
      if (!defeatedPlayer || this.gameOver) return;
      this.gameOver = { winner: this.#getOpponentUsername(defeatedPlayer), reason: "lighthouses depleted" };
      this.eventBus.emit(EVT.GAME_OVER, this.gameOver);
    }, { phase: "execute" });

    // Round start: reset barriers, card-play tracking, combat slots
    this.eventBus.on(EVT.ROUND_START, () => {
      this._barrierUsedThisRound.clear();
      this._cardsPlayedThisRound.clear();
      this._abilitiesUsedThisRound.clear();
      for (const username of this.usernames) {
        CombatSlotService.resetAll(this.playerStates[username]);
      }
    }, { phase: "execute" });

    // Round end: remove conditions, reset Shinheuh slot
    this.eventBus.on(EVT.ROUND_END, () => {
      for (const username of this.usernames) {
        const field = this.playerStates[username]?.field;
        if (!field) continue;
        const allUnits = [...(field.frontline || []), ...(field.backline || [])];
        for (const unit of allUnits) {
          this.modifierStack.removeWhere(
            (m) => m.targetId === unit.id && m.type === "condition"
          );
        }
        CombatSlotService.resetShinheuhSlot(this.playerStates[username]);
      }
      // A continuous grant_global_condition (e.g. Name Hunt Station's Rooted)
      // is a condition, so the wipe above just removed it too — reapply it
      // for every unit that still matches an active grant.
      this._globalRuleRegistry?.reconcile(this);
    }, { phase: "execute" });

    // Turn end: clear pending repeat_play queues (they are turn-scoped).
    this.eventBus.on(EVT.TURN_END, () => {
      this._repeatPlays.clear();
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

  #filterYouState(username) {
    const playerState = this.playerStates[username];
    if (!playerState)
      throw new Error(`Player ${username} not found\nAvailable players: ${this.usernames.join(", ")}`);

    let passButtonText = username;
    if (username === this.currentTurn) {
      // if the previous opponent passed in the current round, passing will end the round
      // we inform the player of this
      passButtonText = this.roundEndOnTurnEnd ? "End Round" : "Pass Turn";
    }

    return {
      combatSlotCodes: playerState.combatSlotCodes,
      combatSlots: playerState.combatSlots,
      deckSize: playerState.deck.length,
      discardSize: playerState.discard?.length ?? 0,
      lighthouses: playerState.lighthouses,
      shinheuhSlot: playerState.shinheuhSlot ? { ...playerState.shinheuhSlot } : null,
      fireCharges: playerState.fireCharges ?? 0,
      pendingDecision: this.pendingDecision && this.pendingDecision.owner === username
        ? {
            decisionId: this.pendingDecision.decisionId,
            type: this.pendingDecision.type,
            candidates: this.pendingDecision.candidates,
            minChoices: this.pendingDecision.minChoices,
            maxChoices: this.pendingDecision.maxChoices,
            lockedIds: this.pendingDecision.lockedIds,
          }
        : null,
      field: {
        frontline: playerState.field.frontline.map((unit) => this.#projectOwnUnit(unit, username, playerState)),
        backline: playerState.field.backline.map((unit) => this.#projectOwnUnit(unit, username, playerState)),
      },
      hand: playerState.hand.map((card) => this.#projectCard(card, username)),
      shinsu: playerState.shinsu,
      username: playerState.username,
      passButton: {
        isEnabled: username === this.currentTurn,
        text: passButtonText,
      },
    };
  }

  /**
   * A seat's own field unit: the public projection plus what only its owner
   * acts on — its granted abilities and the positions a `switch-position-action`
   * accepts right now. A Rooted unit or a spent departure slot (RULES.md
   * §Combat Slots 6) admits none; otherwise every other printed position whose
   * line has room (§Battlefield 7).
   */
  #projectOwnUnit(unit, username, playerState) {
    const canLeave =
      !this.modifierStack.has(unit.id, "condition", "rooted") &&
      CombatSlotService.isAvailable(playerState, unit.placedPositionCode);
    return {
      ...this.#projectPublicUnit(unit, username),
      grantedAbilities: this.#getGrantedAbilities(unit.id),
      switchDestinations: canLeave ? switchDestinations(unit, this.constructor.positions, playerState.field) : [],
    };
  }
  /**
   * Project a unit's runtime-granted abilities (e.g. from equipment via
   * `grant_ability`) into client-addressable objects. Each entry uses the
   * ability's canonical code from the AbilityRegistry.
   */
  #getGrantedAbilities(unitId) {
    return this._abilityRegistry.getGranted(unitId)
      .map((entry) => ({ abilityCode: entry.code, ability: entry.ability, sourceId: entry.sourceId }));
  }

  /**
   * Project the conditions active on a unit with their effective magnitude
   * from the ModifierStack, so clients can render stacks (e.g. "Poisoned 3").
   * Each view carries the condition catalog's name, prose, numeric flag, and
   * icon path; the prose arrives as compiled display segments, so a condition
   * tooltip keeps its inline links. The numeric flag gates the number: only a
   * numeric condition's magnitude is a value a player reads, so a non-numeric
   * condition never shows one. Unknown keys degrade to their raw key so a
   * catalog drift surfaces in the UI instead of crashing the projection.
   */
  #getConditionViews(unitId) {
    const conditionViews = getConditions();
    return [...this.modifierStack.getActiveKeys(unitId, "condition")].map((key) => {
      const entry = conditionViews[key] ?? conditions[key];
      return {
        key,
        magnitude: this.modifierStack.getEffective(unitId, "condition", key),
        numeric: entry?.numeric === true,
        name: entry?.name ?? key,
        description: entry?.description ?? null,
        iconPath: conditions[key] ? `/assets/icons/${conditions[key].iconPath}` : null,
      };
    });
  }

  /**
   * Project the traits active on a unit with their effective value from the
   * ModifierStack, so a client can render the number a numeric trait carries
   * (e.g. "Resilient 3") next to its icon. Each view carries the trait
   * catalog's name, prose, numeric flag, and icon path; the prose arrives as
   * compiled display segments, so a trait tooltip keeps its inline links, and
   * a trait the unit gained at runtime projects exactly like a printed one.
   * Unknown keys degrade to their raw key, like conditions.
   */
  #getTraitViews(unitId) {
    const traitViews = getTraits();
    return [...this.modifierStack.getActiveKeys(unitId, "trait")].map((key) => {
      const entry = traitViews[key] ?? traitsSource[key];
      return {
        key,
        value: this.modifierStack.getEffective(unitId, "trait", key),
        numeric: entry?.numeric === true,
        name: entry?.name ?? key,
        description: entry?.description ?? null,
        iconPath: traitsSource[key] ? `/assets/icons/${traitsSource[key].iconPath}` : null,
      };
    });
  }

  /**
   * Project a field unit's engine-derived public state. Both seat views use
   * this one projection, so a unit's derived readout cannot differ by viewer;
   * the seat's own view adds only `grantedAbilities`, and the nested card view
   * (the field address of a card) is projected for that seat.
   *
   * `keywords` is the shared `KeywordResolver` answer, so the keywords a seat
   * reads are the keywords the engine acts on. Affiliations and attributes
   * carry the codes the ModifierStack grants the unit on top of the ones its
   * card prints, because those are the codes the engine's requirement checks
   * see (a printed code is already on the card view and is not repeated).
   *
   * @param {object} unit
   * @param {string} [seat] the viewer whose cost the nested card resolves for
   */
  #projectPublicUnit(unit, seat = null) {
    return {
      ...unit.toSanitizedObject(),
      card: seat ? this.#projectCard(unit.card, seat) : unit.card.toSanitizedObject(),
      equipmentAttachments: (unit.equipmentAttachments || []).map((card) => card.name),
      conditions: this.#getConditionViews(unit.id),
      traits: this.#getTraitViews(unit.id),
      keywords: [...this.effectiveKeywords(unit.id)],
      runtimeAffiliations: this.#getRuntimeAffiliationViews(unit),
      runtimeAttributes: this.#getRuntimeAttributeViews(unit),
    };
  }

  /**
   * Project a card for the seat that plays it, with the cost the engine will
   * charge that seat, through `ModifierService.getEffectiveCost` — the single
   * cost authority for play, deploy, and equip. Both addresses of a card (the
   * hand card and a field unit's nested card) go through this helper, so a
   * player reads the same number wherever the card appears.
   */
  #projectCard(card, username) {
    return {
      ...card.toSanitizedObject(),
      effectiveCost: ModifierService.getEffectiveCost(card, username, this),
    };
  }

  /**
   * Catalog-backed views for codes the engine derived at runtime. The entry
   * uses the projected catalog's shape, exactly as `#getTraitViews` does, so a
   * consumer renders a granted code like a printed one; an unknown code
   * degrades to its raw key instead of crashing the projection.
   */
  #getCodeViews(entries, iconDirectory) {
    return entries.map(([code, entry, source]) => ({
      ...(entry ?? {}),
      key: code,
      name: entry?.name ?? code,
      iconPath: source[code] ? `/assets/icons/${iconDirectory}/${code}.png` : null,
    }));
  }

  /**
   * Affiliations the ModifierStack granted a unit, in the order the stack
   * reports them, limited to codes its card does not already print.
   */
  #getRuntimeAffiliationViews(unit) {
    const printed = new Set(Object.keys(unit.card?.affiliations || {}));
    const codes = [...this.modifierStack.getActiveKeys(unit.id, "affiliation")]
      .filter((code) => !printed.has(code));
    return this.#getCodeViews(
      codes.map((code) => [code, affiliationsSource[code], affiliationsSource]),
      "affiliations"
    );
  }

  /**
   * Attributes the ModifierStack granted a unit, limited to codes its card
   * does not already print. Attribute prose carries compiled display segments
   * on the projected catalog entry, so a tooltip keeps its inline links.
   */
  #getRuntimeAttributeViews(unit) {
    const printed = new Set(unit.card?.attributes || []);
    const catalog = getAttributes();
    const codes = [...this.modifierStack.getActiveKeys(unit.id, "attribute")]
      .filter((code) => !printed.has(code));
    return this.#getCodeViews(
      codes.map((code) => [code, catalog[code], attributesSource]),
      "attributes"
    );
  }

  #getOpponentUsername(username) {
    const opponent = this.usernames.find((u) => u !== username);
    if (!opponent) throw new Error(`Opponent for ${username} not found.`);
    return opponent;
  }

  #filterOpponentState(username) {
    const opponentState = this.playerStates[this.#getOpponentUsername(username)];
    // The opponent's hand stays face down, and a card a peek revealed is a
    // card view like any other: it carries no cost resolved for this viewer.
    const hand = opponentState.hand.map((card) => {
      if (card.visible) return card.toSanitizedObject();
      else return {};
    });

    return {
      combatSlotCodes: opponentState.combatSlotCodes,
      combatSlots: opponentState.combatSlots,
      deckSize: opponentState.deck.length,
      lighthouses: opponentState.lighthouses,
      shinheuhSlot: opponentState.shinheuhSlot ? { ...opponentState.shinheuhSlot } : null,
      field: {
        frontline: opponentState.field.frontline.map((unit) => this.#projectPublicUnit(unit)),
        backline: opponentState.field.backline.map((unit) => this.#projectPublicUnit(unit)),
      },
      hand: hand,
      shinsu: opponentState.shinsu,
      username: opponentState.username,
      passButton: {
        isEnabled: false, // opponent's pass button is always disabled
        text: opponentState.username, // always displays the opponent's username
      },
    };
  }

  getClientState(username) {
    return {
      round: this.round,
      currentTurn: this.currentTurn,
      gameOver: this.gameOver ? { ...this.gameOver } : null,
      you: this.#filterYouState(username),
      opponent: this.#filterOpponentState(username),
    };
  }

  endTurn(isPassAction = false) {
    this.eventBus.emit(EVT.TURN_END, {
      username: this.currentTurn,
      round: this.round,
    });

    if (isPassAction) {
      if (this.roundEndOnTurnEnd) this.#endRound();
      else this.roundEndOnTurnEnd = true; // set the flag to true for the next turn
    } else this.roundEndOnTurnEnd = false; // reset the flag if the action was not a pass

    // flip turn to the next player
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
    if (this._resolutionState !== ResolutionState.IDLE) {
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
    this.round++;
    ShinsuService.reset(this.playerStates[this.usernames[0]], this.round);
    ShinsuService.reset(this.playerStates[this.usernames[1]], this.round);
    this.roundEndOnTurnEnd = false; // reset the flag for the next round
    for (const username of this.usernames) {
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
    return this._resolutionState === ResolutionState.RESOLVING;
  }

  processAction(action) {
    if (this.gameOver) throw new Error("The game is over.");
    if (this._resolutionState !== ResolutionState.IDLE) {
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
      handler.execute(data, this);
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
    if (!this.pendingDecision) {
      continuation();
      return;
    }
    this.pendingDecision.continuations.push(continuation);
  }

  /**
   * Run a decision's continuation queue in FIFO order. A continuation that
   * creates a new pending decision (e.g. a deferred sequence step that itself
   * needs a target choice) suspends the queue: the remaining continuations are
   * moved onto the new decision and run only once it resolves, so an action's
   * completion never runs ahead of a nested choice.
   */
  _runContinuations(decision) {
    while (decision.continuations.length > 0) {
      const next = decision.continuations.shift();
      next();
      if (this.pendingDecision && this.pendingDecision !== decision) {
        this.pendingDecision.continuations.push(...decision.continuations);
        decision.continuations.length = 0;
        return;
      }
    }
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

  /**
   * Create a lightweight state snapshot for the Logger.
   */
  _createSnapshot() {
    const snap = { round: this.round, currentTurn: this.currentTurn, gameOver: this.gameOver };
    for (const username of this.usernames) {
      const p = this.playerStates[username];
      if (!p) continue;
      snap[username] = {
        lighthouses: p.lighthouses?.amount,
        shinsu: { ...p.shinsu },
        handSize: p.hand?.length ?? 0,
        deckSize: p.deck?.length ?? 0,
        discardSize: p.discard?.length ?? 0,
        combatSlots: { ...p.combatSlots },
        shinheuhSlot: p.shinheuhSlot ? { ...p.shinheuhSlot } : null,
        fireCharges: p.fireCharges ?? 0,
        frontline: p.field?.frontline?.map((u) => ({
          id: u.id,
          name: u.card?.name,
          hp: u.currentHp,
          maxHp: u.card?.maxHp,
          position: u.placedPositionCode,
          chosenPositionCode: u.chosenPositionCode,
          equipmentAttachments: (u.equipmentAttachments || []).map((card) => card.name),
          conditions: [...this.modifierStack.getActiveKeys(u.id, "condition")],
          traits: [...this.modifierStack.getActiveKeys(u.id, "trait")],
          grantedAbilities: this._abilityRegistry.getGranted(u.id).map((e) => e.code),
        })) ?? [],
        backline: p.field?.backline?.map((u) => ({
          id: u.id,
          name: u.card?.name,
          hp: u.currentHp,
          maxHp: u.card?.maxHp,
          position: u.placedPositionCode,
          chosenPositionCode: u.chosenPositionCode,
          equipmentAttachments: (u.equipmentAttachments || []).map((card) => card.name),
          conditions: [...this.modifierStack.getActiveKeys(u.id, "condition")],
          traits: [...this.modifierStack.getActiveKeys(u.id, "trait")],
          grantedAbilities: this._abilityRegistry.getGranted(u.id).map((e) => e.code),
        })) ?? [],
      };
    }
    return snap;
  }

  /**
   * Complete, deterministic serialization of the authoritative game state.
   *
   * Unlike `_createSnapshot()` (a flat, cheap diff view), this captures every
   * piece of state required to replay a game: ordered zone contents, full
   * modifier and granted-ability dumps, pending-decision metadata, ID/RNG/clock
   * counters, and round-tracking sets. All Map/Set iterations are sorted so
   * identical states serialize to identical JSON.
   *
   * @returns {object} JSON-safe deterministic state.
   */
  toSerializedState() {
    const serializeCard = (card) => ({
      cardId: card.cardId,
      id: card.id,
      costReduction: card.costReduction ?? 0,
      visible: card.visible ?? false,
    });

    // Hand cards carry the equipment a `retain_equipment` bearer kept from its
    // last deployment, so replay assertions observe the attachments while the
    // card waits in hand.
    const serializeHandCard = (card) => ({
      ...serializeCard(card),
      retainedEquipment: (card.retainedEquipment || [])
        .map((c) => ({ cardId: c.cardId, id: c.id }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    });

    const serializeUnit = (unit) => ({
      id: unit.id,
      cardId: unit.card?.cardId,
      currentHp: unit.currentHp,
      placedPositionCode: unit.placedPositionCode,
      chosenPositionCode: unit.chosenPositionCode,
      owner: unit.owner,
      equipmentAttachments: (unit.equipmentAttachments || [])
        .map((c) => ({ cardId: c.cardId, id: c.id }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    });

    const players = {};
    for (const username of this.usernames) {
      const p = this.playerStates[username];
      if (!p) continue;
      const combatSlots = {};
      for (const code of Object.keys(p.combatSlots || {}).sort()) {
        combatSlots[code] = { ...p.combatSlots[code] };
      }
      players[username] = {
        deck: (p.deck || []).map(serializeCard),
        hand: (p.hand || []).map(serializeHandCard),
        discard: (p.discard || []).map(serializeCard),
        startingDeck: p.startingDeck || [],
        lighthouses: p.lighthouses ? { amount: p.lighthouses.amount, max: p.lighthouses.max } : null,
        shinsu: p.shinsu ? { normalSpent: p.shinsu.normalSpent, normalAvailable: p.shinsu.normalAvailable, recharged: p.shinsu.recharged } : null,
        combatSlots,
        shinheuhSlot: p.shinheuhSlot ? { available: p.shinheuhSlot.available, used: p.shinheuhSlot.used } : null,
        fireCharges: p.fireCharges ?? 0,
        frontline: (p.field?.frontline || []).map(serializeUnit),
        backline: (p.field?.backline || []).map(serializeUnit),
      };
    }

    const pending = this.pendingDecision
      ? {
          decisionId: this.pendingDecision.decisionId,
          owner: this.pendingDecision.owner,
          type: this.pendingDecision.type,
          candidates: this.pendingDecision.candidates.map(({ id, name, hp }) => ({ id, name, hp })),
          minChoices: this.pendingDecision.minChoices,
          maxChoices: this.pendingDecision.maxChoices,
          lockedIds: this.pendingDecision.lockedIds,
        }
      : null;

    // Map-backed state serializes in the engine's insertion order, which is
    // itself deterministic (queues are cleared and re-appended in play order).
    // Canonicalizing the order here would desynchronize the serialization from
    // the diff-based replay reconstruction, which rebuilds keys in event order.
    const cardsPlayed = {};
    for (const [username, count] of this._cardsPlayedThisRound.entries()) {
      cardsPlayed[username] = count;
    }

    const skillsPlayed = {};
    for (const [username, count] of this._skillsPlayedThisGame.entries()) {
      skillsPlayed[username] = count;
    }

    const repeatPlays = {};
    for (const username of this._repeatPlays.keys()) {
      const entries = {};
      for (const [cardName, count] of this._repeatPlays.get(username).entries()) {
        entries[cardName] = count;
      }
      repeatPlays[username] = entries;
    }

    return {
      roomCode: this.roomCode,
      usernames: [...this.usernames],
      round: this.round,
      currentTurn: this.currentTurn,
      roundEndOnTurnEnd: this.roundEndOnTurnEnd,
      gameOver: this.gameOver,
      resolutionState: this._resolutionState,
      resolutionDepth: this._resolutionDepth,
      isExecutingResolution: this._isExecutingResolution,
      players,
      modifiers: this.modifierStack.toSerializedState(),
      grantedAbilities: this._abilityRegistry.toSerializedState(),
      pendingDecision: pending,
      pendingDecisionStackDepth: this._pendingDecisions.length,
      counters: IdFactory.getCounters(),
      modifierCounter: getModifierCounter(),
      clock: this._clock.peek(),
      rng: typeof this._rng?.getState === "function" ? this._rng.getState() : null,
      barrierUsedThisRound: [...this._barrierUsedThisRound].sort(),
      abilitiesUsedThisRound: [...this._abilitiesUsedThisRound].sort(),
      cardsPlayedThisRound: cardsPlayed,
      skillsPlayedThisGame: skillsPlayed,
      repeatPlays,
    };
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

  /**
   * Record a card play for "first card this round" requirement tracking.
   */
  recordCardPlayed(username) {
    const count = this._cardsPlayedThisRound.get(username) || 0;
    this._cardsPlayedThisRound.set(username, count + 1);
  }

  /**
   * Record a skill play for game-long evolution counters.
   */
  recordSkillPlayed(username) {
    const count = this._skillsPlayedThisGame.get(username) || 0;
    this._skillsPlayedThisGame.set(username, count + 1);
  }

  /**
   * Number of skills the player has played this game.
   */
  getSkillsPlayedThisGame(username) {
    return this._skillsPlayedThisGame.get(username) || 0;
  }

  /**
   * Record a skill play for game-long evolution counters ("when you have
   * played N skills this game"). Cumulative across the whole game.
   */
  recordSkillPlayed(username) {
    const count = this._skillsPlayedThisGame.get(username) || 0;
    this._skillsPlayedThisGame.set(username, count + 1);
  }

  /**
   * Number of skills the player has played this game.
   */
  getSkillsPlayedThisGame(username) {
    return this._skillsPlayedThisGame.get(username) || 0;
  }

  /**
   * Mark that `unitId` used an ability this round (for `modify_keyword` `first`).
   */
  markAbilityUsed(unitId) {
    this._abilitiesUsedThisRound.add(unitId);
  }

  /** Whether `unitId` has already used an ability this round. */
  hasUsedAbilityThisRound(unitId) {
    return this._abilitiesUsedThisRound.has(unitId);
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
    if (!this._repeatPlays.has(username)) this._repeatPlays.set(username, new Map());
    const byName = this._repeatPlays.get(username);
    const key = cardName ? String(cardName).toLowerCase() : WILDCARD_REPEAT_KEY;
    byName.set(key, (byName.get(key) || 0) + amount);
  }

  /**
   * Consume and clear the pending repeat count for `cardName` for `username`.
   * A wildcard repeat ("the next card you play") also applies, so the total
   * is the named count plus any wildcard count.
   * @returns {number} the number of extra plays queued (0 if none).
   */
  consumeRepeatPlays(username, cardName) {
    const byName = this._repeatPlays.get(username);
    if (!byName) return 0;
    const key = String(cardName).toLowerCase();
    const named = byName.get(key) || 0;
    const wildcard = byName.get(WILDCARD_REPEAT_KEY) || 0;
    byName.delete(key);
    byName.delete(WILDCARD_REPEAT_KEY);
    return named + wildcard;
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

  /**
   * Create and publish a pending decision, transitioning the game into
   * RESOLVING state. Nested decisions (a decision created while another
   * is already pending) are stacked LIFO — the newest is always resolved
   * first.
   *
   * Re-entrancy is capped at MAX_RESOLUTION_DEPTH to prevent infinite
   * decision loops.
   */
  createPendingDecision({ owner, type, candidates, minChoices = 1, maxChoices = minChoices, resolve, lockedIds = [], unitId = null }) {
    if (this._resolutionDepth >= MAX_RESOLUTION_DEPTH) {
      throw new Error(
        `Maximum nested pending decision depth (${MAX_RESOLUTION_DEPTH}) exceeded. ` +
        "Check for infinite decision loops in resolution callbacks."
      );
    }
    if (!this.usernames.includes(owner)) throw new Error("Decision owner must be a game player.");
    if (!Array.isArray(candidates) || candidates.length < minChoices) {
      throw new Error("Not enough valid candidates for the requested decision.");
    }

    const decision = {
      decisionId: IdFactory.decisionId(),
      owner,
      type,
      candidates: candidates.map((candidate) => {
        const { id, name, hp, ...extra } = candidate;
        // Track whether each candidate is a real game unit so we can
        // reject choices for units destroyed while the decision was pending.
        // Non-unit candidates (e.g. card selections) carry `_isUnit: false`.
        const isUnit = Boolean(this._findUnit(id));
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

    // If a decision is already pending, push current to stack (LIFO).
    // When called from within a resolve callback (_isExecutingResolution),
    // the current decision is being resolved and will be cleaned up by the
    // resolveDecision finally block — don't double-stack it.
    if (this.pendingDecision && !this._isExecutingResolution) {
      this._pendingDecisions.push(this.pendingDecision);
    }
    this.pendingDecision = decision;
    this._resolutionState = ResolutionState.RESOLVING;
    this._resolutionDepth++;

    this.eventBus.emit(EVT.DECISION_PENDING, {
      decisionId: decision.decisionId,
      owner,
      type,
      candidates: decision.candidates,
      minChoices,
      maxChoices,
      lockedIds: decision.lockedIds,
    });
    return decision.decisionId;
  }

  /**
   * Resolve the currently pending player decision.
   *
   * This method is NOT re-entrant: calling resolveDecision from within
   * a decision's resolve callback or continuation is rejected. Nested
   * decisions must use createPendingDecision instead.
   */
  resolveDecision({ decisionId, choices, username } = {}) {
    if (this._isExecutingResolution) {
      throw new Error(
        "Cannot resolve a decision from within a resolution callback. " +
        "Use createPendingDecision for nested decisions."
      );
    }
    const pending = this.pendingDecision;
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

    // Reject choices referencing units that were destroyed while the
    // decision was pending. Only enforced for candidates that were real
    // game units at decision-creation time.
    const stale = choices.filter((id) => {
      const candidate = pending.candidates.find((c) => c.id === id);
      return candidate?._isUnit && !this._findUnit(id);
    });
    if (stale.length > 0) {
      throw new Error(`Cannot select destroyed unit(s): ${stale.join(", ")}.`);
    }

    // Resolve the selected state first, then clear this decision before running
    // continuations so a later effect may legitimately create its own choice.
    this.logger.beginUserInput({ kind: "decision", payload: { decisionId, choices, username } });
    try {
      this._isExecutingResolution = true;
      try {
        pending.resolve?.(choices);
      } finally {
        this._isExecutingResolution = false;
        // Only pop from the stack if the current decision is still the one
        // being resolved (the resolve callback may have created a nested
        // decision, which is now the active one).
        if (this.pendingDecision === pending) {
          this.pendingDecision = this._pendingDecisions.pop() || null;
        }
        this._resolutionDepth = Math.max(0, this._resolutionDepth - 1);
        if (!this.pendingDecision) {
          this._resolutionState = ResolutionState.IDLE;
        }
      }

      // Run continuations while NOT in the execution guard so continuations
      // that produce new pending decisions (via createPendingDecision) work.
      this._runContinuations(pending);

      this.eventBus.emit(EVT.DECISION_RESOLVED, { decisionId, owner: pending.owner, type: pending.type, choices });

      // If a stacked decision is now active, re-notify the client.
      if (this.pendingDecision) {
        this.eventBus.emit(EVT.DECISION_PENDING, {
          decisionId: this.pendingDecision.decisionId,
          owner: this.pendingDecision.owner,
          type: this.pendingDecision.type,
          candidates: this.pendingDecision.candidates,
          minChoices: this.pendingDecision.minChoices,
          maxChoices: this.pendingDecision.maxChoices,
          lockedIds: this.pendingDecision.lockedIds,
        });
      }

      this.logger.endUserInput({ ok: true });
    } catch (error) {
      this.logger.endUserInput({ ok: false, error });
      throw error;
    }
  }

  /**
   * Cancel pending decisions matching `predicate` without running their
   * resolve callbacks or continuations. Used when the source of a decision
   * leaves play — e.g. a landmark destroyed while its `position_selection`
   * choice is still pending must not keep the game blocked on a choice whose
   * source is gone, and resolving it later must not resurrect the landmark's
   * rules.
   *
   * The active decision is popped first, then matching stacked decisions are
   * dropped; the next stacked decision (if any) becomes active again.
   *
   * @param {(decision: object) => boolean} predicate
   * @returns {number} the number of decisions cancelled
   */
  cancelPendingDecisions(predicate) {
    if (typeof predicate !== "function") return 0;
    let removed = 0;
    // Pop every matching decision from the top of the stack — the active
    // decision first, then any stacked one that matches.
    while (this.pendingDecision && predicate(this.pendingDecision)) {
      this.pendingDecision = this._pendingDecisions.pop() || null;
      removed++;
    }
    const kept = this._pendingDecisions.filter((d) => !predicate(d));
    removed += this._pendingDecisions.length - kept.length;
    this._pendingDecisions = kept;
    if (removed > 0) {
      this._resolutionDepth = Math.max(0, this._resolutionDepth - removed);
      if (!this.pendingDecision) this._resolutionState = ResolutionState.IDLE;
    }
    return removed;
  }
}
