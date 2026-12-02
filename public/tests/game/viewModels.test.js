import {
  MAX_NORMAL_SHINSU,
  MAX_RECHARGED_SHINSU,
  buildCardViewModel,
  buildCombatSlotViewModel,
  buildUnitViewModel,
  buildHandCardViewModel,
  buildHpViewModel,
  buildShinsuViewModel,
  buildRoundViewModel,
  buildFireChargeViewModel,
  buildGameOverViewModel,
  buildShinheuhSlotViewModel,
} from "../../game/viewModels.js";

const unitView = {
  id: "unit-1",
  owner: "Alice",
  currentHp: 3,
  line: "frontline",
  placedPositionCode: "scout",
  chosenPositionCode: "light_bearer",
  card: {
    cardId: 10001,
    slug: "test_scout",
    type: "unit",
    kind: "standard",
    name: "Test Scout",
    sobriquet: "The Lookout",
    artworkPath: "/assets/images/artworks/test_scout.png",
    cost: 2,
    effectiveCost: 1,
    maxHp: 4,
    abilities: [{ type: "hand_peek", text: ["Peek at the opponent's hand."] }],
    passiveAbilities: [{ text: ["Always watching."] }],
    traits: { scout: { name: "Scout", description: "Moves first.", iconPath: "/assets/icons/traits/scout.png" } },
    affiliations: { sweet_and_sour: { name: "Team Sweet and Sour" } },
    positions: {
      scout: { name: "Scout", description: "Front line scout.", line: "frontline", iconPath: "/assets/icons/positions/scout.png" },
      light_bearer: { name: "Light Bearer", description: "Back line support.", line: "backline", iconPath: "/assets/icons/positions/light-bearer.png" },
    },
    deployLines: ["frontline", "backline"],
  },
  conditions: [{ key: "poisoned", magnitude: 2, name: "Poisoned", description: "Turn end: I take x damage", iconPath: "/assets/icons/conditions/poisoned.png" }],
  equipmentAttachments: ["Test Equipment"],
  grantedAbilities: [
    {
      abilityCode: "granted:equip-9:deal_damage",
      ability: { type: "deal_damage", text: ["Deal 2 damage."] },
      sourceId: "equip-9",
    },
  ],
  traits: [
    { key: "scout", value: 1, numeric: false, name: "Scout", description: null, iconPath: null },
    { key: "fearless", value: 1, numeric: false, name: "Fearless", description: null, iconPath: null },
  ],
};

