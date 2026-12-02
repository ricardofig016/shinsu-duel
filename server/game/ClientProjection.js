import CombatSlotService from "./services/CombatSlotService.js";
import ModifierService from "./services/ModifierService.js";
import conditions from "../data/conditions.json" with { type: "json" };
import traitsSource from "../data/traits.json" with { type: "json" };
import attributesSource from "../data/attributes.json" with { type: "json" };
import affiliationsSource from "../data/affiliations.json" with { type: "json" };
import { getAttributes, getConditions, getTraits } from "./displayCatalogs.js";
import { switchDestinations } from "./placement.js";

/**
 * The per-seat client view of a game: everything `username` may see, with
 * derived readouts resolved by the same calls the engine acts on. Stateless;
 * `GameState.getClientState(username)` is its public entry point.
 */
export function projectClientState(gameState, username) {
  return {
    round: gameState.round,
    currentTurn: gameState.currentTurn,
    gameOver: gameState.gameOver ? { ...gameState.gameOver } : null,
    you: projectYouState(gameState, username),
    opponent: projectOpponentState(gameState, username),
  };
}

function projectYouState(gameState, username) {
  const playerState = gameState.playerStates[username];
  if (!playerState)
    throw new Error(`Player ${username} not found\nAvailable players: ${gameState.usernames.join(", ")}`);

  let passButtonText = username;
  if (username === gameState.currentTurn) {
    // A pass after the opponent already passed this round ends the round.
    passButtonText = gameState.roundEndOnTurnEnd ? "End Round" : "Pass Turn";
  }

  const pendingDecision = gameState.pendingDecision;
  return {
    combatSlotCodes: playerState.combatSlotCodes,
    combatSlots: playerState.combatSlots,
    deckSize: playerState.deck.length,
    discardSize: playerState.discard?.length ?? 0,
    lighthouses: playerState.lighthouses,
    shinheuhSlot: playerState.shinheuhSlot ? { ...playerState.shinheuhSlot } : null,
    fireCharges: playerState.fireCharges ?? 0,
    pendingDecision: pendingDecision && pendingDecision.owner === username
      ? {
          decisionId: pendingDecision.decisionId,
          type: pendingDecision.type,
          candidates: pendingDecision.candidates,
          minChoices: pendingDecision.minChoices,
          maxChoices: pendingDecision.maxChoices,
          lockedIds: pendingDecision.lockedIds,
        }
      : null,
    field: {
      frontline: playerState.field.frontline.map((unit) => projectOwnUnit(gameState, unit, username, playerState)),
      backline: playerState.field.backline.map((unit) => projectOwnUnit(gameState, unit, username, playerState)),
    },
    hand: playerState.hand.map((card) => projectCard(gameState, card, username)),
    shinsu: playerState.shinsu,
    username: playerState.username,
    passButton: {
      isEnabled: username === gameState.currentTurn,
      text: passButtonText,
    },
  };
}

