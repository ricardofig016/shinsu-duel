import Card from "../../Card.js";
import EVT from "../../EventCatalog.js";
import DealDamageHandler from "../../handlers/DealDamageHandler.js";
import LifecycleEngine from "../../services/LifecycleEngine.js";
import UnitService from "../../services/UnitService.js";
import { deployUnit, getCardIdByName, setupGameWithHands, confirmPendingDecision } from "../utils.js";

const base = "Test Multi Position";
const evolved = "Test Multi Position II";
const skill = "Test Poison Skill";

test.each([true, false])("evolution and revert do not heal or summon a Conduit (present: %s)", (present) => {
  const game = setupGameWithHands({ Alice: [base, skill] });
  const unit = deployUnit(game, "Alice", base, "fisherman");
  const backline = game.playerStates.Bob.field.backline;
  const [conduit] = backline;
  expect(conduit.card.name).toBe("Conduit");
  expect(conduit.currentHp).toBe(2);
  if (!present) LifecycleEngine.destroyUnit(game, conduit);

  const expectUnchangedConduit = () => {
    expect(backline.map(({ id, currentHp }) => ({ id, currentHp }))).toEqual(
      present ? [{ id: conduit.id, currentHp: 2 }] : []
    );
  };
  const handId = game.playerStates.Alice.hand.findIndex((card) => card.name === skill);
  game.currentTurn = "Alice";
  game.processAction({ type: "play-skill-action", data: { source: "player", username: "Alice", handId } });
  confirmPendingDecision(game);

  expect(unit.card.name).toBe(evolved);
  expectUnchangedConduit();
  game.eventBus.emit(EVT.ROUND_END, { round: game.round });
  expect(unit.card.name).toBe(base);
  expectUnchangedConduit();
});

test.each([1, 2, 3])("round-end revert preserves %i lost HP and resolves lethal HP once", (lostHp) => {
  const game = setupGameWithHands({ Alice: [evolved] });
  const player = game.playerStates.Alice;
  const unit = deployUnit(game, "Alice", evolved, "fisherman");
  UnitService.damage(unit, lostHp);
  const events = [];
  game.eventBus.on(EVT.UNIT_EVOLVED, ({ unitId }) => {
    if (unitId === unit.id) events.push(EVT.UNIT_EVOLVED);
  });
  for (const event of [EVT.DAMAGE_APPLIED, EVT.UNIT_DEATH_INTENT, EVT.UNIT_KILLED]) {
    game.eventBus.on(event, ({ targetId, killerId }) => {
      if (targetId !== unit.id) return;
      expect(killerId).toBeUndefined();
      events.push(event);
    });
  }
  game.eventBus.on(EVT.UNIT_DESTROYED, ({ unitId }) => {
    if (unitId === unit.id) events.push(EVT.UNIT_DESTROYED);
  });

  game.eventBus.emit(EVT.ROUND_END, { round: game.round });

  expect(unit.card.name).toBe(base);
  expect(unit.currentHp).toBe(Math.max(0, 2 - lostHp));
  expect(player.hand.some((card) => card.name === skill)).toBe(true);
  if (lostHp < 2) {
    expect(player.field.frontline).toContain(unit);
    expect(player.discard).not.toContain(unit.card);
    expect(events).toEqual([EVT.UNIT_EVOLVED]);
  } else {
    expect(player.field.frontline).not.toContain(unit);
    expect(player.discard.filter((card) => card === unit.card)).toHaveLength(1);
    expect(events).toEqual([EVT.UNIT_EVOLVED, EVT.UNIT_DEATH_INTENT, EVT.UNIT_KILLED, EVT.UNIT_DESTROYED]);
  }
});

