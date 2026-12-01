import { decisionAnswers, firstOpenAnswer } from "../../playstyles/decisions.js";
import { moveKey } from "../../turnOptions.js";

const decision = (overrides = {}) => ({
  decisionId: "d1",
  candidates: [{ id: "a" }, { id: "b" }, { id: "c" }],
  minChoices: 1,
  maxChoices: 2,
  lockedIds: [],
  ...overrides,
});

const choicesOf = (answers) => [...answers].map((answer) => answer.choices);

describe("decisionAnswers", () => {
  test("lists every answer from the minimum count up, combinations in candidate order", () => {
    expect(choicesOf(decisionAnswers(decision()))).toEqual([
      ["a"], ["b"], ["c"],
      ["a", "b"], ["a", "c"], ["b", "c"],
    ]);
  });

  test("never offers a locked candidate", () => {
    expect(choicesOf(decisionAnswers(decision({ lockedIds: ["b"], maxChoices: 1 })))).toEqual([["a"], ["c"]]);
  });

  test("a pool smaller than the minimum yields the whole pool once", () => {
    expect(choicesOf(decisionAnswers(decision({ candidates: [{ id: "a" }], minChoices: 2, maxChoices: 2 })))).toEqual([["a"]]);
  });

  test("an empty pool yields the empty answer once", () => {
    expect(choicesOf(decisionAnswers(decision({ candidates: [], minChoices: 0, maxChoices: 0 })))).toEqual([[]]);
  });
});

describe("firstOpenAnswer", () => {
  test("skips attempted answers, matching them regardless of choice order", () => {
    const excluded = new Set([moveKey({ decisionId: "d1", choices: ["a"] })]);
    expect(firstOpenAnswer(decision({ maxChoices: 1 }), excluded)).toEqual({ decisionId: "d1", choices: ["b"] });

    const reordered = new Set([moveKey({ decisionId: "d1", choices: ["b", "a"] })]);
    const open = firstOpenAnswer(decision({ minChoices: 2, maxChoices: 2 }), reordered);
    expect(open).toEqual({ decisionId: "d1", choices: ["a", "c"] });
  });

  test("returns null once every answer was attempted", () => {
    const d = decision({ maxChoices: 1 });
    const excluded = new Set(choicesOf(decisionAnswers(d)).map((choices) => moveKey({ decisionId: "d1", choices })));
    expect(firstOpenAnswer(d, excluded)).toBeNull();
  });
});
