import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCombatSlotViewModel, buildHandCardViewModel, buildShinheuhSlotViewModel } from "../../../game/viewModels.js";
import { buildPositionTooltipEntries } from "../../../utils/tooltip-entries.js";
import { clearDragged, draggedHandIndex, setDragged } from "../../../pages/game/board/dragRecord.js";

/**
 * The board's render contract.
 *
 * Every snapshot is the whole board, and the board used to rebuild every card
 * for it: measured across a turn change, the hand was painted half-built (its
 * card count dipped below the real hand five times), the deck stack was
 * re-created 20 cards per side per update, and roughly 270 tooltips were
 * mounted per update. A turn change delivers several snapshots in a row, so the
 * screen flashed. The board modules are DOM code without a harness, so the two
 * rules that keep that from happening are pinned here.
 *
 * The board modules import browser-absolute paths, so the renderers under test
 * are evaluated from their own source against stand-in elements rather than
 * restated here; the placement rule they apply is a pure module with its own
 * suite (`tests/game/placement.test.js`), and the wiring that mounts the slots
 * is verified in the browser.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (file) => fs.readFileSync(path.join(root, "public/pages/game", file), "utf-8");

/** Which file owns each renderer whose body a test reads. */
const OWNERS = {
  render: "script.js",
  renderCombatSlots: "board/combatSlots.js",
  renderDecks: "board/decks.js",
  renderFields: "board/fields.js",
  renderHands: "board/hands.js",
  prepareBoard: "board/placementSlots.js",
  beginCardDrag: "board/drag.js",
};

/** The body of one renderer, from its declaration to its closing brace. */
const rendererBody = (name) => {
  const source = read(OWNERS[name]);
  const start = source.indexOf(`const ${name} = `);
  const end = source.indexOf("\n};", start);
  if (start < 0 || end < 0) throw new Error(`renderer ${name} not found`);
  return source.slice(start, end);
};

/**
 * A board module's declarations without its imports and export keywords, so it
 * evaluates inside a function that is handed the imports it names.
 */
const stripModule = (source) =>
  source
    .replace(/\r\n/g, "\n")
    .replace(/^import[\s\S]*?from "[^"]+";\n/gm, "")
    .replace(/^export /gm, "");

const moduleBody = (file) => stripModule(read(file));

const MOUNTED = moduleBody("board/mounted.js");

/**
 * A stand-in element. The registry work needs children, a class list, and a
 * style and dataset bag. This is everything `appendChild`, `remove`,
 * `orderChildren` and `dropUnwanted` touch, and nothing a browser adds.
 */
const fakeElement = () => {
  const classes = new Set();
  const element = {
    children: [],
    dataset: {},
    style: {},
    parent: null,
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      contains: (name) => classes.has(name),
      toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
    },
    appendChild(child) {
      if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
      child.parent = element;
      element.children.push(child);
      return child;
    },
    remove() {
      if (!element.parent) return;
      element.parent.children.splice(element.parent.children.indexOf(element), 1);
      element.parent = null;
    },
  };
  return element;
};

/** The five position codes a seat's `combatSlotCodes` carries. */
const POSITION_CODES = ["fisherman", "spear-bearer", "scout", "light-bearer", "wave-controller"];

/**
 * One seat's wire state: the five position slots plus the Shinheuh flags under
 * test. `undefined` leaves the field off the payload, which is how the
 * opponent's view reads until the server ships the field there too.
 */
const seat = (shinheuhSlot) => ({
  combatSlotCodes: POSITION_CODES,
  combatSlots: Object.fromEntries(POSITION_CODES.map((code) => [code, { available: true }])),
  ...(shinheuhSlot === undefined ? {} : { shinheuhSlot }),
});

const NO_SLOT = seat(undefined);
const GRANTED = { available: true, used: false };
const SPENT = { available: false, used: true };

const SHINHEUH_ICON = "/assets/icons/positions/shinheuh.png";

// The slot's copy is server-owned, so the payload's fields are sentinels: a
// title or a body authored in the page would fail the tooltip test.
const GLOSSARY = {
  kinds: { shinheuh: { name: "Payload name", description: "Payload description." } },
};

/**
 * The board's `renderCombatSlots` mounted against the stand-ins, reading the
 * real view builders and recording every `addTooltip` call.
 */
