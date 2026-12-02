import { assertImplementsRoster } from "../rosterContract.js";
import { BOTS, DECK_METHODS } from "../../../public/game/bots.js";
import { createPlaystyleRegistry } from "../playstyleRegistry.js";
import { createDeckMethodRegistry } from "../deckMethodRegistry.js";

describe("assertImplementsRoster", () => {
  test("accepts the same ids in any order", () => {
    expect(() => assertImplementsRoster("playstyle", ["b", "a"], ["a", "b"])).not.toThrow();
  });

  test("names a roster id without an implementation", () => {
    expect(() => assertImplementsRoster("playstyle", ["a"], ["a", "b"])).toThrow(
      'Bot playstyle registry does not match the roster: no implementation for "b".',
    );
  });

  test("names an implementation the roster does not list", () => {
    expect(() => assertImplementsRoster("deck method", ["a", "c"], ["a"])).toThrow(
      'Bot deck method registry does not match the roster: not in the roster: "c".',
    );
  });

  test("names both directions of a mismatch at once", () => {
    expect(() => assertImplementsRoster("playstyle", ["c"], ["a", "b"])).toThrow(
      'no implementation for "a", "b"; not in the roster: "c".',
    );
  });
});

describe("shipped registries", () => {
  test("implement exactly the roster's bots", () => {
    expect(createPlaystyleRegistry().names().sort()).toEqual(BOTS.map((bot) => bot.id).sort());
  });

  test("implement exactly the roster's deck methods", () => {
    expect(createDeckMethodRegistry().names().sort()).toEqual(DECK_METHODS.map((method) => method.id).sort());
  });
});
