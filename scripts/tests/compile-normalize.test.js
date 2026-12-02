import { normalizeKeyword, normalizeList } from "../lib/compile-normalize.js";

describe("compile-normalize vocabulary helpers", () => {
  test("normalizeKeyword maps strings and { code, raw } objects to code form", () => {
    expect(normalizeKeyword("Jeonsul Baang")).toEqual({ code: "jeonsul-baang" });
    expect(normalizeKeyword({ code: "Jeonsul Baang", raw: "i am a Jeonsul Baang" }))
      .toEqual({ code: "jeonsul-baang", raw: "i am a Jeonsul Baang" });
  });

  test("normalizeKeyword rejects empty strings and invalid shapes", () => {
    expect(() => normalizeKeyword("   ")).toThrow("empty keyword");
    expect(() => normalizeKeyword({ raw: "no code" })).toThrow("expected a string or { code, raw }");
    expect(() => normalizeKeyword(42)).toThrow("expected a string or { code, raw }");
  });

  test("normalizeList maps each array element or a single value", () => {
    const upper = (s) => s.toUpperCase();
    expect(normalizeList("a", upper)).toBe("A");
    expect(normalizeList(["a", "b"], upper)).toEqual(["A", "B"]);
  });
});