function projectOpponentState(gameState, username) {
  const opponentState = gameState.playerStates[gameState.opponentOf(username)];
  // The opponent's hand stays face down, and a card a peek revealed is a
  // card view like any other: it carries no cost resolved for this viewer.
  const hand = opponentState.hand.map((card) => (card.visible ? card.toSanitizedObject() : {}));

  return {
    combatSlotCodes: opponentState.combatSlotCodes,
    combatSlots: opponentState.combatSlots,
    deckSize: opponentState.deck.length,
    lighthouses: opponentState.lighthouses,
    shinheuhSlot: opponentState.shinheuhSlot ? { ...opponentState.shinheuhSlot } : null,
    field: {
      frontline: opponentState.field.frontline.map((unit) => projectPublicUnit(gameState, unit)),
      backline: opponentState.field.backline.map((unit) => projectPublicUnit(gameState, unit)),
    },
    hand,
    shinsu: opponentState.shinsu,
    username: opponentState.username,
    passButton: {
      isEnabled: false,
      text: opponentState.username,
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
function projectOwnUnit(gameState, unit, username, playerState) {
  const canLeave =
    !gameState.modifierStack.has(unit.id, "condition", "rooted") &&
    CombatSlotService.isAvailable(playerState, unit.placedPositionCode);
  return {
    ...projectPublicUnit(gameState, unit, username),
    grantedAbilities: getGrantedAbilities(gameState, unit.id),
    switchDestinations: canLeave ? switchDestinations(unit, gameState.constructor.positions, playerState.field) : [],
  };
}

/**
 * Runtime-granted abilities (e.g. from equipment via `grant_ability`) as
 * client-addressable objects keyed by their AbilityRegistry code.
 */
function getGrantedAbilities(gameState, unitId) {
  return gameState._abilityRegistry.getGranted(unitId)
    .map((entry) => ({ abilityCode: entry.code, ability: entry.ability, sourceId: entry.sourceId }));
}

/**
 * Active conditions with their effective magnitude, e.g. "Poisoned 3". Prose
 * arrives as compiled display segments, so a tooltip keeps its inline links.
 * Only a numeric condition's magnitude is a value a player reads. Unknown keys
 * degrade to their raw key so catalog drift surfaces in the UI instead of
 * crashing the projection.
 */
function getConditionViews(gameState, unitId) {
  const conditionViews = getConditions();
  return [...gameState.modifierStack.getActiveKeys(unitId, "condition")].map((key) => {
    const entry = conditionViews[key] ?? conditions[key];
    return {
      key,
      magnitude: gameState.modifierStack.getEffective(unitId, "condition", key),
      numeric: entry?.numeric === true,
      name: entry?.name ?? key,
      description: entry?.description ?? null,
      iconPath: conditions[key] ? `/assets/icons/${conditions[key].iconPath}` : null,
    };
  });
}

/**
 * Active traits with their effective value, e.g. "Resilient 3". A trait gained
 * at runtime projects exactly like a printed one; unknown keys degrade like
 * conditions.
 */
function getTraitViews(gameState, unitId) {
  const traitViews = getTraits();
  return [...gameState.modifierStack.getActiveKeys(unitId, "trait")].map((key) => {
    const entry = traitViews[key] ?? traitsSource[key];
    return {
      key,
      value: gameState.modifierStack.getEffective(unitId, "trait", key),
      numeric: entry?.numeric === true,
      name: entry?.name ?? key,
      description: entry?.description ?? null,
      iconPath: traitsSource[key] ? `/assets/icons/${traitsSource[key].iconPath}` : null,
    };
  });
}

/**
 * A field unit's engine-derived public state. Both seat views use this one
 * projection, so a unit's derived readout cannot differ by viewer.
 *
 * `keywords` is the shared `KeywordResolver` answer. Affiliations and
 * attributes carry the codes the ModifierStack grants on top of the printed
 * ones, because those are the codes the engine's requirement checks see.
 *
 * @param {object} unit
 * @param {string} [seat] the viewer whose cost the nested card resolves for
 */
function projectPublicUnit(gameState, unit, seat = null) {
  return {
    ...unit.toSanitizedObject(),
    card: seat ? projectCard(gameState, unit.card, seat) : unit.card.toSanitizedObject(),
    equipmentAttachments: (unit.equipmentAttachments || []).map((card) => card.name),
    conditions: getConditionViews(gameState, unit.id),
    traits: getTraitViews(gameState, unit.id),
    keywords: [...gameState.effectiveKeywords(unit.id)],
    runtimeAffiliations: getRuntimeAffiliationViews(gameState, unit),
    runtimeAttributes: getRuntimeAttributeViews(gameState, unit),
  };
}

/**
 * A card with the cost the engine will charge `username`, through the single
 * cost authority `ModifierService.getEffectiveCost`. Both addresses of a card
 * (hand and a field unit's nested card) go through here, so a player reads
 * the same number wherever the card appears.
 */
function projectCard(gameState, card, username) {
  return {
    ...card.toSanitizedObject(),
    effectiveCost: ModifierService.getEffectiveCost(card, username, gameState),
  };
}

/**
 * Catalog-backed views for runtime-derived codes, in the projected catalog
 * entry shape `getTraitViews` uses; an unknown code degrades to its raw key.
 */
function getCodeViews(entries, iconDirectory) {
  return entries.map(([code, entry, source]) => ({
    ...(entry ?? {}),
    key: code,
    name: entry?.name ?? code,
    iconPath: source[code] ? `/assets/icons/${iconDirectory}/${code}.png` : null,
  }));
}

/** Granted affiliations in stack order, limited to codes the card does not print. */
function getRuntimeAffiliationViews(gameState, unit) {
  const printed = new Set(Object.keys(unit.card?.affiliations || {}));
  const codes = [...gameState.modifierStack.getActiveKeys(unit.id, "affiliation")]
    .filter((code) => !printed.has(code));
  return getCodeViews(
    codes.map((code) => [code, affiliationsSource[code], affiliationsSource]),
    "affiliations"
  );
}

/** Granted attributes, limited to codes the card does not print. */
function getRuntimeAttributeViews(gameState, unit) {
  const printed = new Set(unit.card?.attributes || []);
  const catalog = getAttributes();
  const codes = [...gameState.modifierStack.getActiveKeys(unit.id, "attribute")]
    .filter((code) => !printed.has(code));
  return getCodeViews(
    codes.map((code) => [code, catalog[code], attributesSource]),
    "attributes"
  );
}
