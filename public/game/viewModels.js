/**
 * Pure view models for the game client.
 *
 * Builders turn the server payload into plain objects the DOM layer renders
 * directly: board units with their runtime state (conditions, equipment,
 * granted abilities, runtime and printed traits, chosen positions), hand
 * cards, shinsu circles, the round, the game-over result, and pending
 * decisions rendered into prompt models. No DOM access here.
 */

export const MAX_NORMAL_SHINSU = 10;
export const MAX_RECHARGED_SHINSU = 2;

const DECISION_TITLES = Object.freeze({
  target_selection: "Choose a target",
  card_selection: "Choose cards",
  remove_conditions: "Choose conditions",
});

const flattenCard = (card) => ({
  cardId: card.cardId ?? null,
  // The persistent card identifier, stamped into every compiled card view;
  // hidden/empty views carry none.
  slug: card.slug ?? null,
  type: card.type ?? null,
  kind: card.kind ?? null,
  name: card.name ?? "",
  // The card's series code, the same code the stamp carries on its series
  // entries.
  series: card.series ?? null,
  sobriquet: card.sobriquet ?? null,
  artworkPath: card.artworkPath ?? null,
  cost: card.cost ?? 0,
  effectiveCost: card.effectiveCost ?? card.cost ?? 0,
  maxHp: card.maxHp ?? null,
  entryHp: card.entryHp ?? null,
  // Native abilities are addressed by their hand index on the wire
  // (abilityCode "0", "1", ...). Display text carries the compiled display
  // segments; the linked-text renderer (public/utils/card-text-dom.js) turns
  // them into DOM, and search projects them to plain text.
  abilities: (card.abilities ?? []).map((ability, index) => ({
    code: String(index),
    text: [...(ability.text ?? [])],
  })),
  passiveAbilities: (card.passiveAbilities ?? []).map((passive) => ({
    text: [...(passive.text ?? [])],
  })),
  // Printed metadata: names and icons are plain, prose fields (`description`,
  // `effect` lines) arrive from the server as compiled display segments
  // (`{ segments }`, see docs/COMPILED_CARD_DSL.md), so their inline links
  // render through the linked-text renderer and search projects them to plain
  // text. No authored-text parsing happens client-side. `value` is the
  // number the card prints for a numeric trait, and `numeric` decides whether
  // that number is shown at all.
  printedTraits: Object.entries(card.traits ?? {}).map(([code, trait]) => ({
    code,
    name: trait.name,
    description: trait.description ?? null,
    iconPath: trait.iconPath ?? null,
    numeric: trait.numeric === true,
    value: trait.value ?? null,
  })),
  attributes: Object.entries(card.attributes ?? {}).map(([code, attribute]) => ({
    code,
    name: attribute.name,
    title: attribute.title ?? attribute.name,
    description: attribute.description ?? null,
    effect: [...(attribute.effect ?? [])],
    iconPath: attribute.iconPath ?? null,
  })),
  rank: card.rank ?? null,
  // Printed prose lines arrive as compiled display segments; the linked-text
  // renderer turns them into DOM and search projects them to plain text. No
  // authored-text parsing happens client-side.
  requirements: [...(card.requirements ?? [])],
  effects: [...(card.effects ?? [])],
  rules: [...(card.rules ?? [])],
  evolveTriggers: card.evolveTriggers ? [...card.evolveTriggers] : null,
  igniteTriggers: card.igniteTriggers ? [...card.igniteTriggers] : null,
  relatedCards: card.relatedCards ?? null,
  affiliations: Object.entries(card.affiliations ?? {}).map(([code, affiliation]) => ({
    code,
    name: affiliation.name,
  })),
  positions: Object.fromEntries(Object.entries(card.positions ?? {}).map(([code, position]) => [code, { ...position }])),
  // The lines this card may deploy to, resolved server-side by the deploy
  // rule: the distinct lines a standard unit's printed positions resolve to,
  // the card's own line for a shinheuh, and the backline for a landmark or the
  // Conduit. A view that carries none deploys nowhere.
  deployLines: [...(card.deployLines ?? [])],
});

/**
 * Flatten one server card view (a hand card) for rendering. Hidden cards
 * (empty views) flatten to a model whose null cardId marks them hidden.
 */
export function buildCardViewModel(card) {
  if (!card || typeof card !== "object" || Array.isArray(card)) {
    throw new TypeError("buildCardViewModel needs a card view object.");
  }
  return flattenCard(card);
}

/**
 * Flatten one board unit view: the card fields plus everything the unit
 * gained at runtime.
 */
