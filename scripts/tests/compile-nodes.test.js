import dslCatalog from "../../schemas/dsl-catalog.json" with { type: "json" };

import { compileNode, normalizeEffectObject } from "../lib/compile-nodes.js";

describe("compile-nodes normalizeEffectObject", () => {
  test("normalizeEffectObject normalizes code-bearing fields and recurses", () => {
    const normalized = normalizeEffectObject(
      {
        type: "deal_damage",
        position: "Wave Controller",
        condition: "Burned",
        trait: "Strong",
        steps: [
          { type: "heal", affiliation: ["Team Chang", "Fug"], rank: ["Regular", "Ranker"] },
        ],
      },
      "card.effects[0]"
    );

    expect(normalized.position).toBe("wave-controller");
    expect(normalized.condition).toBe("burned");
    expect(normalized.trait).toBe("strong");
    expect(normalized.steps[0].affiliation).toEqual(["team-chang", "fug"]);
    expect(normalized.steps[0].rank).toEqual(["regular", "ranker"]);
  });

  test("normalizeEffectObject rejects non-object nodes with a context path", () => {
    expect(() => normalizeEffectObject("deal 3", "card.effects[0]"))
      .toThrow("card.effects[0]: expected an object");
  });

  test("normalizeEffectObject normalizes kind and line filter fields", () => {
    const normalized = normalizeEffectObject(
      {
        type: "conditional",
        if: { type: "has_unit", target: { side: "ally", kind: "Shinheuh", line: "Frontline" } },
      },
      "card.passives[0]"
    );

    expect(normalized.if.target.kind).toBe("shinheuh");
    expect(normalized.if.target.line).toBe("frontline");
  });

  test("normalizeEffectObject leaves a single concrete position filter unchanged", () => {
    const normalized = normalizeEffectObject(
      { type: "deal_damage", target: { side: "enemy", position: "wave controller" } },
      "card.effects[0]"
    );

    expect(normalized.target.position).toBe("wave-controller");
  });

  test("normalizeEffectObject normalizes traitNot and preserves lowest_hp", () => {
    const normalized = normalizeEffectObject(
      { type: "grant_trait", trait: "immune", target: { side: "ally", traitNot: "Immune", lowest_hp: true } },
      "card.passives[0]"
    );

    expect(normalized.target.traitNot).toBe("immune");
    expect(normalized.target.lowest_hp).toBe(true);
  });

  test("normalizeEffectObject passes a structured disarm `to` object through unchanged", () => {
    const normalized = normalizeEffectObject(
      { type: "disarm", target: { side: "enemy" }, to: { zone: "discard", owner: "you" } },
      "card.effects[0]"
    );

    expect(normalized.to).toEqual({ zone: "discard", owner: "you" });
  });

  test("normalizeEffectObject normalizes a card target series code", () => {
    const normalized = normalizeEffectObject(
      { type: "create_card", card: { type: "equipment", series: "Thorn Fragment" } },
      "card.abilities[0]"
    );

    expect(normalized.card.series).toBe("thorn-fragment");
  });

  test("normalizeEffectObject recurses into sequence `targets` and passes link/count through", () => {
    const normalized = normalizeEffectObject(
      {
        type: "sequence",
        targets: { side: "enemy", count: 3, rank: ["Regular", "Ranker"] },
        steps: [
          { type: "deal_damage", amount: 2, target: { link: "sequence" } },
          { type: "give_condition", condition: "burned", target: { link: "sequence", count: 1 } },
        ],
      },
      "card.effects[0]"
    );

    expect(normalized.targets).toEqual({ side: "enemy", count: 3, rank: ["regular", "ranker"] });
    expect(normalized.steps[0].target).toEqual({ link: "sequence" });
    expect(normalized.steps[1].target).toEqual({ link: "sequence", count: 1 });
  });
});

