import PlayTracking from "../../PlayTracking.js";

describe("PlayTracking", () => {
  let tracking;

  beforeEach(() => {
    tracking = new PlayTracking();
  });

  test("counts card and skill plays per player", () => {
    tracking.recordCardPlayed("Alice");
    tracking.recordCardPlayed("Alice");
    tracking.recordSkillPlayed("Bob");

    expect(tracking.getCardsPlayedThisRound("Alice")).toBe(2);
    expect(tracking.getCardsPlayedThisRound("Bob")).toBe(0);
    expect(tracking.getSkillsPlayedThisGame("Bob")).toBe(1);
    expect(tracking.getSkillsPlayedThisGame("Alice")).toBe(0);
  });

  test("consumeBarrier spends a unit's Barrier once per round", () => {
    expect(tracking.consumeBarrier("Unit#1")).toBe(true);
    expect(tracking.consumeBarrier("Unit#1")).toBe(false);
    expect(tracking.consumeBarrier("Unit#2")).toBe(true);

    tracking.resetRound();
    expect(tracking.consumeBarrier("Unit#1")).toBe(true);
  });

  test("resetRound clears round counters but keeps game-long and turn-scoped state", () => {
    tracking.recordCardPlayed("Alice");
    tracking.recordSkillPlayed("Alice");
    tracking.markAbilityUsed("Unit#1");
    tracking.consumeBarrier("Unit#1");
    tracking.queueRepeatPlay("Alice", "Baang", 1);

    tracking.resetRound();

    expect(tracking.getCardsPlayedThisRound("Alice")).toBe(0);
    expect(tracking.hasUsedAbilityThisRound("Unit#1")).toBe(false);
    expect(tracking.getSkillsPlayedThisGame("Alice")).toBe(1);
    expect(tracking.consumeRepeatPlays("Alice", "Baang")).toBe(1);
  });

  test("resetTurn clears only repeat plays", () => {
    tracking.recordCardPlayed("Alice");
    tracking.queueRepeatPlay("Alice", "Baang", 2);

    tracking.resetTurn();

    expect(tracking.consumeRepeatPlays("Alice", "Baang")).toBe(0);
    expect(tracking.getCardsPlayedThisRound("Alice")).toBe(1);
  });

  test("consumeRepeatPlays adds the wildcard count, matches names case-insensitively, and clears both", () => {
    tracking.queueRepeatPlay("Alice", "Baang", 2);
    tracking.queueRepeatPlay("Alice", null, 1);

    expect(tracking.consumeRepeatPlays("Alice", "BAANG")).toBe(3);
    expect(tracking.consumeRepeatPlays("Alice", "Baang")).toBe(0);
    expect(tracking.consumeRepeatPlays("Bob", "Baang")).toBe(0);
  });

  test("serializes sets sorted and maps in insertion order", () => {
    tracking.consumeBarrier("Unit#b");
    tracking.consumeBarrier("Unit#a");
    tracking.markAbilityUsed("Unit#z");
    tracking.markAbilityUsed("Unit#y");
    tracking.recordCardPlayed("Bob");
    tracking.recordCardPlayed("Alice");
    tracking.recordSkillPlayed("Bob");
    tracking.queueRepeatPlay("Bob", "Zed", 1);
    tracking.queueRepeatPlay("Bob", null, 2);

    const state = tracking.toSerializedState();
    expect(Object.keys(state)).toEqual([
      "barrierUsedThisRound",
      "abilitiesUsedThisRound",
      "cardsPlayedThisRound",
      "skillsPlayedThisGame",
      "repeatPlays",
    ]);
    expect(state.barrierUsedThisRound).toEqual(["Unit#a", "Unit#b"]);
    expect(state.abilitiesUsedThisRound).toEqual(["Unit#y", "Unit#z"]);
    expect(Object.keys(state.cardsPlayedThisRound)).toEqual(["Bob", "Alice"]);
    expect(state.skillsPlayedThisGame).toEqual({ Bob: 1 });
    expect(Object.keys(state.repeatPlays.Bob)).toEqual(["zed", "*"]);
  });
});