describe("buildUnitViewModel", () => {
  test("flattens the card fields and the unit runtime state", () => {
    const model = buildUnitViewModel(unitView);

    expect(model.id).toBe("unit-1");
    expect(model.owner).toBe("Alice");
    expect(model.currentHp).toBe(3);
    expect(model.name).toBe("Test Scout");
    expect(model.slug).toBe("test_scout");
    expect(model.sobriquet).toBe("The Lookout");
    expect(model.effectiveCost).toBe(1);
    expect(model.passiveAbilities).toEqual([{ text: ["Always watching."] }]);
  });

  test("addresses native abilities by index and shows the raw text", () => {
    const model = buildUnitViewModel(unitView);

    expect(model.abilities).toEqual([
      { code: "0", text: ["Peek at the opponent's hand."] },
    ]);
  });

  test("addresses granted abilities by their registry code", () => {
    const model = buildUnitViewModel(unitView);

    expect(model.grantedAbilities).toEqual([
      {
        abilityCode: "granted:equip-9:deal_damage",
        sourceId: "equip-9",
        text: ["Deal 2 damage."],
      },
    ]);
  });

  test("carries printed traits, runtime traits, and conditions with magnitudes", () => {
    const model = buildUnitViewModel(unitView);

    expect(model.printedTraits).toEqual([
      {
        code: "scout",
        name: "Scout",
        description: "Moves first.",
        iconPath: "/assets/icons/traits/scout.png",
        numeric: false,
        value: null,
      },
    ]);
    // A unit's runtime traits state the number in force, so their entries carry
    // the same shape the printed ones do.
    expect(model.runtimeTraits).toEqual([
      { code: "scout", name: "Scout", description: null, iconPath: null, numeric: false, value: 1 },
      { code: "fearless", name: "Fearless", description: null, iconPath: null, numeric: false, value: 1 },
    ]);
    expect(model.conditions).toEqual([
      {
        key: "poisoned",
        magnitude: 2,
        numeric: false,
        name: "Poisoned",
        description: "Turn end: I take x damage",
        iconPath: "/assets/icons/conditions/poisoned.png",
      },
    ]);
  });

  test("states a numeric trait's and condition's number, and only for numeric entries", () => {
    const numeric = buildUnitViewModel({
      ...unitView,
      card: {
        ...unitView.card,
        traits: {
          resilient: { name: "Resilient", description: "I take -x damage.", iconPath: "/assets/icons/traits/resilient.png", numeric: true, value: 3 },
          barrier: { name: "Barrier", description: "Negate damage.", iconPath: "/assets/icons/traits/barrier.png", numeric: false },
        },
      },
      conditions: [
        { key: "burned", magnitude: 4, numeric: true, name: "Burned", description: "Take x damage.", iconPath: "/assets/icons/conditions/burned.png" },
        { key: "blinded", magnitude: 1, numeric: false, name: "Blinded", description: "Targets are random.", iconPath: "/assets/icons/conditions/blinded.png" },
      ],
      traits: [
        { key: "resilient", value: 3, numeric: true, name: "Resilient", description: "I take -x damage.", iconPath: "/assets/icons/traits/resilient.png" },
        { key: "taunt", value: 1, numeric: false, name: "Taunt", description: "Enemies target me.", iconPath: "/assets/icons/traits/taunt.png" },
      ],
    });

    expect(numeric.printedTraits.map((trait) => [trait.code, trait.numeric, trait.value])).toEqual([
      ["resilient", true, 3],
      ["barrier", false, null],
    ]);
    expect(numeric.runtimeTraits.map((trait) => [trait.code, trait.numeric, trait.value])).toEqual([
      ["resilient", true, 3],
      ["taunt", false, 1],
    ]);
    expect(numeric.conditions.map((condition) => [condition.key, condition.numeric, condition.magnitude])).toEqual([
      ["burned", true, 4],
      ["blinded", false, 1],
    ]);
  });

  test("carries the card's attribute details for display and mechanics", () => {
    const model = buildUnitViewModel({
      id: "unit-attr",
      card: {
        name: "Yeon Yihwa",
        attributes: {
          hwayeomsa: {
            name: "Hwayeomsa",
            title: "Hwayeomsa",
            description: "Hwayeomsa are flame users who are able to convert shinsu into fire.",
            effect: ["spend 1, Free: gain 1 Fire Charge and create Fire Core in your hand if you don't already have one"],
            iconPath: "/assets/icons/attributes/hwayeomsa.png",
          },
        },
      },
    });

    expect(model.attributes).toEqual([
      {
        code: "hwayeomsa",
        name: "Hwayeomsa",
        title: "Hwayeomsa",
        description: "Hwayeomsa are flame users who are able to convert shinsu into fire.",
        effect: ["spend 1, Free: gain 1 Fire Charge and create Fire Core in your hand if you don't already have one"],
        iconPath: "/assets/icons/attributes/hwayeomsa.png",
      },
    ]);
  });

  test("defaults the attribute tooltip title to the attribute name when the view carries none", () => {
    const model = buildCardViewModel({
      cardId: 1,
      name: "Evan Edrok",
      attributes: {
        "silver-dwarf": { name: "Silver Dwarf", description: "d", iconPath: "/assets/icons/attributes/silver-dwarf.png" },
      },
    });

    expect(model.attributes[0].title).toBe("Silver Dwarf");
  });

  test("keeps the card view's canonical attribute order", () => {
    const model = buildUnitViewModel({
      id: "unit-attr-order",
      card: {
        name: "Yeon Yihwa",
        attributes: {
          anima: { name: "Anima", description: "a", iconPath: "/assets/icons/attributes/anima.png" },
          hwayeomsa: {
            name: "Hwayeomsa",
            description: "Hwayeomsa are flame users who are able to convert shinsu into fire.",
            iconPath: "/assets/icons/attributes/hwayeomsa.png",
          },
        },
      },
    });

    expect(model.attributes.map((attribute) => attribute.code)).toEqual(["anima", "hwayeomsa"]);
  });

  test("carries the printed segment texts and evolve/ignition triggers", () => {
    const model = buildCardViewModel({
      cardId: 10003,
      type: "unit",
      kind: "standard",
      name: "Test Ranker",
      rank: "ranker",
      requirements: [{ text: ["you control a fisherman"], check: { type: "deployed_as", position: "fisherman" } }],
      effects: [],
      rules: [["passives have no effect"]],
      evolveTriggers: [["when i am deployed"]],
      igniteTriggers: null,
      abilities: [],
      traits: {},
      affiliations: {},
      positions: {},
    });

    expect(model.rank).toBe("ranker");
    // A requirement ships its display segments beside the compiled check, and
    // the check survives the flattening with its own parameters intact.
    expect(model.requirements).toEqual([
      { text: ["you control a fisherman"], check: { type: "deployed_as", position: "fisherman" } },
    ]);
    expect(model.rules).toEqual([["passives have no effect"]]);
    expect(model.evolveTriggers).toEqual([["when i am deployed"]]);
    expect(model.igniteTriggers).toBeNull();
  });

  test("carries the card's relatedCards stamp through, tier included", () => {
    const model = buildCardViewModel({
      cardId: 10005,
      type: "unit",
      name: "Related",
      series: "incinerate",
      relatedCards: [
        { cardId: 10003, kind: "same-series-as", peerCardId: 10004, seriesCode: "incinerate", tier: "secondary" },
        { cardId: 10004, kind: "mentioned-in", peerCardId: 10005, tier: "primary" },
      ],
    });

    expect(model.relatedCards).toEqual([
      { cardId: 10003, kind: "same-series-as", peerCardId: 10004, seriesCode: "incinerate", tier: "secondary" },
      { cardId: 10004, kind: "mentioned-in", peerCardId: 10005, tier: "primary" },
    ]);
    expect(model.series).toBe("incinerate");
    expect(buildCardViewModel({ cardId: 10006, name: "Bare" }).relatedCards).toBeNull();
  });

  test("defaults printed texts to empty and rank to null", () => {
    const model = buildCardViewModel({ cardId: 10004, name: "Bare", type: "skill" });

    expect(model.rank).toBeNull();
    expect(model.requirements).toEqual([]);
    expect(model.effects).toEqual([]);
    expect(model.rules).toEqual([]);
    expect(model.evolveTriggers).toBeNull();
    expect(model.igniteTriggers).toBeNull();
  });

  test("carries equipment attachments, granted abilities, and both positions", () => {
    const model = buildUnitViewModel(unitView);

    expect(model.equipmentAttachments).toEqual(["Test Equipment"]);
    expect(model.grantedAbilities[0].abilityCode).toBe("granted:equip-9:deal_damage");
    expect(model.placedPositionCode).toBe("scout");
    expect(model.chosenPositionCode).toBe("light_bearer");
    expect(Object.keys(model.positions)).toEqual(["scout", "light_bearer"]);
  });

  test("carries the deploy lines of the unit's card", () => {
    const model = buildUnitViewModel(unitView);

    expect(model.deployLines).toEqual(["frontline", "backline"]);
  });

  test("carries the engine's switch destinations, and none when the view has none", () => {
    expect(buildUnitViewModel({ ...unitView, switchDestinations: ["light_bearer"] }).switchDestinations).toEqual([
      "light_bearer",
    ]);
    expect(buildUnitViewModel(unitView).switchDestinations).toEqual([]);
  });

  test("defaults missing optional fields for landmark-style units", () => {
    const model = buildUnitViewModel({
      id: "unit-2",
      card: { name: "Landmark", positions: {} },
    });

    expect(model.placedPositionCode).toBeNull();
    expect(model.chosenPositionCode).toBeNull();
    expect(model.conditions).toEqual([]);
    expect(model.equipmentAttachments).toEqual([]);
    expect(model.grantedAbilities).toEqual([]);
    expect(model.runtimeTraits).toEqual([]);
    expect(model.owner).toBeNull();
  });

  test("rejects payloads without a card", () => {
    expect(() => buildUnitViewModel(null)).toThrow(TypeError);
    expect(() => buildUnitViewModel({ id: "unit-3" })).toThrow(TypeError);
  });
});

