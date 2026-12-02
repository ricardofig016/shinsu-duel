import { normalizeList } from "../lib/compile-normalize.js";

describe("compile-normalize vocabulary helpers", () => {
  test("normalizeList maps each array element or a single value", () => {
    const upper = (s) => s.toUpperCase();
    expect(normalizeList("a", upper)).toBe("A");
    expect(normalizeList(["a", "b"], upper)).toEqual(["A", "B"]);
  });
});
