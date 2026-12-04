import { jest } from '@jest/globals';
import { ERROR_CODES, EVENTS } from '../../net/protocol.js';
import { makeStartedHarness, passTurn } from './gatewayHarness.js';
import { deployUnit } from '../utils.js';

test('a move built from an old revision is refused and re-synchronized before it reaches the engine', async () => {
  const harness = await makeStartedHarness();
  const { alice, registry, roomCode } = harness;
  const session = registry.get(roomCode);
  const before = session.revision;
  const processAction = jest.spyOn(session.game, 'processAction');

  await alice.trigger(EVENTS.GAME_ACTION, { ...passTurn, gameId: session.gameId, revision: before - 1 });

  expect(alice.lastPayloadOf(EVENTS.GAME_ERROR)).toEqual({ message: 'The board changed. Try again on the current board.', code: ERROR_CODES.STALE_MOVE });
  expect(alice.lastPayloadOf(EVENTS.GAME_INIT).revision).toBe(before);
  expect(processAction).not.toHaveBeenCalled();
  expect(session.revision).toBe(before);
});

test('a rule refusal stays a normal rejection and does not fault the match', async () => {
  const harness = await makeStartedHarness();
  const session = harness.registry.get(harness.roomCode);
  const game = session.game;
  game.playerStates.Alice.hand.push(...game.playerStates.Alice.deck.splice(-2));
  const [first, second] = game.playerStates.Alice.hand.slice(-2);
  second.name = first.name;
  deployUnit(game, 'Alice', first.name, Object.keys(first.positions)[0]);
  game.currentTurn = 'Alice';
  await harness.alice.trigger(EVENTS.GAME_STATE_REQUEST);

  await harness.alice.trigger(EVENTS.GAME_ACTION, {
    type: 'deploy-unit-action',
    data: { handId: game.playerStates.Alice.hand.indexOf(second), placedPositionCode: Object.keys(second.positions)[0] },
  });

  expect(harness.alice.lastPayloadOf(EVENTS.GAME_ERROR)).toEqual({ message: `You already have "${first.name}" deployed.` });
  expect(session.fault).toBeNull();
});

test('a failure after mutation stops the match for every seat', async () => {
  const harness = await makeStartedHarness();
  const session = harness.registry.get(harness.roomCode);
  jest.spyOn(session.game, 'endTurn').mockImplementation(() => {
    session.game.round += 1;
    throw new Error('broken invariant');
  });

  await harness.alice.trigger(EVENTS.GAME_ACTION, passTurn);
  await harness.bob.trigger(EVENTS.GAME_STATE_REQUEST);

  for (const seat of [harness.alice, harness.bob]) {
    expect(seat.lastPayloadOf(EVENTS.GAME_ERROR).code).toBe(ERROR_CODES.MATCH_FAULTED);
  }
  expect(session.fault?.message).toBe('broken invariant');
});

test('equipment refused by its rules is a normal rejection', async () => {
  const harness = await makeStartedHarness();
  const session = harness.registry.get(harness.roomCode);
  const { game } = session;
  const card = game.playerStates.Alice.deck.find((candidate) => candidate.type === 'equipment') ?? game.playerStates.Alice.hand.find((candidate) => candidate.type === 'equipment');
  if (!card) return;
  game.playerStates.Alice.hand.push(card);
  game.currentTurn = 'Alice';
  const unitCard = game.playerStates.Alice.hand.find((candidate) => candidate.type === 'unit');
  const unit = deployUnit(game, 'Alice', unitCard.name, Object.keys(unitCard.positions)[0]);
  game.currentTurn = 'Alice';
  jest.spyOn(game._globalRuleRegistry, 'hasRule').mockImplementation((_unit, rule) => rule === 'prevent_equip');
  await harness.alice.trigger(EVENTS.GAME_STATE_REQUEST);
  await harness.alice.trigger(EVENTS.GAME_ACTION, { type: 'equip-equipment-action', data: { handId: game.playerStates.Alice.hand.indexOf(card), targetUnitId: unit.id } });
  expect(harness.alice.lastPayloadOf(EVENTS.GAME_ERROR)).toEqual({ message: 'A landmark rule prevents equipping this unit.' });
  expect(session.fault).toBeNull();
});