const combatSlots = (glossary = GLOSSARY) => {
  const containers = { you: fakeElement(), opponent: fakeElement() };
  const tooltips = [];
  const document = {
    createElement: () => fakeElement(),
    querySelector: (selector) => containers[selector.startsWith("#you-container .") ? "you" : "opponent"],
  };
  const renderCombatSlots = new Function(
    "document",
    "addTooltip",
    "buildCombatSlotViewModel",
    "buildShinheuhSlotViewModel",
    "buildPositionTooltipEntries",
    `${MOUNTED}\n${moduleBody("board/combatSlots.js")}\nreturn renderCombatSlots;`
  )(
    document,
    (hoverContainer, title, texts, iconPath) => {
      tooltips.push({ hoverContainer, title, texts, iconPath });
      return Promise.resolve();
    },
    buildCombatSlotViewModel,
    buildShinheuhSlotViewModel,
    buildPositionTooltipEntries
  );
  return {
    containers,
    tooltips,
    render: (state) => renderCombatSlots(state, {}, glossary),
    codes: (player) => containers[player].children.map((child) => child.dataset.positionCode),
  };
};

const RENDERERS = ["renderDecks", "renderFields", "renderHands", "renderCombatSlots"];

describe("evaluating a board module from source", () => {
  test("imports and export keywords are stripped from a CRLF checkout too", () => {
    const source = [
      'import { a } from "/x.js";',
      "import {",
      "  b,",
      '} from "./y.js";',
      "export const value = () => a + b;",
      "",
    ];
    for (const eol of ["\n", "\r\n"]) {
      const body = stripModule(source.join(eol));
      expect(body).not.toMatch(/\bimport\b|\bexport\b|\r/);
      expect(new Function("a", "b", `${body}\nreturn value;`)(1, 2)()).toBe(3);
    }
  });
});

describe("board rendering", () => {
  test.each(RENDERERS)("%s never empties its container", (name) => {
    // clearing the container is what made the hand blink through a half-built
    // state and re-mounted every tooltip in it
    expect(rendererBody(name)).not.toMatch(/innerHTML\s*=\s*""/);
  });

  test.each(RENDERERS)("%s reconciles the elements it mounted", (name) => {
    const body = rendererBody(name);
    expect(body).toContain("elementsOf(");
    expect(body).toContain("dropUnwanted(");
  });

  test("the deck stack costs no component mount", () => {
    expect(rendererBody("renderDecks")).not.toContain("loadComponent(");
  });

  test("a unit card is remounted only when what it shows changed", () => {
    expect(rendererBody("renderFields")).toMatch(/if \(mounted\.signature !== signature\)/);
  });

  test("a newly deployed card is attached before its component mounts tooltips", async () => {
    const line = fakeElement();
    const dropSlot = fakeElement();
    line.appendChild(dropSlot);
    const mounts = [];
    const renderFields = new Function(
      "document", "buildUnitViewModel", "loadComponent", "buildUseAbilityAction",
      `${MOUNTED}\n${moduleBody("board/fields.js")}\nreturn renderFields;`
    )(
      { createElement: fakeElement, querySelector: () => line },
      (unit) => unit,
      async (element, component) => {
        expect(component).toBe("unit-card-horizontal");
        expect(element.parent).toBe(line);
        mounts.push(element);
      },
      () => null
    );
    const state = { you: { field: { frontline: [{ id: "unit-1" }] } }, opponent: { field: {} } };

    await renderFields(state, () => {});
    await renderFields(state, () => {});

    expect(mounts).toHaveLength(1);
    expect(line.children).toEqual([mounts[0], dropSlot]);
  });

  test("a hand press that never moved turns the card over", () => {
    // mousedown clones the drag ghost, so the card itself never sees a click
    // event and the board is what turns it over
    const drag = read("board/drag.js");
    expect(drag).toContain("export const DRAG_THRESHOLD_PX");
    expect(rendererBody("beginCardDrag")).toMatch(/if \(!moved && !pressedCardLink\) toggleCardFlip\(cardDiv\)/);
  });

  test("a card-link click on a hand card opens the link without turning the card", () => {
    const drag = rendererBody("beginCardDrag");
    expect(drag).toMatch(/const pressedCardLink = event\.target\?\.closest\?\.\("\.card-text-link-clickable"\) != null;/);
    // the drag still starts so moving from text remains a normal card drag
    expect(drag.indexOf("setDragged(")).toBeLessThan(drag.indexOf("const pressedCardLink"));
    expect(drag).toMatch(/cleanupDropTargets\(\);\s*clearDragged\(\);/);
  });

  test("the card the press landed on is hidden only once the drag starts", () => {
    // hiding it on mousedown took it out of hit testing: it stopped matching
    // `:hover`, and the browser does not re-hit-test until the pointer moves
    // again, so the card stayed at its un-hovered size under a motionless cursor
    const drag = rendererBody("beginCardDrag");
    expect(drag).toMatch(/if \(!moved && Math\.hypot\([^)]*\) > DRAG_THRESHOLD_PX\) \{[\s\S]{0,120}cardDiv\.classList\.add\("invisible"\)/);
    // the drag's own lock keeps text under the ghost unselectable, and no longer
    // takes pointer events off the whole page
    expect(drag).toMatch(/document\.body\.classList\.add\("dragging"\)/);
    expect(drag).not.toContain("no-interaction");
  });
});

