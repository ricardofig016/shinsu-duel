import { loadComponent } from "./component-util.js";
import { createCardGrid } from "./card-grid-mount.js";
import { trackCardHover } from "./card-flip.js";

/**
 * The catalog card grid shared by the cards page and the deck builder.
 *
 * A grid mounts each view's `card-vertical` component the first time a sync
 * shows it (see `card-grid-mount.js`) and never re-mounts it: syncing toggles
 * visibility, re-appends elements in display order, and rewrites the count
 * label. A mount measures real layout (text fitting) and is far too expensive
 * to repeat per interaction, so per-card extras added through `decorate` must
 * be updated in place by their owner, and only exist for mounted cards.
 */

/**
 * Create one grid of card views. Nothing mounts until the first `show`.
 *
 * @param {{
 *   gridElement: HTMLElement,
 *   countElement?: HTMLElement|null,
 *   views: object[],
 *   fixedSortKey?: string,
 *   flipOnClick?: boolean,
 *   decorate?: (element: HTMLElement, view: object) => void,
 * }} options `flipOnClick` is false for a grid whose cards own their left click
 *   (the deck builder's pool adds a copy on one). `decorate` receives each
 *   wrapper element after its component mounted and is the seam for per-card
 *   extras (badges, buttons); extras live inside the wrapper because the wrapper
 *   is what syncing hides and moves.
 * @returns {{ views: object[], byCardId: Map<string|number, { view: object, element: HTMLElement }>, show: (options?: object) => object[], settled: () => Promise<void> }}
 *   `show({ criteria, sortKey, predicate })` syncs the grid and returns the
 *   visible views in display order; `settled()` resolves once that sync's
 *   cards have mounted.
 */
export function mountCardGrid({
  gridElement,
  countElement = null,
  views,
  fixedSortKey = null,
  flipOnClick = true,
  decorate = null,
}) {
  // the grid owns where the pointer is for its cards, so a card's hover survives
  // the turn it makes on a click
  trackCardHover(gridElement);
  return createCardGrid({
    gridElement,
    countElement,
    views,
    fixedSortKey,
    // a card measures its layout while it mounts, so a grid that is not
    // rendered waits for its next sync
    isRendered: () => gridElement.getClientRects().length > 0,
    onMountError: (error, view) => console.error(`Card ${view.cardId} failed to mount`, error),
    mountCard: async (view) => {
      const element = document.createElement("div");
      element.classList.add("card-vertical-component");
      gridElement.appendChild(element);
      await loadComponent(element, "card-vertical", { card: view, isSmall: true, flipOnClick });
      decorate?.(element, view);
      return element;
    },
  });
}
