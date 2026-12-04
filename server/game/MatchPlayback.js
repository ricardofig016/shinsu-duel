import EVT from './EventCatalog.js';
import { boardPatch, validMatchStep } from '../../public/game/matchSteps.js';

const MAX_STEPS = 512;
const pick = (p, ...keys) => Object.fromEntries(keys.flatMap((k) => p[k] === undefined ? [] : [[k, p[k]]]));
const card = (c) => c && pick(c, 'cardId', 'name', 'slug');
const unit = (u) => u && { id: u.id, owner: u.owner, card: card(u.card) };
const fields = (...keys) => (p) => pick(p, ...keys);
const privateCard = (p, viewer) => ({ owner: p.owner, ...(viewer === p.owner ? { card: card(p.card) ?? { cardId: p.cardId, name: p.name ?? p.cardName } } : {}) });
const target = (p, _viewer, game) => ({ unitId: p.targetId ?? p.unitId, target: unit(game._findUnit(p.targetId ?? p.unitId)) });
const withTarget = (...keys) => (p, viewer, game) => ({ ...target(p, viewer, game), ...pick(p, ...keys) });
const events = new Map([
  [EVT.ROUND_END, ['round.ending', fields('round')]], [EVT.ROUND_START, ['round.started', fields('round')]],
  [EVT.TURN_END, ['turn.ended', fields('username', 'round')]], [EVT.TURN_START, ['turn.started', fields('username', 'round')]],
  [EVT.GAME_OVER, ['game.ended', fields('winner', 'reason')]], [EVT.GAME_DECK_EMPTY, ['deck.emptied', fields('username', 'owner')]],
  [EVT.GAME_LIGHTHOUSES_DEPLETED, ['lighthouse.depleted', fields('loser')]],
  [EVT.CARD_DRAWN, ['card.drawn', privateCard]], [EVT.CARD_CREATED, ['card.created', privateCard]],
  [EVT.CARD_RECLAIMED, ['card.reclaimed', (p) => ({ owner: p.owner, card: card(p.card) })]], [EVT.CARD_DISCARDED, ['card.discarded', fields('owner', 'cardId', 'name', 'count', 'zone')]],
  [EVT.HAND_PEEKED, ['card.revealed', (p, viewer) => p.observer === viewer ? { owner: p.owner, cards: p.cards.map((c) => pick(c, 'name', 'cost', 'type')) } : null]],
  [EVT.UNIT_DEPLOYED, [(p) => p.entry === 'summon' ? 'unit.summoned' : 'unit.deployed', (p) => ({ owner: p.username, unit: unit(p.unit), positionCode: p.positionCode })]],
  [EVT.UNIT_DESTROYED, ['unit.removed', (p) => ({ ...pick(p, 'owner', 'unitId', 'reason'), unit: unit(p.unit) })]],
  [EVT.UNIT_KILLED, ['unit.died', withTarget('owner')]], [EVT.UNIT_RETURNED_TO_HAND, ['unit.returned', (p) => ({ owner: p.owner, unit: unit(p.unit) })]],
  [EVT.UNIT_POSITION_SWITCHED, ['unit.moved', withTarget('owner', 'positionCode')]], [EVT.UNIT_STOLEN, ['unit.stolen', withTarget('owner')]],
  [EVT.UNIT_EVOLVING, ['unit.evolving', withTarget()]], [EVT.UNIT_EVOLVED, ['unit.transformed', withTarget('from', 'to', 'fromCardId', 'toCardId')]],
  [EVT.ACTIVATION, ['unit.activated', withTarget()]], [EVT.UNIT_SILENCED, ['unit.silenced', withTarget()]],
  [EVT.UNIT_SUMMON_FIZZLED, ['unit.summonFailed', fields('owner', 'line')]], [EVT.UNIT_STEAL_FIZZLED, ['unit.stealFailed', withTarget('owner')]],
  [EVT.DAMAGE_APPLIED, ['unit.damaged', withTarget('amount', 'remainingHp', 'damageCause'), (p) => p.amount > 0]],
  [EVT.BARRIER_ABSORBED, ['damage.prevented', withTarget('originalAmount')]], [EVT.HEAL_APPLIED, ['unit.healed', withTarget('amount', 'currentHp'), (p) => p.amount > 0]],
  [EVT.UNIT_UNDYING_TRIGGERED, ['unit.saved', withTarget()]],
  [EVT.CONDITION_BLOCKED, ['condition.blocked', withTarget('condition', 'reason')]],
  [EVT.MODIFIER_GRANTED('condition'), ['condition.applied', withTarget('key', 'value')]],
  [EVT.MODIFIER_REVOKED('condition'), ['condition.removed', withTarget('key', 'value', 'reason')]],
  ...['trait', 'keyword', 'stat', 'attribute', 'affiliation', 'rule'].flatMap((kind) => {
    const group = kind === 'trait' || kind === 'keyword' ? kind : 'modifier';
    return [
      [EVT.MODIFIER_GRANTED(kind), [`${group}.gained`, withTarget('key', 'value')]],
      [EVT.MODIFIER_REVOKED(kind), [`${group}.lost`, withTarget('key', 'value', 'reason')]],
    ];
  }),
  [EVT.SHINSU_RESET, ['shinsu.reset', fields('owner', 'round')]], [EVT.SHINSU_SPENT, ['shinsu.spent', fields('owner', 'spent')]],
  [EVT.COMBAT_SLOT_CHANGED, [(p) => `combatSlot.${p.reason}`, fields('owner', 'positionCode')]],
  [EVT.SHINSU_CHARGED, ['shinsu.gained', fields('owner', 'amount', 'total')]],
  [EVT.LIGHTHOUSE_CHANGED, ['lighthouse.changed', fields('owner', 'oldAmount', 'newAmount', 'delta')]],
  [EVT.SHINHEUH_SLOT_GRANTED, ['combatSlot.granted', (p) => ({ owner: p.owner, positionCode: 'shinheuh' })]], [EVT.HWAYEOMSA_CHARGE_GAINED, ['fireCharge.changed', fields('username', 'charges')]],
  [EVT.HWAYEOMSA_INCINERATE_CREATED, ['fireCharge.changed', fields('username', 'chargesRemaining'), (p) => !p.skipped]],
  [EVT.SKILL_APPLIED, ['skill.started', (p) => ({ owner: p.owner, card: card(p.card) })]],
  [EVT.SKILL_TARGET_RESOLVED, ['skill.targetResolved', withTarget('owner', 'cardName')]],
  [EVT.UNIT_ABILITY_USED, ['ability.used', withTarget('username', 'quick', 'free')]],
  [EVT.UNIT_ABILITY_GRANTED, ['ability.granted', (p, viewer, game) => game._findUnit(p.targetId)?.owner === viewer ? withTarget('abilityCode')(p, viewer, game) : null]],
  ...[[EVT.EQUIPMENT_ATTACHED, 'equipment.attached'], [EVT.EQUIPMENT_DETACHED, 'equipment.detached'], [EVT.EQUIPMENT_IGNITED, 'equipment.ignited']].map(([event, type]) => [event, [type, (p, viewer, game) => ({ ...target(p, viewer, game), card: card(p.equipment) })]]),
  ...[[EVT.DECISION_PENDING, 'decision.opened'], [EVT.DECISION_RESOLVED, 'decision.answered'], [EVT.DECISION_CANCELLED, 'decision.cancelled']].map(([event, type]) => [event, [type, (p, viewer) => p.owner === viewer ? pick(p, 'owner', 'decisionId', 'type') : pick(p, 'owner', 'type')]]),
]);