/** The board's `renderHands` mounted against the stand-ins, counting component mounts. */
const hands = () => {
  const containers = { you: fakeElement(), opponent: fakeElement() };
  const mounts = [];
  const document = {
    createElement: () => fakeElement(),
    querySelector: (selector) => containers[selector.startsWith("#you-container ") ? "you" : "opponent"],
    querySelectorAll: () => [],
  };
  const renderHands = new Function(
    "document", "window", "loadComponent", "buildHandCardViewModel", "beginCardDrag",
    `${MOUNTED}\n${moduleBody("board/hands.js")}\nreturn renderHands;`
  )(
    document,
    { innerWidth: 1000 },
    async (element, component, { card }) => mounts.push({ element, card }),
    buildHandCardViewModel,
    () => {}
  );
  return { containers, mounts, render: (you, opponent = []) => renderHands({ you: { hand: you }, opponent: { hand: opponent } }) };
};

describe("the hand", () => {
  const copy = (instance, cardId = 14) => ({ id: `Card#${cardId}#${instance}`, cardId, name: `Card ${cardId}` });

  test("two copies of one card mount as two cards", async () => {
    // copies share a cardId, so keying the hand by it mounted one element and
    // placed it twice: a five-card hand showed four
    const board = hands();
    await board.render([copy(129, 46), copy(127), copy(126), copy(125, 96)]);
    expect(board.containers.you.children).toHaveLength(4);
    expect(new Set(board.containers.you.children).size).toBe(4);
    expect(board.mounts).toHaveLength(4);
  });

  test("playing one copy removes only that copy and keeps the other's element", async () => {
    const board = hands();
    await board.render([copy(127), copy(126)]);
    const [, kept] = board.containers.you.children;
    await board.render([copy(126)]);
    expect(board.containers.you.children).toEqual([kept]);
    expect(board.mounts).toHaveLength(2);
  });

  test("a redraw of the same hand mounts nothing new", async () => {
    const board = hands();
    await board.render([copy(127), copy(126)], [{}, {}]);
    await board.render([copy(127), copy(126)], [{}, {}]);
    expect(board.mounts).toHaveLength(4);
    expect(board.containers.opponent.children).toHaveLength(2);
  });
});
describe("the Shinheuh combat slot", () => {
  test("a seat without a slot gets no element and no placeholder", () => {
    const board = combatSlots();
    board.render({ you: NO_SLOT, opponent: NO_SLOT });
    for (const player of ["you", "opponent"]) expect(board.codes(player)).toEqual(POSITION_CODES);
    // the revoked shape earns no element either
    board.render({ you: seat({ available: false, used: false }), opponent: seat({ available: false, used: false }) });
    for (const player of ["you", "opponent"]) expect(board.codes(player)).toEqual(POSITION_CODES);
  });

  test("a granted slot mounts for both seats, unspent, on the generic icon", () => {
    const board = combatSlots();
    board.render({ you: seat(GRANTED), opponent: seat(GRANTED) });
    for (const player of ["you", "opponent"]) {
      expect(board.codes(player)).toEqual([...POSITION_CODES, "shinheuh"]);
      const element = board.containers[player].children.at(-1);
      expect(element.classList.contains("combat-slot")).toBe(true);
      expect(element.classList.contains("used")).toBe(false);
      // the slot is one resource, not tied to a line, so it paints the generic
      // icon rather than frontline-shinheuh.png / backline-shinheuh.png
      expect(element.children[0].style.backgroundImage).toBe(`url(${SHINHEUH_ICON})`);
    }
  });

  test("the tooltip is the payload's kind copy, with no line label", () => {
    const board = combatSlots();
    board.render({ you: seat(GRANTED), opponent: NO_SLOT });
    const shinheuhTooltips = board.tooltips.filter((tooltip) => tooltip.iconPath === SHINHEUH_ICON);
    expect(shinheuhTooltips).toHaveLength(1);
    const [tooltip] = shinheuhTooltips;
    expect(tooltip.title).toBe(GLOSSARY.kinds.shinheuh.name);
    expect(tooltip.texts).toEqual(buildPositionTooltipEntries(GLOSSARY.kinds.shinheuh, GLOSSARY));
    // the slot carries no line, so the position builder's line label is absent
    expect(tooltip.texts.some((entry) => entry.style === "label")).toBe(false);
  });

  test("a spent slot is marked with the position slots' own used class", () => {
    const board = combatSlots();
    board.render({ you: seat(SPENT), opponent: NO_SLOT });
    const element = board.containers.you.children.at(-1);
    expect(element.dataset.positionCode).toBe("shinheuh");
    expect(element.classList.contains("used")).toBe(true);
    // the spent seat renders it and the seat with none still does not
    expect(board.codes("opponent")).toEqual(POSITION_CODES);
  });

  test("the slot sits after the five position slots and moves none of them", () => {
    const board = combatSlots();
    board.render({ you: NO_SLOT, opponent: NO_SLOT });
    const without = board.codes("you");
    board.render({ you: seat(GRANTED), opponent: NO_SLOT });
    expect(board.codes("you")).toEqual([...without, "shinheuh"]);
  });

  test("re-rendering neither duplicates, drops, nor rebuilds it", () => {
    const board = combatSlots();
    board.render({ you: seat(GRANTED), opponent: NO_SLOT });
    const mounted = board.containers.you.children.at(-1);
    board.render({ you: seat(GRANTED), opponent: NO_SLOT });
    expect(board.codes("you")).toEqual([...POSITION_CODES, "shinheuh"]);
    expect(board.containers.you.children.at(-1)).toBe(mounted);
    // spending it keeps the element, since only what it shows changed
    board.render({ you: seat(SPENT), opponent: NO_SLOT });
    expect(board.containers.you.children.at(-1)).toBe(mounted);
    expect(mounted.classList.contains("used")).toBe(true);
    // losing it removes the element, and it comes back as a fresh one
    board.render({ you: NO_SLOT, opponent: NO_SLOT });
    expect(board.codes("you")).toEqual(POSITION_CODES);
    board.render({ you: seat(GRANTED), opponent: NO_SLOT });
    expect(board.containers.you.children.at(-1)).not.toBe(mounted);
  });

  test("the render path hands the slot renderer the glossary", () => {
    // without this the tooltip copy never reaches the slot in the browser
    expect(rendererBody("render")).toContain("renderCombatSlots(state, positions, data.glossary)");
  });
});

