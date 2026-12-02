import { compileCard } from "../lib/compile-card.js";

describe("compile-card compileCard", () => {
  test("compiles a unit with keywords, deckConstraints, and normalized positions", () => {
    const card = compileCard({
      type: "unit",
      name: "Test Unit",
      series: "Thorn Fragment",
      cost: 2,
      hp: 5,
      rank: "regular",
      positions: ["Wave Controller"],
      traits: ["Strong 2"],
      attributes: ["Hwayeomsa"],
      affiliations: ["Team Baam"],
      abilities: [{ type: "deal_damage", amount: 1, target: { side: "enemy" } }],
      passives: [],
      keywords: ["Jeonsul Baang"],
      deckConstraints: [{ type: "unreachable", raw: "i am Unreachable" }],
    }, []);

    expect(card.type).toBe("unit");
    expect(card.series).toBe("thorn-fragment");
    expect(card.keywords).toEqual([{ code: "jeonsul-baang" }]);
    expect(card.deckConstraints).toEqual([{ type: "unreachable", text: ["i am Unreachable"] }]);
    expect(card.positions).toEqual(["wave-controller"]);
    expect(card.attributes).toEqual(["hwayeomsa"]);
    expect(card.abilities[0].type).toBe("deal_damage");
  });
});