const recorders = new WeakMap();

export function recordMatchStep(game, type, data, options) {
  recorders.get(game)?.record(type, data, options);
}

export function currentPlaybackCause(game) {
  return recorders.get(game)?.cause ?? null;
}

export function withPlaybackCause(game, cause, execute) {
  const recorder = recorders.get(game);
  return recorder && cause ? recorder.withCause(cause, execute) : execute();
}

export function togetherInPlayback(game, execute) {
  const recorder = recorders.get(game);
  return recorder ? recorder.together(execute) : execute();
}

export const playbackUnit = unit;
export const playbackCard = card;

export default class MatchPlayback {
  #active = null;
  #game;
  #cause = null;
  #beat = null;

  constructor(game) {
    this.#game = game;
    recorders.set(game, this);
    for (const [event, [type, project, include]] of events) {
      game.eventBus.on(event, (payload) => {
        if (!this.#active) return;
        if (include && !include(payload)) return;
        if ((typeof type === 'string' && /^(modifier|trait|keyword)\.|^condition\.(applied|removed)$/.test(type)) &&
            !game._findUnit(payload.targetId)) return;
        this.record(typeof type === 'function' ? type(payload) : type, (viewer) => project(payload, viewer, game));
      }, { phase: 'pre', priority: -10000, sourceAge: 0, role: 'observer' });
    }
  }

  capture(execute) {
    if (this.#active) throw new Error('Match playback capture is not re-entrant.');
    const scope = { views: new Map(), overflow: false, count: 0 };
    for (const viewer of this.#game.usernames) scope.views.set(viewer, { state: null, steps: [], previousBeat: null });
    try {
      for (const [viewer, entry] of scope.views) entry.state = this.#view(viewer);
    } catch (error) {
      scope.error = error;
    }
    this.#active = scope;
    try {
      execute();
      const fallback = scope.overflow || scope.error;
      return { steps: new Map([...scope.views].map(([viewer, entry]) => [viewer, fallback ? entry.steps.filter((step) => step.type === 'card.revealed').map((step, index) => ({ id: index + 1, beat: index + 1, type: step.type, data: step.data })) : entry.steps])), degraded: Boolean(fallback), error: scope.error };
    } finally {
      this.#active = null;
    }
  }

  get cause() { return this.#cause; }

  withCause(cause, execute) {
    const previous = this.#cause;
    try { this.#cause = cause; return execute(); }
    finally { this.#cause = previous; }
  }

  together(execute) {
    const previous = this.#beat;
    try { this.#beat = Symbol('beat'); return execute(); }
    finally { this.#beat = previous; }
  }

  record(type, project, { presentation } = {}) {
    const scope = this.#active;
    if (!scope) return;
    if (++scope.count > MAX_STEPS) scope.overflow = true;
    if ((scope.overflow || scope.error) && type !== 'card.revealed') return;
    const beat = this.#beat ?? Symbol('step');
    try {
      for (const [viewer, entry] of scope.views) {
        const data = typeof project === 'function' ? project(viewer) : project;
        if (data == null) continue;
        const state = scope.overflow || scope.error ? entry.state : this.#view(viewer);
        const patch = state && entry.state ? boardPatch(entry.state, state) : undefined;
        const previous = entry.steps.at(-1)?.beat ?? 0;
        const step = structuredClone({ id: entry.steps.length + 1, beat: entry.previousBeat === beat ? previous : previous + 1, type, data, ...(this.#cause ? { cause: this.#causeFor(viewer) } : {}), ...(presentation ? { presentation } : {}), ...(patch ? { patch } : {}) });
        if (!validMatchStep(step, entry.steps.length, previous)) throw new TypeError(`Invalid match step: ${type}`);
        entry.steps.push(step);
        entry.previousBeat = beat;
        entry.state = state;
      }
    } catch (error) {
      scope.error ??= error;
    }
  }

  #causeFor(viewer) {
    const { abilityCode, ...cause } = this.#cause;
    if (abilityCode !== undefined && (cause.unit?.owner === viewer || !String(abilityCode).startsWith('granted:'))) {
      cause.abilityCode = abilityCode;
    }
    return cause;
  }

  #view(viewer) {
    return structuredClone(this.#game.getClientState(viewer));
  }
}