describe("board placement", () => {
  test("the drop targets are built from the placement registry", () => {
    const body = rendererBody("prepareBoard");
    expect(body).toMatch(/placement\?\.\[line\]/);
    // nothing finds a line's positions by filtering the payload's keys: the
    // registry's own key carries no `.line`
    expect(body).not.toMatch(/\.line === line/);
  });

  test("the slots reveal by the shared placement rule", () => {
    expect(read("board/placementSlots.js")).toContain(
      'import { matchPlacementSlot, replacesFieldUnit } from "/game/placement.js";'
    );
  });

  test("prepareBoard reconciles the slots it mounted, so a rebuild adds none", () => {
    const body = rendererBody("prepareBoard");
    expect(body).toMatch(/let mounted = registry\.get\(key\)/);
    expect(body).toContain("dropUnwanted(");
    expect(body).toContain("orderChildren(");
    // the landmark's replacement marking is board state, so the slots are
    // rebuilt from the render path rather than once at boot
    expect(rendererBody("render")).toContain("prepareBoard(");
  });
});

describe("the drag record", () => {
  afterEach(clearDragged);

  test("a drop target reads only a drag of its own kind", () => {
    setDragged("skill", 2);
    expect(draggedHandIndex("skill")).toBe(2);
    expect(draggedHandIndex("unit")).toBeNull();
    expect(draggedHandIndex("equipment")).toBeNull();
  });

  test("the first hand slot is a drag, not an absent one", () => {
    setDragged("unit", 0);
    expect(draggedHandIndex("unit")).toBe(0);
  });

  test("a new drag replaces the previous record", () => {
    setDragged("unit", 1);
    setDragged("equipment", 3);
    expect(draggedHandIndex("unit")).toBeNull();
    expect(draggedHandIndex("equipment")).toBe(3);
  });

  test("clearing leaves no drag of any kind behind", () => {
    setDragged("unit", 1);
    clearDragged();
    for (const kind of ["unit", "skill", "equipment"]) expect(draggedHandIndex(kind)).toBeNull();
  });

  test("each drop target guards on its own kind and consumes the record", () => {
    const placementSlots = read("board/placementSlots.js");
    expect(placementSlots).toMatch(/draggedHandIndex\("unit"\);\s*if \(handIndex === null\) return;/);
    const setup = read("board/setup.js");
    for (const kind of ["skill", "equipment"]) {
      expect(setup).toMatch(new RegExp(`draggedHandIndex\\("${kind}"\\);\\s*if \\(handIndex === null\\) return;`));
    }
    expect(placementSlots).toContain("clearDragged();");
    expect(setup.match(/clearDragged\(\);/g)).toHaveLength(2);
  });

  test("a drag that ends outside a target leaves no record behind", () => {
    // every drag ends through it, so a card released over the player's own side
    // cannot leave a record for the next click to play
    expect(rendererBody("beginCardDrag")).toMatch(/cleanupDropTargets\(\);\s*clearDragged\(\);/);
  });
});