describe("buildHpViewModel", () => {
  test("shows a card's entry HP as lowered, before and after it enters play", () => {
    const card = buildCardViewModel({ cardId: 1, name: "Conduit", type: "unit", maxHp: 8, entryHp: 2 });
    expect(card.entryHp).toBe(2);
    expect(buildHpViewModel(card)).toEqual({ value: 2, maxHp: 8, lowered: true, copyKey: "hpEntry", title: "2/8 HP" });

    const unit = buildUnitViewModel({ id: "conduit-1", currentHp: 2, card: { name: "Conduit", maxHp: 8, entryHp: 2 } });
    expect(buildHpViewModel(unit)).toEqual({ value: 2, maxHp: 8, lowered: true, copyKey: "hpCurrent", title: "2/8 HP" });
  });

  test("a deployed unit reads current HP rather than its entry HP", () => {
    const healed = buildUnitViewModel({ id: "conduit-1", currentHp: 8, card: { maxHp: 8, entryHp: 2 } });
    expect(buildHpViewModel(healed)).toEqual({ value: 8, maxHp: 8, lowered: false, copyKey: "hpCurrent", title: "8/8 HP" });
  });

  test("a card that enters at full HP keeps the max-HP stat", () => {
    expect(buildHpViewModel(buildCardViewModel({ name: "Full", maxHp: 5 }))).toEqual({
      value: 5,
      maxHp: 5,
      lowered: false,
      copyKey: "hpMax",
      title: null,
    });
  });

  test("a card without HP draws no number and rejects missing models", () => {
    expect(buildHpViewModel(buildCardViewModel({ name: "Skill", type: "skill" }))).toMatchObject({ value: null, lowered: false });
    expect(() => buildHpViewModel(null)).toThrow(TypeError);
  });
});

