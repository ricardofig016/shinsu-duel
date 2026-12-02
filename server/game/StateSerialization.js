import * as IdFactory from "./IdFactory.js";
import { getModifierCounter } from "./ModifierStack.js";

/**
 * The Logger's two state captures. `GameState._createSnapshot()` and
 * `GameState.toSerializedState()` delegate here; components that own state
 * (`ModifierStack`, `AbilityRegistry`, `PendingDecisions`, `PlayTracking`)
 * serialize their own part.
 */

/** The flat, cheap diff view captured before and after every root event. */
export function createSnapshot(gameState) {
  const snapshotUnit = (u) => ({
    id: u.id,
    name: u.card?.name,
    hp: u.currentHp,
    maxHp: u.card?.maxHp,
    position: u.placedPositionCode,
    chosenPositionCode: u.chosenPositionCode,
    equipmentAttachments: (u.equipmentAttachments || []).map((card) => card.name),
    conditions: [...gameState.modifierStack.getActiveKeys(u.id, "condition")],
    traits: [...gameState.modifierStack.getActiveKeys(u.id, "trait")],
    grantedAbilities: gameState._abilityRegistry.getGranted(u.id).map((e) => e.code),
  });

  const snap = { round: gameState.round, currentTurn: gameState.currentTurn, gameOver: gameState.gameOver };
  for (const username of gameState.usernames) {
    const p = gameState.playerStates[username];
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
      frontline: p.field?.frontline?.map(snapshotUnit) ?? [],
      backline: p.field?.backline?.map(snapshotUnit) ?? [],
    };
  }
  return snap;
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const serializeCard = (card) => ({
  cardId: card.cardId,
  id: card.id,
  costReduction: card.costReduction ?? 0,
  visible: card.visible ?? false,
});

// Hand cards carry the equipment a `retain_equipment` bearer kept from its
// last deployment, so replay assertions observe it while the card waits in hand.
const serializeHandCard = (card) => ({
  ...serializeCard(card),
  retainedEquipment: (card.retainedEquipment || [])
    .map((c) => ({ cardId: c.cardId, id: c.id }))
    .sort(byId),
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
    .sort(byId),
});

function serializePlayer(p) {
  const combatSlots = {};
  for (const code of Object.keys(p.combatSlots || {}).sort()) {
    combatSlots[code] = { ...p.combatSlots[code] };
  }
  return {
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

/**
 * Complete, deterministic serialization of the authoritative game state,
 * sufficient to replay a game. Zones serialize in game order; the key order of
 * the result is part of the replay contract.
 *
 * @returns {object} JSON-safe deterministic state.
 */
export function serializeState(gameState) {
  const players = {};
  for (const username of gameState.usernames) {
    const p = gameState.playerStates[username];
    if (p) players[username] = serializePlayer(p);
  }

  const { resolutionState, resolutionDepth, isExecutingResolution, pendingDecision, pendingDecisionStackDepth } =
    gameState._decisions.toSerializedState();

  return {
    roomCode: gameState.roomCode,
    usernames: [...gameState.usernames],
    round: gameState.round,
    currentTurn: gameState.currentTurn,
    roundEndOnTurnEnd: gameState.roundEndOnTurnEnd,
    gameOver: gameState.gameOver,
    resolutionState,
    resolutionDepth,
    isExecutingResolution,
    players,
    modifiers: gameState.modifierStack.toSerializedState(),
    grantedAbilities: gameState._abilityRegistry.toSerializedState(),
    pendingDecision,
    pendingDecisionStackDepth,
    counters: IdFactory.getCounters(),
    modifierCounter: getModifierCounter(),
    clock: gameState._clock.peek(),
    rng: typeof gameState._rng?.getState === "function" ? gameState._rng.getState() : null,
    ...gameState._playTracking.toSerializedState(),
  };
}
