/**
 * Holding Shift pins tooltips in place, so the pointer can leave a hover target
 * and move onto its tooltip, for example to hover an inline link inside it.
 *
 * While Shift is held:
 * - every tooltip already showing is pinned: it stops following the pointer and
 *   stays visible when the pointer leaves its target;
 * - a tooltip opened from inside a pinned tooltip is pinned too, so a chain of
 *   nested links stays readable;
 * - any other tooltip behaves as usual, so crossing the board on the way to a
 *   pinned tooltip leaves no trail behind.
 *
 * Releasing Shift unpins everything and hides each tooltip unless the pointer
 * is over its target, the tooltip itself, or a tooltip opened from inside it;
 * the rest hide as the pointer leaves them, innermost first.
 */

/** Fired on a tooltip frame each time it hides, so a host can drop a tooltip it built for one hover. */
export const TOOLTIP_HIDDEN_EVENT = "tooltip-hidden";

/** The stylesheet's tooltip layer; each shown tooltip stacks one above the last. */
const BASE_TOOLTIP_LAYER = 100;
let topLayer = BASE_TOOLTIP_LAYER;

/**
 * Show a tooltip frame above every tooltip shown before it. Tooltips share one
 * layer on the body, so without this the paint order is mount order, and a
 * card preview's own tooltips mount before the preview does: hovering inside a
 * card-link preview drew the inner tooltip underneath it.
 */
export function showTooltipFrame(frame) {
  if (frame.classList.contains("active")) return;
  frame.classList.add("active");
  topLayer += 1;
  frame.style.zIndex = String(topLayer);
}

/** Hide a tooltip frame and announce it. */
export function hideTooltipFrame(frame) {
  if (!frame.classList.contains("active")) return;
  frame.classList.remove("active");
  frame.dispatchEvent?.(new Event(TOOLTIP_HIDDEN_EVENT));
}

/**
 * @param {object} [options]
 * @param {(element: Element) => boolean} [options.isHovered] whether the pointer is over an element
 */
export function createTooltipPins({ isHovered = (element) => element.matches(":hover") } = {}) {
  const records = new Set();
  let held = false;

  const live = () => {
    for (const record of records) if (!record.frame.isConnected) records.delete(record);
    return [...records];
  };

  const setPinned = (record, pinned) => {
    record.pinned = pinned;
    record.frame.classList.toggle("pinned", pinned);
  };

  const showing = (record) => record.frame.classList.contains("active");

  // A tooltip opened from a link inside another tooltip is that tooltip's child.
  const childrenOf = (record) =>
    live().filter((other) => other !== record && record.frame.contains?.(other.target));
  const parentOf = (record) =>
    live().find((other) => other !== record && other.frame.contains?.(record.target)) ?? null;

  // The pointer on a nested tooltip still counts as being on every tooltip it
  // opened from, so a chain stays open while any part of it is hovered.
  const treeHovered = (record) =>
    isHovered(record.target) ||
    isHovered(record.frame) ||
    childrenOf(record).some((child) => showing(child) && treeHovered(child));

  const hide = (record) => {
    for (const child of childrenOf(record)) hide(child);
    hideTooltipFrame(record.frame);
  };

  return {
    get held() {
      return held;
    },

    /** Track one tooltip frame and the element that opens it. */
    track({ frame, target }) {
      const record = { frame, target, pinned: false };
      records.add(record);
      return record;
    },

    /** A tooltip just opened: pin it when Shift is held and it opened inside a pinned tooltip. */
    opened(record) {
      if (held && record.target.closest?.(".tooltip-frame.pinned")) setPinned(record, true);
    },

    press() {
      if (held) return;
      held = true;
      for (const record of live()) {
        if (record.frame.classList.contains("active")) setPinned(record, true);
      }
    },

    release() {
      if (!held) return;
      held = false;
      const released = live().filter((record) => record.pinned);
      for (const record of released) setPinned(record, false);
      for (const record of released) {
        if (showing(record) && !treeHovered(record)) hide(record);
      }
    },

    /**
     * The pointer left a tooltip or its target. An unpinned tooltip hides once
     * nothing in its chain is hovered, and then the tooltip it opened from gets
     * the same check, so leaving the innermost tooltip closes the chain.
     */
    left(record) {
      if (record.pinned || !showing(record) || treeHovered(record)) return;
      hide(record);
      const parent = parentOf(record);
      if (parent) this.left(parent);
    },
  };
}

/** The page's pins, shared by every tooltip. */
export const tooltipPins = createTooltipPins();

const listening = new WeakSet();

/**
 * Listen for Shift once per window. A window that loses focus never reports
 * the key going up, so losing focus releases the pins as well.
 */
export function listenForPinKey(target = window, pins = tooltipPins) {
  if (listening.has(target)) return;
  listening.add(target);
  target.addEventListener("keydown", (event) => {
    if (event.key === "Shift") pins.press();
  });
  target.addEventListener("keyup", (event) => {
    if (event.key === "Shift") pins.release();
  });
  target.addEventListener("blur", () => pins.release());
}