describe("compile-nodes structured-node validation", () => {
  test("compileNode rejects a missing/empty type", () => {
    expect(() => compileNode({ amount: 1 }, "card.effects[0]"))
      .toThrow('card.effects[0]: missing non-empty "type"');
    expect(() => compileNode("not an object", "card.effects[0]"))
      .toThrow("card.effects[0]: expected a structured effect object");
  });

  test("compileNode accepts and normalizes a valid structured node", () => {
    const node = compileNode({ type: "deal_damage", amount: 2, target: { side: "enemy" } }, "card.effects[0]");
    expect(node.type).toBe("deal_damage");
    expect(node.target).toEqual({ side: "enemy" });
  });

  test("compileNode accepts and passes through a triggers array", () => {
    const node = compileNode(
      { type: "deal_damage", amount: 1, target: { side: "enemy" }, triggers: [{ type: "round_start" }, { type: "activation" }] },
      "card.passives[0]"
    );
    expect(node.triggers).toEqual([{ type: "round_start" }, { type: "activation" }]);
  });

  test("compileNode rejects an unknown trigger type inside a triggers array", () => {
    expect(() => compileNode(
      { type: "deal_damage", amount: 1, triggers: [{ type: "round_start" }, { type: "bogus" }] },
      "card.passives[0]"
    )).toThrow('card.passives[0].triggers[1]: unknown trigger type "bogus"');
  });

  test("compileNode rejects a non-array triggers field", () => {
    expect(() => compileNode(
      { type: "deal_damage", amount: 1, triggers: { type: "round_start" } },
      "card.passives[0]"
    )).toThrow("card.passives[0].triggers: expected an array");
  });

  test("compileNode rejects an unknown node type at its own source path", () => {
    expect(() => compileNode({ type: "banana", raw: " peel " }, "card.effects[0]"))
      .toThrow('card.effects[0]: unknown node type "banana"');
  });

  test("compileNode rejects unknown node types nested in sequence steps", () => {
    expect(() => compileNode(
      { type: "sequence", steps: [{ type: "deal_damage", amount: 1 }, { type: "banana", raw: "x" }] },
      "card.effects[0]"
    )).toThrow('card.effects[0].steps[1]: unknown node type "banana"');
  });

  test("compileNode rejects unknown node types in nested single-node fields", () => {
    for (const key of ["effect", "ability", "then", "otherwise"]) {
      expect(() => compileNode(
        { type: "spend_shinsu", amount: 1, [key]: { type: "banana", raw: "x" } },
        "card.effects[0]"
      )).toThrow(`card.effects[0].${key}: unknown node type "banana"`);
    }
  });

  test("compileNode rejects an unknown trigger type on a passive entry", () => {
    expect(() => compileNode(
      { type: "deal_damage", amount: 1, target: { side: "enemy" }, trigger: { type: "banana" } },
      "card.passives[0]"
    )).toThrow('card.passives[0].trigger: unknown trigger type "banana"');
  });

  test("compileNode keeps a side target only on triggers that use it", () => {
    expect(compileNode(
      { type: "deal_damage", amount: 1, target: { side: "enemy" }, trigger: { type: "kill", target: { side: "enemy" } } },
      "card.passives[0]"
    ).trigger.target).toEqual({ side: "enemy" });

    expect(() => compileNode(
      { type: "deal_damage", amount: 1, target: { side: "enemy" }, triggers: [{ type: "round_start", target: { side: "enemy" } }] },
      "card.passives[0]"
    )).toThrow('card.passives[0].triggers[0].target: trigger type "round_start" does not accept a target');
  });

  test("compileNode rejects an unknown predicate type on a conditional", () => {
    expect(() => compileNode(
      { type: "conditional", if: { type: "banana" }, then: { type: "noop" } },
      "card.passives[0]"
    )).toThrow('card.passives[0].if: unknown predicate type "banana"');
  });

  test("compileNode accepts every catalog node type", () => {
    const catalogTypes = [
      ...dslCatalog.structural,
      ...dslCatalog.markers,
      ...dslCatalog.effects,
      ...dslCatalog.modifiers,
      ...dslCatalog.rules,
    ];
    expect(catalogTypes.length).toBeGreaterThan(0);
    for (const type of catalogTypes) {
      expect(() => compileNode({ type, raw: "test" }, "card.effects[0]"))
        .not.toThrow();
    }
  });

  test("structural and marker types compile without needing a registered handler", () => {
    for (const type of [...dslCatalog.structural, ...dslCatalog.markers]) {
      const node = compileNode({ type, raw: "test" }, "card.effects[0]");
      expect(node.type).toBe(type);
    }
  });
});
