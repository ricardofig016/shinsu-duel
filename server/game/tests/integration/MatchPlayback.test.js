import MatchPlayback from '../../MatchPlayback.js';
import EVT from '../../EventCatalog.js';
import { applyBoardPatch } from '../../../../public/game/matchSteps.js';
import { createTestGame, deployUnit, setupGameWithHands } from '../utils.js';

const pass = (game) => game.processAction({ type: 'pass-turn-action', data: { source: 'player', username: game.currentTurn } });

test('a round batch presents removal before draws and groups the resource reset', () => {
  const game = setupGameWithHands({ Alice: ['Test Scout'] });
  const scout = deployUnit(game, 'Alice', 'Test Scout', 'scout');
  game.modifierStack.apply({ sourceId: 'test', sourceType: 'system', targetId: scout.id, type: 'condition', key: 'rooted', value: 1 });
  pass(game);
  const before = structuredClone(game.getClientState('Alice'));
  const playback = new MatchPlayback(game);
  const batch = playback.capture(() => pass(game));
  expect(batch.degraded).toBe(false);
  const steps = batch.steps.get('Alice');
  expect(steps.map((s) => s.type)).toEqual(expect.arrayContaining(['round.ending', 'condition.removed', 'round.ended', 'shinsu.reset', 'card.drawn', 'round.started', 'turn.started']));
  expect(steps.find((s) => s.type === 'condition.removed').data.reason).toBe('round-end');
  const reset = steps.filter((s) => s.type === 'shinsu.reset');
  expect(reset).toHaveLength(2);
  expect(reset[0].beat).toBe(reset[1].beat);
  const draws = steps.filter((s) => s.type === 'card.drawn');
  expect(draws[0].data.card.name).toBeTruthy();
  expect(draws[1].data).toEqual({ owner: 'Bob' });
  const shown = steps.reduce((state, step) => applyBoardPatch(state, step.patch), before);
  expect(shown.you.field.frontline[0].conditions).toEqual([]);
  expect(shown.you.hand).toEqual(game.getClientState('Alice').you.hand);
});

test('a choice in a round-end reaction defers cleanup, draw, and the next turn', () => {
  const game = createTestGame();
  game.eventBus.on(EVT.ROUND_END, () => game.createPendingDecision({
    owner: 'Bob', type: 'target_selection', candidates: [], minChoices: 0, resolve: () => {},
  }), { phase: 'execute' });
  const playback = new MatchPlayback(game);
  pass(game);
  const first = playback.capture(() => pass(game));
  expect(game.round).toBe(1);
  expect(game.currentTurn).toBe('Bob');
  expect(first.steps.get('Bob').map((s) => s.type)).toContain('decision.opened');
  expect(first.steps.get('Alice').find((s) => s.type === 'decision.opened').data).toEqual({ owner: 'Bob', type: 'target_selection' });
  const second = playback.capture(() => game.resolveDecision({ decisionId: game.pendingDecision.decisionId, choices: [], username: 'Bob' }));
  expect(game.round).toBe(2);
  expect(game.currentTurn).toBe('Alice');
  expect(second.steps.get('Bob').map((s) => s.type)).toEqual(expect.arrayContaining(['card.drawn', 'turn.started']));
});

test('poison is a condition tick with its own cause', () => {
  const game = setupGameWithHands({ Alice: ['Test Scout'] });
  const scout = deployUnit(game, 'Alice', 'Test Scout', 'scout');
  game.currentTurn = 'Alice';
  game.modifierStack.apply({ sourceId: 'test', sourceType: 'system', targetId: scout.id, type: 'condition', key: 'poisoned', value: 1 });
  const playback = new MatchPlayback(game);
  const batch = playback.capture(() => game.processAction({ type: 'use-ability-action', data: { source: 'player', username: 'Alice', unitId: scout.id, abilityCode: '0' } }));
  const tick = batch.steps.get('Alice').find((s) => s.type === 'unit.damaged' && s.data.unitId === scout.id);
  expect(tick.data.damageCause).toBe('condition');
  expect(tick.cause).toMatchObject({ kind: 'condition', key: 'poisoned' });
});

test('decision cancellation is public without exposing private decision details', () => {
  const game = createTestGame();
  const playback = new MatchPlayback(game);
  game.createPendingDecision({ owner: 'Bob', type: 'position_selection', candidates: [{ id: 'secret', name: 'Secret' }], resolve: () => {} });
  const batch = playback.capture(() => game.cancelPendingDecisions(() => true));
  expect(batch.steps.get('Alice')[0]).toMatchObject({ type: 'decision.cancelled', data: { owner: 'Bob', type: 'position_selection' } });
  expect(batch.steps.get('Bob')[0].data.decisionId).toMatch(/^decision#/);
});

test('a resolved choice keeps the cause active when the decision was opened', () => {
  const game = createTestGame();
  const playback = new MatchPlayback(game);
  playback.capture(() => playback.withCause({ kind: 'skill', owner: 'Alice', card: { name: 'Test Skill' } }, () =>
    game.createPendingDecision({ owner: 'Alice', type: 'target_selection', candidates: [], minChoices: 0, resolve: () => game.eventBus.emit(EVT.LIGHTHOUSE_CHANGED, { owner: 'Bob', oldAmount: 20, newAmount: 19, delta: -1 }) })
  ));
  const batch = playback.capture(() => game.resolveDecision({ decisionId: game.pendingDecision.decisionId, choices: [], username: 'Alice' }));
  expect(batch.steps.get('Alice').find((step) => step.type === 'lighthouse.changed')?.cause)
    .toMatchObject({ kind: 'skill', card: { name: 'Test Skill' } });
});
