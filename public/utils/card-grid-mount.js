import { planGrid } from "./card-browse.js";

/**
 * The catalog card grid's mount policy: a card mounts the first time a sync
 * shows it, and never before.
 *
 * Mounting a card is expensive (it measures real layout to fit its text), and
 * mounting the whole catalog before the first filter applied made a filtered
 * refresh wait on every card it then hid. The grid keeps every view, so the
 * caller can still derive facets and counts from the full catalog, but only
 * the cards a sync shows are ever mounted.
 *
 * A card must be laid out while it mounts, so a grid that is not rendered (a
 * collapsed section, a hidden view) mounts nothing; the caller syncs it again
 * once it is.
 *
 * Syncs may overlap while cards are mounting. Each card mounts at most once,
 * the latest sync alone decides what is visible, and a card that finishes
 * mounting after a newer sync stopped wanting it is hidden as it lands.
 *
 * @param {{
 *   gridElement: object,
 *   countElement?: object|null,
 *   views: object[],
 *   fixedSortKey?: string|null,
 *   mountCard: (view: object) => Promise<object>,
 *   isRendered?: () => boolean,
 *   onMountError?: (error: Error, view: object) => void,
 * }} options `mountCard` appends the card's wrapper to the grid, mounts the
 *   card in it, and resolves with the wrapper.
 */
export function createCardGrid({
  gridElement,
  countElement = null,
  views,
  fixedSortKey = null,
  mountCard,
  isRendered = () => true,
  onMountError = () => {},
}) {
  const byCardId = new Map();
  const mounting = new Map();
  let wanted = new Set();
  let order = [];
  let latest = 0;

  const place = (element, cardId) => element.classList.toggle("hidden", !wanted.has(cardId));

  const mount = (view) => {
    if (byCardId.has(view.cardId)) return Promise.resolve();
    if (mounting.has(view.cardId)) return mounting.get(view.cardId);
    const pending = mountCard(view)
      .then((element) => {
        byCardId.set(view.cardId, { view, element });
        place(element, view.cardId);
      })
      .catch((error) => onMountError(error, view))
      .finally(() => mounting.delete(view.cardId));
    mounting.set(view.cardId, pending);
    return pending;
  };

  const reorder = () => {
    for (const view of order) {
      const mounted = byCardId.get(view.cardId);
      if (mounted) gridElement.appendChild(mounted.element);
    }
  };

  let settled = Promise.resolve();

  return {
    views,
    byCardId,
    /**
     * Sync the grid: hide and show the cards already mounted, mount the
     * visible ones that are not yet, and put them in display order once they
     * have. Returns the visible views in display order right away.
     */
    show({ criteria = null, sortKey = null, predicate = null } = {}) {
      const request = ++latest;
      const visible = planGrid(views, { criteria, sortKey, fixedSortKey, predicate });
      wanted = new Set(visible.map((view) => view.cardId));
      order = visible;
      for (const [cardId, { element }] of byCardId) place(element, cardId);
      reorder();
      if (countElement) countElement.innerText = `${visible.length} shown`;

      const pending = isRendered() ? visible.map(mount) : [];
      settled = Promise.all(pending).then(() => {
        if (request === latest) reorder();
      });
      return visible;
    },
    /** Resolve once the latest sync's cards have mounted and are in order. */
    settled: () => settled,
  };
}