describe("buildCardViewModel", () => {
  test("flattens a readable hand card", () => {
    const model = buildCardViewModel({
      cardId: 10002,
      type: "skill",
      name: "Test Skill",
      cost: 3,
      effectiveCost: 2,
      maxHp: null,
      abilities: [],
      traits: {},
      affiliations: {},
      positions: {},
    });

    expect(model.cardId).toBe(10002);
    expect(model.type).toBe("skill");
    expect(model.effectiveCost).toBe(2);
    expect(model.printedTraits).toEqual([]);
    expect(model.affiliations).toEqual([]);
  });

  test("carries the deploy lines a standard card's printed positions resolve to", () => {
    const deployLines = ["frontline", "backline"];
    const model = buildCardViewModel({
      cardId: 10007,
      type: "unit",
      kind: "standard",
      name: "Test Multi Position",
      positions: {
        scout: { name: "Scout", line: "frontline" },
        light_bearer: { name: "Light Bearer", line: "backline" },
      },
      deployLines,
    });

    expect(model.deployLines).toEqual(["frontline", "backline"]);
    // The model copies the list rather than aliasing the payload's array.
    expect(model.deployLines).not.toBe(deployLines);
  });

  test("carries a landmark's backline deploy line with no printed positions", () => {
    const model = buildCardViewModel({
      cardId: 10008,
      type: "unit",
      kind: "landmark",
      name: "Test Landmark Unit",
      positions: {},
      deployLines: ["backline"],
    });

    expect(model.positions).toEqual({});
    expect(model.deployLines).toEqual(["backline"]);
  });

  test("defaults a missing deployLines to an empty array like the other list fields", () => {
    const model = buildCardViewModel({ cardId: 10009, name: "Bare", type: "unit" });

    expect(Array.isArray(model.deployLines)).toBe(true);
    expect(model.deployLines).toEqual([]);
    expect(model.requirements).toEqual([]);
    expect(model.effects).toEqual([]);
  });

  test("marks a hidden card view through its null card id", () => {
    const model = buildCardViewModel({});
    expect(model.cardId).toBeNull();
    expect(model.deployLines).toEqual([]);
  });

  test("rejects non-object views", () => {
    expect(() => buildCardViewModel(null)).toThrow(TypeError);
    expect(() => buildCardViewModel("card")).toThrow(TypeError);
  });
});

