import { setupGameWithHands, deployUnit, getCardIdByName, cards } from "../utils.js";
import SkillPlayService from "../../services/SkillPlayService.js";
import Card from "../../Card.js";
import EVT from "../../EventCatalog.js";

const context = (game) => ({ emitChild: (eventName, payload) => game.eventBus.emit(eventName, payload) });

const poisonSkillData = () => cards[getCardIdByName("Test Poison Skill")];
const compressSkillData = () => cards[getCardIdByName("Test Compress Skill")];

describe("SkillPlayService", () => {
  test("announces SKILL_APPLIED with { owner, cardName, card } before the first resolved effect", () => {
    const game = setupGameWithHands({ Alice: ["Test Scout Ranker"] });
    const ally = deployUnit(game, "Alice", "Test Scout Ranker", "scout");
    const data = poisonSkillData();
    const card = new Card(data.cardId, data, "Alice", game.eventBus);

    const order = [];
    let announce = null;
    game.eventBus.on(EVT.SKILL_APPLIED, (payload) => {
      order.push("announce");
      announce = payload;
    }, { phase: "post" });
    game.eventBus.on(EVT.CONDITION_APPLIED, () => order.push("effect"), { phase: "post" });

    SkillPlayService.play(game, context(game), {
      card,
      owner: "Alice",
      extra: {
        owner: "Alice",
        sourceId: card.id,
        sourceOwner: "Alice",
        targetOwner: "Bob",
        targetId: ally.id,
      },
    });

    expect(order).toEqual(["announce", "effect"]);
    expect(announce.owner).toBe("Alice");
    expect(announce.cardName).toBe("Test Poison Skill");
    expect(announce.card).toBe(card);
    expect(announce.card).toBeInstanceOf(Card);
  });

  test("publishes a resolved target after the confirmed effect", () => {
    const game = setupGameWithHands({ Alice: ["Test Scout"] });
    const ally = deployUnit(game, "Alice", "Test Scout", "fisherman");
    const data = poisonSkillData();
    const card = new Card(data.cardId, data, "Alice", game.eventBus);
    const events = [];
    game.eventBus.on(EVT.CONDITION_APPLIED, () => events.push("effect"), { phase: "post" });
    game.eventBus.on(EVT.SKILL_TARGET_RESOLVED, (payload) => events.push(payload), { phase: "post" });

    SkillPlayService.play(game, context(game), {
      card,
      owner: "Alice",
      extra: { owner: "Alice", sourceId: card.id, sourceOwner: "Alice" },
    });

    expect(events).toEqual([]);
    game.resolveDecision({ decisionId: game.pendingDecision.decisionId, choices: [] });
    expect(events).toEqual([
      "effect",
      { owner: "Alice", cardName: card.name, card, targetId: ally.id },
    ]);
  });

  test("publishes each living target once after the play resolves", () => {
    const game = setupGameWithHands({ Alice: ["Test Scout", "Test Fisherman Unit"] });
    const first = deployUnit(game, "Alice", "Test Scout", "fisherman");
    const second = deployUnit(game, "Alice", "Test Fisherman Unit", "fisherman");
    const data = poisonSkillData();
    const card = new Card(data.cardId, data, "Alice", game.eventBus);
    const effect = data.effects[0];
    const targets = [];
    game.eventBus.on(EVT.SKILL_TARGET_RESOLVED, ({ targetId }) => targets.push(targetId), { phase: "post" });

    SkillPlayService.play(game, context(game), {
      card,
      effects: [
        { ...effect, target: "all_allies" },
        { ...effect, target: "all_allies" },
      ],
      owner: "Alice",
      extra: { owner: "Alice", sourceId: card.id, sourceOwner: "Alice" },
    });

    expect(targets.sort()).toEqual([first.id, second.id].sort());
  });

  test("the card's own effects resolve by default, reaching the caller's extra", () => {
    const game = setupGameWithHands({ Alice: ["Test Scout Ranker"] });
    const ally = deployUnit(game, "Alice", "Test Scout Ranker", "scout");
    const data = poisonSkillData();
    const card = new Card(data.cardId, data, "Alice", game.eventBus);

    const applied = [];
    game.eventBus.on(EVT.CONDITION_APPLIED, (payload) => applied.push(payload), { phase: "post" });

    SkillPlayService.play(game, context(game), {
      card,
      owner: "Alice",
      extra: {
        owner: "Alice",
        sourceId: card.id,
        sourceOwner: "Alice",
        targetId: ally.id,
      },
    });

    expect(applied).toHaveLength(1);
    expect(applied[0].targetId).toBe(ally.id);
    expect(applied[0].condition).toBe("poisoned");
    expect(game.modifierStack.has(ally.id, "condition", "poisoned")).toBe(true);
  });

  test("a custom effects list overrides card.effects", () => {
    const game = setupGameWithHands({ Alice: ["Test Scout Ranker"], Bob: ["Test Shinheuh"] });
    const ally = deployUnit(game, "Alice", "Test Scout Ranker", "scout");
    const enemy = deployUnit(game, "Bob", "Test Shinheuh", "frontline");
    const data = poisonSkillData();
    const card = new Card(data.cardId, data, "Alice", game.eventBus);
    // The Compress skill's Burned effect, resolved instead of the card's own
    // Poisoned effect.
    const effects = compressSkillData().effects.filter((effect) => effect.type === "give_condition");

    SkillPlayService.play(game, context(game), {
      card,
      effects,
      owner: "Alice",
      extra: {
        owner: "Alice",
        sourceId: card.id,
        sourceOwner: "Alice",
        targetId: enemy.id,
      },
    });

    expect(game.modifierStack.has(enemy.id, "condition", "burned")).toBe(true);
    expect(game.modifierStack.has(ally.id, "condition", "poisoned")).toBe(false);
  });

  test("fails fast when card is not a Card instance", () => {
    const game = setupGameWithHands({});
    expect(() =>
      SkillPlayService.play(game, context(game), { card: { name: "Not a card" }, owner: "Alice" })
    ).toThrow("Card instance");
  });

  test("fails fast without an owner", () => {
    const game = setupGameWithHands({});
    const data = poisonSkillData();
    const card = new Card(data.cardId, data, "Alice", game.eventBus);
    expect(() => SkillPlayService.play(game, context(game), { card })).toThrow("owner");
  });

  test("records the play on the game-long skills counter before announcing it", () => {
    const game = setupGameWithHands({});
    const data = poisonSkillData();
    const card = new Card(data.cardId, data, "Alice", game.eventBus);

    let counterAtAnnounce = null;
    game.eventBus.on(EVT.SKILL_APPLIED, () => {
      counterAtAnnounce = game.getSkillsPlayedThisGame("Alice");
    }, { phase: "post" });

    SkillPlayService.play(game, context(game), { card, effects: [], owner: "Alice" });

    expect(counterAtAnnounce).toBe(1);
    expect(game.getSkillsPlayedThisGame("Alice")).toBe(1);
    expect(game.getSkillsPlayedThisGame("Bob")).toBe(0);
  });
});
