import { createNetHarness } from "./harness.js";
import { RANKS } from "../../ranks.js";

/**
 * Contract test for the tooltip glossary route: the frontend's only source of
 * tooltip copy outside the card views. Booted through the real express app so
 * routing, composition, and status behave exactly as in the browser. Prose
 * fields carry compiled display segments (see docs/COMPILED_CARD_DSL.md); the
 * frontend renders or projects them, never re-parsing authored text.
 */

const prose = { segments: expect.any(Array) };

describe("GET /glossary: the client tooltip copy contract", () => {
  let harness;

  beforeAll(async () => {
    harness = await createNetHarness();
  });

  afterAll(async () => {
    await harness.close();
  });

  test("serves every section and entry the frontend consumes", async () => {
    const response = await fetch(`${harness.baseUrl}/glossary/`);
    expect(response.ok).toBe(true);
    const glossary = await response.json();

    for (const code of ["unit", "skill", "equipment"]) {
      expect(glossary.types[code]).toEqual(
        expect.objectContaining({ name: expect.any(String), description: prose })
      );
    }
    for (const code of ["standard", "shinheuh", "landmark", "conduit"]) {
      expect(glossary.kinds[code]).toEqual(
        expect.objectContaining({ name: expect.any(String), description: prose })
      );
    }
    for (const code of ["passives", "evolve", "ignition", "requirements"]) {
      expect(glossary.concepts[code]).toEqual(
        expect.objectContaining({ name: expect.any(String), description: prose })
      );
    }
    for (const code of ["shinsu", "deck", "ability", "bearer", "fire-charge"]) {
      expect(glossary.terms[code]).toEqual(
        expect.objectContaining({ name: expect.any(String), description: prose })
      );
    }
    for (const code of [
      "deploy", "death", "summon", "round-start", "round-end",
      "evolve", "ignite", "activation",
    ]) {
      expect(glossary.triggers[code]).toEqual(
        expect.objectContaining({ name: expect.any(String), description: prose })
      );
    }
    for (const code of [
      "quick", "free", "unreachable", "charge", "cleanse", "compress",
      "disarm", "discard", "extinguish", "light-up", "reclaim", "silence",
      "steal", "spend",
    ]) {
      expect(glossary.keywords[code]).toEqual(
        expect.objectContaining({ name: expect.any(String), description: prose })
      );
    }
    expect(glossary.keywords.ally).toBeUndefined();
    expect(glossary.keywords.enemy).toBeUndefined();
    for (const code of [
      "shinsuCard",
      "shinsuBoard",
      "rechargedShinsu",
      "hpCurrent",
      "hpMax",
      "hpEntry",
      "lighthouses",
      "fireCharges",
      "deck",
      "round",
    ]) {
      expect(glossary.hud[code]).toBeTruthy();
    }
    expect(glossary.hud.shinsuCard.texts).toEqual([prose]);
    // The deck count is a render value now, not a `{count}` placeholder: the
    // served copy carries the value slot and the client fills it per viewer.
    expect(glossary.hud.deck.texts).toEqual([
      { segments: expect.arrayContaining([{ type: "value", ref: "count", text: "x" }]) },
    ]);
    expect(glossary.hud.deck.textTemplate).toBeUndefined();
    expect(glossary.hud.lighthouses.description.segments.length).toBeGreaterThan(0);
    expect(typeof glossary.hud.chosenSuffix).toBe("string");
    for (const code of ["frontline", "backline"]) {
      expect(glossary.lines[code].label).toBeTruthy();
    }
  });

  test("links Fire Core and the Incinerate series in Fire Charge copy", async () => {
    const response = await fetch(`${harness.baseUrl}/glossary/`);
    expect(response.ok).toBe(true);
    const { hud, terms } = await response.json();

    expect(hud.fireCharges.texts[0].segments).toEqual(expect.arrayContaining([
      { type: "card", ref: "fire_core", text: "Fire Core" },
      { type: "series", ref: "incinerate", text: "Incinerate" },
    ]));
    expect(terms["fire-charge"].description.segments).toContainEqual(
      { type: "series", ref: "incinerate", text: "Incinerates" }
    );
  });

  test("serves guide tooltip titles without changing attribute names", async () => {
    const response = await fetch(`${harness.baseUrl}/attributes/`);
    expect(response.ok).toBe(true);
    const attributes = await response.json();

    expect(attributes["silver-dwarf"]).toMatchObject({ name: "Silver Dwarf", title: "Guide - Silver Dwarf" });
    expect(attributes["red-witch"]).toMatchObject({ name: "Red Witch", title: "Guide - Red Witch" });
    expect(attributes.hwayeomsa.title).toBe("Hwayeomsa");
  });

  test("composes rank entries from the canonical rank catalog", async () => {
    const response = await fetch(`${harness.baseUrl}/glossary/`);
    const { ranks } = await response.json();

    expect(ranks.title).toEqual(prose);
    expect(ranks.concept).toEqual(expect.any(Array));
    expect(ranks.list.map((rank) => rank.code)).toEqual(Object.keys(RANKS));
    for (const rank of ranks.list) {
      expect(rank.name).toBe(RANKS[rank.code].name);
      expect(rank.minCost).toBe(RANKS[rank.code].minCost);
      expect(rank.maxCost).toBe(RANKS[rank.code].maxCost);
      expect(rank.description).toEqual(prose);
    }
  });
});