export function buildUnitViewModel(unit) {
  if (!unit || typeof unit !== "object" || !unit.card || typeof unit.card !== "object") {
    throw new TypeError("buildUnitViewModel needs a unit view with a card.");
  }
  return {
    ...flattenCard(unit.card),
    id: unit.id,
    owner: unit.owner ?? null,
    currentHp: unit.currentHp ?? 0,
    line: unit.line ?? null,
    placedPositionCode: unit.placedPositionCode ?? null,
    chosenPositionCode: unit.chosenPositionCode ?? null,
    // The positions an own unit may switch to, as the engine resolved them
    // (full lines excluded); an opponent's unit carries none.
    switchDestinations: [...(unit.switchDestinations ?? [])],
    conditions: (unit.conditions ?? []).map((condition) => ({
      key: condition.key,
      magnitude: condition.magnitude,
      numeric: condition.numeric === true,
      name: condition.name ?? condition.key,
      description: condition.description ?? null,
      iconPath: condition.iconPath ?? null,
    })),
    equipmentAttachments: [...(unit.equipmentAttachments ?? [])],
    // Granted abilities are addressed by their registry code on the wire
    // ("granted:<source>:<type>"); display text carries the compiled display
    // segments.
    grantedAbilities: (unit.grantedAbilities ?? []).map((granted) => ({
      abilityCode: granted.abilityCode,
      sourceId: granted.sourceId,
      text: [...(granted.ability?.text ?? [])],
    })),
    // The traits the unit actually has right now: printed ones plus anything
    // it gained, and nothing it lost. Each carries its effective value, so a
    // deployed unit's strip states what is true on the board rather than what
    // the card was printed with.
    runtimeTraits: (unit.traits ?? []).map((trait) => ({
      code: trait.key,
      name: trait.name ?? trait.key,
      description: trait.description ?? null,
      iconPath: trait.iconPath ?? null,
      numeric: trait.numeric === true,
      value: trait.value ?? null,
    })),
  };
}

/**
 * The HP stat both card faces draw. A deployed unit shows its current HP; a
 * card off the field shows the HP it enters play with. Either one below the
 * card's maximum is lowered, so the Conduit (8 max HP, enters with 2) shows a
 * lowered 2 before and after it is summoned.
 */
export function buildHpViewModel(model) {
  if (!model || typeof model !== "object") throw new TypeError("buildHpViewModel needs a card or unit view model.");
  const maxHp = typeof model.maxHp === "number" ? model.maxHp : null;
  const entryHp = typeof model.entryHp === "number" ? model.entryHp : null;
  const deployed = typeof model.currentHp === "number";
  const value = deployed ? model.currentHp : entryHp ?? maxHp;
  const lowered = value !== null && maxHp !== null && value < maxHp;
  return {
    value,
    maxHp,
    lowered,
    copyKey: deployed ? "hpCurrent" : lowered ? "hpEntry" : "hpMax",
    title: !deployed && !lowered ? null : maxHp === null ? `${value} HP` : `${value}/${maxHp} HP`,
  };
}

/**
 * Mark a hand card hidden or readable, keeping its hand position. A readable
 * card carries its instance id (`Card#14#127`): copies of one card share a
 * `cardId`, so only the instance tells them apart.
 */
export function buildHandCardViewModel(card, index) {
  const model = buildCardViewModel(card);
  if (!Number.isInteger(index) || index < 0) {
    throw new TypeError("index must be a non-negative integer.");
  }
  const isHidden = model.cardId == null;
  if (isHidden) return { index, isHidden, instanceId: null, card: model };
  if (typeof card.id !== "string" || card.id === "") {
    throw new TypeError("a readable hand card needs its instance id.");
  }
  return { index, isHidden, instanceId: card.id, card: model };
}

/**
 * Project the shinsu counters into circle states for the fixed UI rows.
 * Normal circles fill available, then spent, then unavailable; recharged
 * circles fill available first.
 */
export function buildShinsuViewModel(shinsu) {
  if (!shinsu || typeof shinsu !== "object") {
    throw new TypeError("buildShinsuViewModel needs a shinsu object.");
  }
  const { normalAvailable = 0, normalSpent = 0, recharged = 0 } = shinsu;

  const normal = [];
  for (let i = 0; i < MAX_NORMAL_SHINSU; i++) {
    if (i < normalAvailable) normal.push("available");
    else if (i < normalAvailable + normalSpent) normal.push("spent");
    else normal.push("unavailable");
  }
  const rechargedStates = [];
  const availableRecharged = Math.min(recharged, MAX_RECHARGED_SHINSU);
  for (let i = 0; i < MAX_RECHARGED_SHINSU; i++) {
    rechargedStates.push(i < availableRecharged ? "available" : "spent");
  }
  return { normal, recharged: rechargedStates };
}

/** The round indicator state; `normalShinsuCap` is the round's normal pool cap (RULES.md §Resources). */
export function buildRoundViewModel(state) {
  if (!state || typeof state !== "object") {
    throw new TypeError("buildRoundViewModel needs the game state.");
  }
  return {
    round: state.round,
    normalShinsuCap: Math.min(state.round, MAX_NORMAL_SHINSU),
    currentTurn: state.currentTurn,
    isYourTurn: state.currentTurn === state.you?.username,
  };
}

