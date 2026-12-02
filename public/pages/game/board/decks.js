import { addTooltip } from "/utils/component-util.js";
import { buildHudTooltipEntries } from "/utils/tooltip-entries.js";
import { dropUnwanted, elementsOf, orderChildren } from "./mounted.js";

/** One deck back: a styled frame, so a stack of them costs no component mount. */
const buildDeckBack = () => {
  const element = document.createElement("div");
  element.classList.add("card-vertical-component", "deck-card");
  const frame = document.createElement("div");
  frame.classList.add("card-vertical-frame", "card-vertical-small", "no-hover");
  frame.style.backgroundImage = `url("/assets/images/card/back.png")`;
  element.appendChild(frame);
  return element;
};

/**
 * The deck tooltip of one container. Its copy carries the remaining count, so
 * it is mounted once and replaced only when that count changes; the replaced
 * one is released, because its hover target (the deck) stays on the page.
 */
const deckTooltips = new WeakMap();

const syncDeckTooltip = (deckContainer, deckSize, deckTooltip) => {
  const mounted = deckTooltips.get(deckContainer);
  if (mounted?.size === deckSize) return;
  mounted?.tooltip.release();
  deckTooltips.delete(deckContainer);
  if (!deckTooltip) return;
  const entries = buildHudTooltipEntries(deckTooltip, { count: deckSize });
  if (entries.length === 0) return;
  deckTooltips.set(deckContainer, { size: deckSize, tooltip: addTooltip(deckContainer, deckTooltip.name, entries) });
};

export const renderDecks = async (state, glossary) => {
  const basePosition = [0, 50];
  const positionOffset = 0.2;
  const maxDeckSize = 20;
  const deckTooltip = glossary?.hud?.deck ?? null;
  for (let player of ["you", "opponent"]) {
    const deckContainer = document.querySelector(`#${player}-container .deck-outer-container .deck-container`);
    const registry = elementsOf(deckContainer);
    const cardAmount = Math.min(state[player].deckSize, maxDeckSize);
    const wanted = new Set();
    const order = [];
    for (let i = 0; i < cardAmount; i++) {
      const key = `back-${i}`;
      wanted.add(key);
      let mounted = registry.get(key);
      if (!mounted) {
        const element = buildDeckBack();
        deckContainer.appendChild(element);
        mounted = { element };
        registry.set(key, mounted);
      }
      mounted.element.style.bottom = `${basePosition[0] + i * positionOffset}%`;
      mounted.element.style.left = `${basePosition[1] - i * positionOffset}%`;
      order.push(mounted.element);
    }
    dropUnwanted(registry, wanted);
    orderChildren(deckContainer, order);
    await syncDeckTooltip(deckContainer, state[player].deckSize, deckTooltip);
  }
};