test("a transformation during damage resolution does not announce death twice", () => {
  const game = setupGameWithHands({ Alice: [evolved] });
  const unit = deployUnit(game, "Alice", evolved, "fisherman");
  const baseId = getCardIdByName(base);
  const deaths = [];
  game.eventBus.on(EVT.UNIT_KILLED, (payload) => deaths.push(payload));
  game.eventBus.on(EVT.DAMAGE_APPLIED, ({ targetId }, context) => {
    if (targetId === unit.id) LifecycleEngine.transformUnit(game, unit, baseId, { context });
  }, { phase: "post" });

  const handler = new DealDamageHandler();
  const context = game.eventBus.createRootContext();
  const result = handler.execute({ sourceId: "attacker", sourceOwner: "Bob", targetId: unit.id, amount: 2 }, context, game);

  expect(result.killed).toBe(false);
  expect(deaths).toHaveLength(1);
  expect(deaths[0]).toMatchObject({ targetId: unit.id, killerId: undefined });
  expect(game._findUnit(unit.id)).toBeFalsy();
});

test("revert keeps equipment HP while preserving lost HP", () => {
  const game = setupGameWithHands({ Alice: [evolved] });
  const player = game.playerStates.Alice;
  const unit = deployUnit(game, "Alice", evolved, "fisherman");
  const equipmentId = getCardIdByName("Test Thorn Fragment III");
  player.hand.push(new Card(equipmentId, game.cards[equipmentId], "Alice", game.eventBus));
  game.currentTurn = "Alice";
  game.round = 15;
  player.shinsu = { normalSpent: 0, normalAvailable: 15, recharged: 0 };
  game.processAction({
    type: "equip-equipment-action",
    data: { source: "player", username: "Alice", handId: player.hand.length - 1, targetUnitId: unit.id },
  });
  UnitService.damage(unit, 2);
  expect([unit.currentHp, unit.card.maxHp]).toEqual([4, 6]);

  game.eventBus.emit(EVT.ROUND_END, { round: game.round });

  expect(game._findUnit(unit.id)).toBe(unit);
  expect([unit.card.name, unit.currentHp, unit.card.maxHp]).toEqual([base, 1, 3]);
  LifecycleEngine.detachEquipment(game, unit);
  expect([unit.currentHp, unit.card.maxHp]).toEqual([1, 2]);
});

test("Undying saves a lethal revert at 1 HP and is consumed", () => {
  const game = setupGameWithHands({ Alice: [evolved] });
  const unit = deployUnit(game, "Alice", evolved, "fisherman");
  UnitService.damage(unit, 2);
  game.modifierStack.apply({ sourceId: "test", sourceType: "system", targetId: unit.id, type: "trait", key: "undying", value: 1 });
  const killed = [];
  game.eventBus.on(EVT.UNIT_KILLED, (payload) => killed.push(payload));

  game.eventBus.emit(EVT.ROUND_END, { round: game.round });

  expect(game._findUnit(unit.id)).toBe(unit);
  expect(unit.card.name).toBe(base);
  expect(unit.currentHp).toBe(1);
  expect(game.modifierStack.has(unit.id, "trait", "undying")).toBe(false);
  expect(game.playerStates.Alice.discard).not.toContain(unit.card);
  expect(killed).toHaveLength(0);
});

test("transformation wires gained Anima and unwires lost Anima without rewiring retained Anima", () => {
  const game = setupGameWithHands({ Alice: ["Test Scout"] });
  const unit = deployUnit(game, "Alice", "Test Scout", "fisherman");
  const anima = getCardIdByName("Test Anima Unit");
  const scout = getCardIdByName("Test Scout");

  LifecycleEngine.transformUnit(game, unit, anima);
  game.eventBus.emit(EVT.ROUND_START, { round: game.round });
  expect(game.playerStates.Alice.shinheuhSlot.available).toBe(true);
  const [subscription] = unit._animaCleanup;
  expect(subscription).toEqual(expect.any(Function));

  LifecycleEngine.transformUnit(game, unit, anima);
  expect(unit._animaCleanup).toEqual([subscription]);
  LifecycleEngine.transformUnit(game, unit, scout);
  expect(unit._animaCleanup).toHaveLength(0);
});

test("gaining Jeonsulsa by transformation does not run its deploy effect", () => {
  const game = setupGameWithHands({ Alice: ["Test Scout"] });
  const unit = deployUnit(game, "Alice", "Test Scout", "fisherman");

  LifecycleEngine.transformUnit(game, unit, getCardIdByName(base));

  expect(game.playerStates.Bob.field.backline.some((card) => card.card.name === "Conduit")).toBe(false);
});