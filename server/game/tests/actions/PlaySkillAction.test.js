import { setupGameWithCardsInHand, setupGameWithHands, deployUnit, getCardIdByName, confirmPendingDecision } from "../utils.js";
import Card from "../../Card.js";
import EVT from "../../EventCatalog.js";

describe("PlaySkillAction", () => {
  test("plays a structured skill, applies effects, discards it, and ends the turn", () => {
    const game = setupGameWithCardsInHand(["Test Heal", "Test Heal", "Test Heal", "Test Heal"]);
    const unitCard = new Card(
      getCardIdByName("Test Scout"),
      game.cards[getCardIdByName("Test Scout")],
      "Alice",
      game.eventBus
    );
    const unit = { id: "Unit#healing-target", owner: "Alice", card: unitCard, currentHp: 1, isAlive: () => true };
    game.playerStates.Alice.field.frontline.push(unit);
    game.playerStates.Alice.shinsu = { normalSpent: 0, normalAvailable: 2, recharged: 0 };

    game.processAction({
      type: "play-skill-action",
      data: { source: "player", username: "Alice", handId: 0 },
    });
    // The heal's single legal target is presented as a committed decision; the
    // turn end stays deferred until it is confirmed.
    confirmPendingDecision(game);

    expect(unit.currentHp).toBe(unitCard.maxHp);
    expect(game.playerStates.Alice.discard.at(-1).name).toBe("Test Heal");
    expect(game.currentTurn).toBe("Bob");
  });

  test.each([true, false])("an ally-targeted poison skill excludes enemies (ally present: %s)", (hasAlly) => {
    const skill = "Test Poison Skill";
    const game = setupGameWithHands({ Alice: hasAlly ? [skill, "Test Scout"] : [skill], Bob: ["Test Scout"] });
    const enemy = deployUnit(game, "Bob", "Test Scout", "fisherman");
    const ally = hasAlly ? deployUnit(game, "Alice", "Test Scout", "fisherman") : null;
    game.currentTurn = "Alice";
    const handId = game.playerStates.Alice.hand.findIndex((card) => card.name === skill);

    game.processAction({
      type: "play-skill-action",
      data: { source: "player", username: "Alice", handId },
    });

    if (ally) {
      expect(game.pendingDecision.lockedIds).toEqual([ally.id]);
      expect(game.pendingDecision.candidates.map(({ id }) => id)).not.toContain(enemy.id);
      confirmPendingDecision(game);
      expect(game.modifierStack.has(ally.id, "condition", "poisoned")).toBe(true);
    }
    expect(game.pendingDecision).toBeNull();
    expect(game.modifierStack.has(enemy.id, "condition", "poisoned")).toBe(false);
    expect(game.playerStates.Alice.discard.at(-1).name).toBe(skill);
    expect(game.currentTurn).toBe("Bob");
  });

  test.each([0, 1, 2])("scales a single hit with %i allied Wave Controllers", (count) => {
    const game = setupGameWithHands({
      Alice: ["Test Scaling Damage", "Test Expensive Unit", "Test Burn Passive Unit", "Test Affiliation Granter"],
      Bob: ["Test Expensive Unit"],
    });
    deployUnit(game, "Alice", "Test Expensive Unit", "fisherman");
    const waveUnits = ["Test Burn Passive Unit", "Test Affiliation Granter"].slice(0, count);
    for (const name of waveUnits) deployUnit(game, "Alice", name, "wave-controller");
    const enemy = deployUnit(game, "Bob", "Test Expensive Unit", "wave-controller");
    const hits = [];
    game.eventBus.on(EVT.DAMAGE_APPLIED, (hit) => hits.push(hit), { phase: "post" });
    game.currentTurn = "Alice";
    const handId = game.playerStates.Alice.hand.findIndex((card) => card.name === "Test Scaling Damage");

    game.processAction({
      type: "play-skill-action",
      data: { source: "player", username: "Alice", handId },
    });

    if (count === 0) {
      expect(game.pendingDecision).toBeFalsy();
      expect(hits).toEqual([]);
    } else {
      expect(game.pendingDecision.lockedIds).toEqual([enemy.id]);
      expect(enemy.currentHp).toBe(7);
      confirmPendingDecision(game);
      expect(hits).toEqual([expect.objectContaining({ targetId: enemy.id, hitAmount: count * 2 })]);
    }
    expect(enemy.currentHp).toBe(7 - count * 2);
    expect(game.playerStates.Alice.discard.at(-1).name).toBe("Test Scaling Damage");
    expect(game.currentTurn).toBe("Bob");
  });
});