/**
 * One combat slot icon state. Slots the player state marks unavailable have
 * been consumed this round; unknown slots count as available.
 */
export function buildCombatSlotViewModel(playerState, code) {
  if (!playerState || typeof playerState !== "object") {
    throw new TypeError("buildCombatSlotViewModel needs a player state.");
  }
  if (typeof code !== "string" || code === "") {
    throw new TypeError("buildCombatSlotViewModel needs a position code.");
  }
  return {
    code,
    used: playerState.combatSlots?.[code]?.available === false,
  };
}

/**
 * How a seat's Shinheuh slot reads, or null when the seat has none.
 *
 * The wire always carries the field, so its flags are the signal:
 * `CombatSlotService.grantShinheuhSlot` leaves `{ available: true, used:
 * false }`, `consumeShinheuhSlot` leaves `{ available: false, used: true }`,
 * and a slot that was never granted, was revoked because no Anima stood on the
 * board, or was reset at round end reads `{ available: false, used: false }`.
 * Only the two live states earn an element: a slot is a rare Anima resource,
 * and an empty frame beside the five position slots would be noise the seat
 * can do nothing with.
 *
 * Spent is `available === false`, the same rule `buildCombatSlotViewModel`
 * applies to a position slot and the same answer `isShinheuhSlotAvailable`
 * gives the engine, which refuses a Shinheuh ability once
 * `consumeShinheuhSlot` cleared the flag. The two flags cannot disagree while
 * the slot lives: consuming clears `available` and sets `used` together.
 */
export function buildShinheuhSlotViewModel(playerState) {
  const slot = playerState?.shinheuhSlot;
  if (!slot || (slot.available !== true && slot.used !== true)) return null;
  return { used: slot.available === false };
}

/**
 * The fire charge panel state. The core Hwayeomsa ability needs one of your
 * field units carrying the `hwayeomsa` attribute; charges accumulate on your
 * player state.
 */
export function buildFireChargeViewModel(state) {
  if (!state || typeof state !== "object") {
    throw new TypeError("buildFireChargeViewModel needs the game state.");
  }
  const you = state.you;
  const hasHwayeomsaUnit = ["frontline", "backline"].some((line) =>
    (you?.field?.[line] ?? []).some((unit) => Object.hasOwn(unit.card?.attributes ?? {}, "hwayeomsa"))
  );
  return {
    charges: you?.fireCharges ?? 0,
    canGenerate: hasHwayeomsaUnit && state.currentTurn === you?.username,
  };
}

/**
 * The end-of-game screen state, or null while the game runs. `playAgain` is
 * whether the room offers a fresh game against the same opponent; only the
 * server's result says so, so a bare engine result never offers one.
 */
export function buildGameOverViewModel(gameOver, username) {
  if (!gameOver) return null;
  return {
    headline: gameOver.winner === username ? "Victory" : "Defeat",
    detail: `${gameOver.winner} wins: ${gameOver.reason}`,
    winner: gameOver.winner,
    reason: gameOver.reason,
    playAgain: gameOver.playAgain === true,
  };
}

/**
 * Render a pending decision into a prompt model, or null when the player has
 * nothing to decide. `lockedIds` are engine-committed picks (e.g. mandatory
 * Taunt targets, forced selections) that sit inside the candidates list,
 * rendered pre-selected and disabled, and are never submitted — the player's
 * choices cover only the free slots.
 */
export function buildDecisionPromptViewModel(pendingDecision) {
  if (!pendingDecision) return null;
  return {
    decisionId: pendingDecision.decisionId,
    type: pendingDecision.type,
    title: DECISION_TITLES[pendingDecision.type] ?? "Choose",
    candidates: (pendingDecision.candidates ?? []).map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      hp: candidate.hp ?? null,
    })),
    minChoices: pendingDecision.minChoices ?? 1,
    maxChoices: pendingDecision.maxChoices ?? pendingDecision.minChoices ?? 1,
    lockedIds: [...(pendingDecision.lockedIds ?? [])],
  };
}

/**
 * Whether the current selection may be submitted. Engine-committed candidates
 * are rendered pre-selected and disabled and are never part of the
 * submission; the engine validates the free selections against the min/max
 * range and the candidate list.
 */
export function canSubmitDecision(prompt, selectedIds) {
  if (!prompt) return false;
  const selected = [...new Set(selectedIds ?? [])];
  const candidateIds = new Set(prompt.candidates.map((candidate) => candidate.id));
  if (selected.some((id) => !candidateIds.has(id))) return false;
  if (prompt.lockedIds.some((id) => selected.includes(id))) return false;
  return selected.length >= prompt.minChoices && selected.length <= prompt.maxChoices;
}
