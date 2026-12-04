const groups = {
  game: ['ended'], round: ['ending', 'ended', 'started'], turn: ['ended', 'started'], player: ['passed'],
  card: ['drawn', 'created', 'discarded', 'reclaimed', 'revealed'], deck: ['emptied'],
  unit: ['deployed', 'summoned', 'activated', 'moved', 'stolen', 'evolving', 'transformed', 'silenced', 'died', 'removed', 'returned', 'summonFailed', 'stealFailed', 'damaged', 'healed', 'saved'],
  damage: ['prevented'], lighthouse: ['changed', 'depleted'], condition: ['applied', 'blocked', 'removed', 'ticked'],
  trait: ['gained', 'lost'], keyword: ['gained', 'lost'], modifier: ['gained', 'lost'], ability: ['started', 'used', 'granted'],
  skill: ['started', 'targetResolved'], passive: ['triggered'], equipment: ['attached', 'detached', 'ignited'],
  shinsu: ['spent', 'gained', 'reset'], combatSlot: ['spent', 'reset', 'granted', 'revoked'], fireCharge: ['changed'], decision: ['opened', 'answered', 'cancelled'],
};

export const MATCH_STEP_TYPES = Object.freeze(Object.entries(groups).flatMap(
  ([group, names]) => names.map((name) => `${group}.${name}`)
));
const types = new Set(MATCH_STEP_TYPES);
const seats = ['you', 'opponent'];
const board = ['round', 'currentTurn'];
const seatFields = ['field', 'hand', 'deckSize', 'discardSize', 'shinsu', 'lighthouses', 'combatSlots', 'shinheuhSlot', 'fireCharges'];
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function boardPatch(before, after) {
  const patch = {};
  for (const key of board) if (!equal(before[key], after[key])) patch[key] = after[key];
  for (const side of seats) {
    const changes = {};
    for (const key of seatFields) {
      if (!equal(before[side]?.[key], after[side]?.[key])) changes[key] = after[side][key];
    }
    if (Object.keys(changes).length) patch[side] = changes;
  }
  return Object.keys(patch).length ? patch : undefined;
}

export function applyBoardPatch(state, patch) {
  if (!patch) return state;
  const next = { ...state };
  for (const key of board) if (Object.hasOwn(patch, key)) next[key] = patch[key];
  for (const side of seats) if (patch[side]) next[side] = { ...state[side], ...patch[side] };
  return next;
}

export function validMatchStep(step, index, previousBeat = 0) {
  if (!record(step) || step.id !== index + 1 || !types.has(step.type) || !record(step.data) ||
      !Number.isSafeInteger(step.beat) || step.beat < 1 || step.beat < previousBeat || step.beat > previousBeat + 1) return false;
  if (step.patch === undefined) return true;
  return record(step.patch) && Object.entries(step.patch).every(([key, value]) => board.includes(key) ||
    (seats.includes(key) && record(value) && Object.keys(value).every((field) => seatFields.includes(field))));
}