describe("buildHandCardViewModel", () => {
  test("keeps the hand index and hides cards without a card id", () => {
    const readable = buildHandCardViewModel({ id: "Card#7#1", cardId: 7, name: "Known" }, 2);
    const hidden = buildHandCardViewModel({}, 0);

    expect(readable).toMatchObject({ index: 2, isHidden: false, instanceId: "Card#7#1" });
    expect(hidden).toMatchObject({ index: 0, isHidden: true, instanceId: null });
  });

  test("tells two copies of one card apart by instance", () => {
    const first = buildHandCardViewModel({ id: "Card#14#127", cardId: 14 }, 2);
    const second = buildHandCardViewModel({ id: "Card#14#126", cardId: 14 }, 3);
    expect(first.card.cardId).toBe(second.card.cardId);
    expect(first.instanceId).not.toBe(second.instanceId);
  });

  test("rejects a readable card without its instance id", () => {
    expect(() => buildHandCardViewModel({ cardId: 7 }, 0)).toThrow("instance id");
    expect(() => buildHandCardViewModel({ id: "", cardId: 7 }, 0)).toThrow("instance id");
  });

  test("rejects invalid indexes", () => {
    expect(() => buildHandCardViewModel({ id: "Card#7#1", cardId: 7 }, -1)).toThrow(TypeError);
    expect(() => buildHandCardViewModel({ id: "Card#7#1", cardId: 7 }, 1.5)).toThrow(TypeError);
  });
});

describe("buildShinsuViewModel", () => {
  test("fills available, spent, and unavailable circles in order", () => {
    const model = buildShinsuViewModel({ normalAvailable: 2, normalSpent: 3, recharged: 1 });

    expect(model.normal).toEqual([
      "available",
      "available",
      "spent",
      "spent",
      "spent",
      ...Array(MAX_NORMAL_SHINSU - 5).fill("unavailable"),
    ]);
    expect(model.recharged).toEqual(["available", "spent"]);
    expect(model.normal).toHaveLength(MAX_NORMAL_SHINSU);
    expect(model.recharged).toHaveLength(MAX_RECHARGED_SHINSU);
  });

  test("clamps counters beyond the fixed circle counts", () => {
    const model = buildShinsuViewModel({ normalAvailable: 12, normalSpent: 0, recharged: 5 });

    expect(model.normal.every((state) => state === "available")).toBe(true);
    expect(model.recharged).toEqual(["available", "available"]);
  });
});

describe("buildRoundViewModel", () => {
  test("reports the round and whose turn it is", () => {
    const model = buildRoundViewModel({ round: 4, currentTurn: "Bob", you: { username: "Alice" } });

    expect(model).toEqual({ round: 4, normalShinsuCap: 4, currentTurn: "Bob", isYourTurn: false });
  });

  test("caps the normal shinsu at the maximum from round 10 on", () => {
    const model = buildRoundViewModel({ round: 13, currentTurn: "Bob", you: { username: "Alice" } });
    expect(model.normalShinsuCap).toBe(MAX_NORMAL_SHINSU);
  });

  test("marks your own turn", () => {
    const model = buildRoundViewModel({ round: 2, currentTurn: "Alice", you: { username: "Alice" } });
    expect(model.isYourTurn).toBe(true);
  });
});

describe("buildCombatSlotViewModel", () => {
  test("keeps the position code", () => {
    const model = buildCombatSlotViewModel({ combatSlots: { scout: { available: true } } }, "scout");

    expect(model.code).toBe("scout");
    expect(model.used).toBe(false);
  });

  test("marks a consumed slot as used", () => {
    const model = buildCombatSlotViewModel({ combatSlots: { scout: { available: false } } }, "scout");

    expect(model.used).toBe(true);
  });

  test("treats a slot missing from the state as available", () => {
    const model = buildCombatSlotViewModel({ combatSlots: {} }, "scout");

    expect(model.used).toBe(false);
  });

  test("treats missing combat slot state as available", () => {
    const model = buildCombatSlotViewModel({}, "scout");

    expect(model.used).toBe(false);
  });

  test("rejects a missing player state", () => {
    expect(() => buildCombatSlotViewModel(null, "scout")).toThrow(TypeError);
  });

  test("rejects an empty position code", () => {
    expect(() => buildCombatSlotViewModel({ combatSlots: {} }, "")).toThrow(TypeError);
  });
});

