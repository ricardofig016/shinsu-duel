import { BOTS, DECK_METHODS, getBot } from "../../game/bots.js";

describe("bot roster", () => {
  test.each([
    ["bots", BOTS, ["id", "name", "blurb"]],
    ["deck methods", DECK_METHODS, ["id", "label"]],
  ])("every %s entry has unique id and non-empty fields", (_kind, entries, fields) => {
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(entries.length);
    for (const entry of entries) {
      expect(Object.keys(entry).sort()).toEqual([...fields].sort());
      for (const field of fields) {
        expect(typeof entry[field]).toBe("string");
        expect(entry[field].trim()).not.toBe("");
      }
    }
  });

  test("is frozen down to each entry", () => {
    for (const list of [BOTS, DECK_METHODS]) {
      expect(Object.isFrozen(list)).toBe(true);
      for (const entry of list) expect(Object.isFrozen(entry)).toBe(true);
    }
  });

  test("resolves a bot by id", () => {
    expect(getBot("drunk")).toBe(BOTS.find((bot) => bot.id === "drunk"));
  });

  test.each([["easy"], [undefined], [""]])("throws for unknown bot id %p", (id) => {
    expect(() => getBot(id)).toThrow(`Unknown bot: "${id}"`);
  });
});
