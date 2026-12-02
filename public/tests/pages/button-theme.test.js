import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Button theme contract.
 *
 * Every button in the app is the themed site button: the textured face and the
 * frame-image border that `global.css` draws from the tokens in
 * `styles/theme.css`. The board page resets those tokens for its in-play
 * controls, so any button placed on the board outside them renders as a bare
 * box (the end-of-game buttons once shipped that way). These tests read the
 * real files so a button that loses the theme fails here, not in the browser.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf-8");

/** The board's in-play controls: the only places the reset theme applies. */
const BOARD_CONTROL_REGIONS = ["game-container", "decision-prompt", "position-chooser"];

/** Selectors allowed to restyle a button's face or border: the board's in-play controls. */
const BOARD_CONTROL_SELECTOR = /^#(fire-charge-container|decision-prompt-candidates|position-chooser)\b/;

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/**
 * Every button in a document, with the ids and classes of its ancestors. A
 * small tag scanner is enough: the pages are hand-written, well-formed markup.
 */
function buttonsWithAncestry(html) {
  const stack = [];
  const buttons = [];
  const markup = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
  for (const match of markup.matchAll(/<(\/)?([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [, closing, rawTag, attributes] = match;
    const tag = rawTag.toLowerCase();
    if (closing) {
      const index = stack.map((entry) => entry.tag).lastIndexOf(tag);
      if (index !== -1) stack.length = index;
      continue;
    }
    const id = attributes.match(/\bid="([^"]*)"/)?.[1] ?? null;
    const classes = (attributes.match(/\bclass="([^"]*)"/)?.[1] ?? "").split(/\s+/).filter(Boolean);
    const element = { tag, id, classes };
    if (tag === "button" || classes.includes("button")) buttons.push({ element, ancestors: [...stack] });
    if (!VOID_TAGS.has(tag) && !attributes.trim().endsWith("/")) stack.push(element);
  }
  return buttons;
}

const describeButton = ({ element }) => element.id ?? `<${element.tag} class="${element.classes.join(" ")}">`;

describe("button theme", () => {
  test("every board button outside the in-play controls opts back into the themed button", () => {
    const buttons = buttonsWithAncestry(read("public/pages/game/index.html"));
    expect(buttons.length).toBeGreaterThan(0);

    const unthemed = buttons.filter(({ ancestors }) => {
      const inBoardControls = ancestors.some((ancestor) => BOARD_CONTROL_REGIONS.includes(ancestor.id));
      const themed = ancestors.some((ancestor) => ancestor.classes.includes("themed-buttons"));
      return !inBoardControls && !themed;
    });

    expect(unthemed.map(describeButton)).toEqual([]);
  });

  test("the end-of-game screen uses the themed button", () => {
    const buttons = buttonsWithAncestry(read("public/pages/game/index.html"));
    const gameOver = buttons.filter(({ element }) => element.id?.startsWith("game-over-"));

    expect(gameOver.map(describeButton).sort()).toEqual(
      ["game-over-lobby", "game-over-play-again", "game-over-reopen", "game-over-view-board"].sort()
    );
    for (const button of gameOver) {
      expect(button.ancestors.some((ancestor) => ancestor.classes.includes("themed-buttons"))).toBe(true);
    }
  });

  test("the themed-buttons scope declares every button token the board resets", () => {
    const theme = read("public/styles/theme.css");
    const global = read("public/global.css");
    const scope = theme.match(/:root,\s*\.themed-buttons\s*\{([^}]*)\}/)?.[1];
    const reset = global.match(/body:has\(#game-container\)\s*\{([^}]*)\}/)?.[1];
    expect(scope).toBeDefined();
    expect(reset).toBeDefined();

    const tokens = (block) => [...block.matchAll(/(--button-[\w-]+)\s*:/g)].map((match) => match[1]);
    for (const token of tokens(reset)) expect(tokens(scope)).toContain(token);
  });

  test("only the board's in-play controls restyle a button's face or border", () => {
    const sheets = [];
    const walk = (directory) => {
      for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
        const relative = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(relative);
        else if (entry.name.endsWith(".css")) sheets.push(relative);
      }
    };
    walk("public/pages");
    walk("public/components");

    const offenders = [];
    for (const sheet of sheets) {
      const css = read(sheet).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/(^|[\s;])(background|border)[\w-]*\s*:/.test(body)) continue;
        for (const selector of selectors.split(",").map((part) => part.trim())) {
          if (!/(^|[\s>+~(])(button|\.button)\b/.test(selector)) continue;
          if (!BOARD_CONTROL_SELECTOR.test(selector)) offenders.push(`${sheet}: ${selector}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