describe("buildShinheuhSlotViewModel", () => {
  test("only a live slot counts as a slot", () => {
    // the wire always carries the field, and the shape it starts every seat in
    // is the one `revokeShinheuhSlot` leaves when no Anima stands on the board
    // and the one `resetShinheuhSlot` clears a spent slot back to: no slot,
    // never a spent one
    expect(buildShinheuhSlotViewModel({ shinheuhSlot: { available: false, used: false } })).toBeNull();
    expect(buildShinheuhSlotViewModel({ shinheuhSlot: null })).toBeNull();
    expect(buildShinheuhSlotViewModel({})).toBeNull();
    expect(buildShinheuhSlotViewModel(undefined)).toBeNull();
  });

  test("a granted slot is unspent and a consumed one is spent", () => {
    expect(buildShinheuhSlotViewModel({ shinheuhSlot: { available: true, used: false } })).toEqual({ used: false });
    expect(buildShinheuhSlotViewModel({ shinheuhSlot: { available: false, used: true } })).toEqual({ used: true });
  });
});

describe("buildFireChargeViewModel", () => {
  const stateWith = (overrides = {}) => ({
    currentTurn: "Alice",
    you: {
      username: "Alice",
      fireCharges: 2,
      field: { frontline: [], backline: [] },
      ...overrides,
    },
  });

  const hwayeomsaUnit = {
    id: "unit-h",
    card: { name: "Yeon Yihwa", attributes: { hwayeomsa: { name: "Hwayeomsa" } } },
  };

  test("counts charges and allows generation with your hwayeomsa unit on your turn", () => {
    const state = stateWith({ field: { frontline: [hwayeomsaUnit], backline: [] } });

    expect(buildFireChargeViewModel(state)).toEqual({ charges: 2, canGenerate: true });
  });

  test("denies generation when it is not your turn", () => {
    const state = stateWith({ field: { frontline: [hwayeomsaUnit], backline: [] } });
    state.currentTurn = "Bob";

    expect(buildFireChargeViewModel(state).canGenerate).toBe(false);
  });

  test("denies generation without a hwayeomsa unit on the field", () => {
    const state = stateWith({
      field: {
        frontline: [{ id: "unit-x", card: { name: "Scout", attributes: { anima: { name: "Anima" } } } }],
        backline: [],
      },
    });

    expect(buildFireChargeViewModel(state)).toEqual({ charges: 2, canGenerate: false });
  });

  test("defaults charges to zero and tolerates a missing seat", () => {
    expect(buildFireChargeViewModel({ currentTurn: "Alice" })).toEqual({ charges: 0, canGenerate: false });
  });
});

describe("buildGameOverViewModel", () => {
  test("declares victory for the winning player", () => {
    expect(buildGameOverViewModel({ winner: "Alice", reason: "deck exhausted" }, "Alice")).toEqual({
      headline: "Victory",
      detail: "Alice wins: deck exhausted",
      winner: "Alice",
      reason: "deck exhausted",
      playAgain: false,
    });
  });

  test("declares defeat for the losing player", () => {
    expect(buildGameOverViewModel({ winner: "Bob", reason: "deck exhausted" }, "Alice")).toEqual({
      headline: "Defeat",
      detail: "Bob wins: deck exhausted",
      winner: "Bob",
      reason: "deck exhausted",
      playAgain: false,
    });
  });

  test("offers another game only when the result says the room does", () => {
    const result = { winner: "Bob", reason: "deck exhausted" };
    expect(buildGameOverViewModel({ ...result, playAgain: true }, "Alice").playAgain).toBe(true);
    expect(buildGameOverViewModel({ ...result, playAgain: false }, "Alice").playAgain).toBe(false);
    expect(buildGameOverViewModel({ ...result, playAgain: "yes" }, "Alice").playAgain).toBe(false);
  });

  test("is null while the game runs", () => {
    expect(buildGameOverViewModel(null, "Alice")).toBeNull();
  });
});
