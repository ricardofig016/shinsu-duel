import { matchPlacementSlot, replacesFieldUnit } from "../../game/placement.js";

/**
 * The board's placement slots come from the placement registry the positions
 * route serves beside the position catalog, and the rule that decides which
 * slot a dragged card reveals is the card's resolved `deployLines` against the
 * slot's `lines`. The wiring that mounts the slots is pinned in
 * `pages/game/board-render.test.js` and verified in the browser.
 */

/** A registry slot in the shape the positions route serves. */
const slot = (code, kind, line) => ({
  code,
  kind,
  lines: [line],
  name: code,
  iconPath: `/assets/icons/positions/${code}.png`,
});

/** The placement registry, per line, in the shape the payload carries. */
const PLACEMENT = {
  frontline: [
    slot("fisherman", "standard", "frontline"),
    slot("scout", "standard", "frontline"),
    slot("wave-controller", "standard", "frontline"),
    slot("shinheuh", "shinheuh", "frontline"),
  ],
  backline: [
    slot("spear-bearer", "standard", "backline"),
    slot("light-bearer", "standard", "backline"),
    slot("shinheuh", "shinheuh", "backline"),
    slot("landmark", "landmark", "backline"),
  ],
};

/** The slots a card reveals, applied the way the board's reveal applies it. */
const revealed = (card, placement = PLACEMENT) =>
  Object.entries(placement).flatMap(([line, slots]) =>
    slots
      .filter((candidate) => matchPlacementSlot(card, candidate))
      .map((candidate) => `${line}:${candidate.kind}:${candidate.code}`)
  );

/** The reveal as it read before the registry: the card's own printed positions. */
const printed = (card) => {
  const codes = Object.keys(card.positions ?? {});
  return Object.entries(PLACEMENT).flatMap(([line, slots]) =>
    slots
      .filter((candidate) => codes.includes(candidate.code))
      .map((candidate) => `${line}:${candidate.kind}:${candidate.code}`)
  );
};

const STANDARD_CARD = { kind: "standard", positions: { fisherman: {}, scout: {} }, deployLines: ["frontline"] };
const LANDMARK_CARD = { kind: "landmark", positions: {}, deployLines: ["backline"] };
const SHINHEUH_CARD = { kind: "shinheuh", line: "frontline", positions: {}, deployLines: ["frontline"] };

describe("matchPlacementSlot", () => {
  test("deployLines selects exactly the slots whose lines it reaches", () => {
    expect(revealed(SHINHEUH_CARD)).toEqual(["frontline:shinheuh:shinheuh"]);
    expect(revealed({ ...SHINHEUH_CARD, deployLines: ["backline"] })).toEqual(["backline:shinheuh:shinheuh"]);
    // a card that reaches both lines reaches each line's own slot
    expect(
      revealed({
        kind: "standard",
        positions: { fisherman: {}, "spear-bearer": {} },
        deployLines: ["frontline", "backline"],
      })
    ).toEqual(["frontline:standard:fisherman", "backline:standard:spear-bearer"]);
  });

  test("a standard card still reveals only the positions it prints", () => {
    expect(revealed(STANDARD_CARD)).toEqual(["frontline:standard:fisherman", "frontline:standard:scout"]);
    // the wave-controller sits on the frontline the card can reach, and the card
    // does not print it
    expect(revealed(STANDARD_CARD)).not.toContain("frontline:standard:wave-controller");
    expect(revealed({ kind: "standard", positions: { scout: {} }, deployLines: ["frontline"] })).toEqual([
      "frontline:standard:scout",
    ]);
  });

  test("a landmark card reveals the landmark slot", () => {
    expect(revealed(LANDMARK_CARD)).toEqual(["backline:landmark:landmark"]);
  });

  test("a conduit card reveals the conduit slot, and no other card does", () => {
    const withConduit = {
      ...PLACEMENT,
      backline: [...PLACEMENT.backline, slot("conduit", "conduit", "backline")],
    };
    expect(revealed({ kind: "conduit", deployLines: ["backline"] }, withConduit)).toEqual(["backline:conduit:conduit"]);
    for (const card of [STANDARD_CARD, LANDMARK_CARD, SHINHEUH_CARD]) {
      expect(revealed(card, withConduit)).not.toContain("backline:conduit:conduit");
    }
  });

  test("a reveal reverted to the card's printed positions misses the landmark and the shinheuh", () => {
    // for a standard unit the printed positions are the same answer
    expect(printed(STANDARD_CARD)).toEqual(revealed(STANDARD_CARD));
    // for a landmark or a shinheuh they are no answer at all
    expect(printed(LANDMARK_CARD)).toEqual([]);
    expect(revealed(LANDMARK_CARD)).toEqual(["backline:landmark:landmark"]);
    expect(printed(SHINHEUH_CARD)).toEqual([]);
    expect(revealed(SHINHEUH_CARD)).toEqual(["frontline:shinheuh:shinheuh"]);
  });
});

describe("replacesFieldUnit", () => {
  test("a landmark on the field marks the landmark slot as replacing it", () => {
    const landmarkSlot = PLACEMENT.backline.find((candidate) => candidate.kind === "landmark");
    const shinheuhSlot = PLACEMENT.frontline.find((candidate) => candidate.kind === "shinheuh");
    expect(replacesFieldUnit(landmarkSlot, [{ card: { kind: "landmark" } }])).toBe(true);
    expect(replacesFieldUnit(landmarkSlot, [])).toBe(false);
    expect(replacesFieldUnit(landmarkSlot, [{ card: { kind: "shinheuh" } }])).toBe(false);
    expect(replacesFieldUnit(shinheuhSlot, [{ card: { kind: "landmark" } }])).toBe(false);
  });
});
