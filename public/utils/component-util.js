import loadNavbar from "/components/navbar/script.js";
import loadTooltip from "/components/tooltip/script.js";
import loadUnitCardHorizontal from "/components/unit-card-horizontal/script.js";
import loadCardVertical from "/components/card-vertical/script.js";
import loadCardDetailOverlay from "/components/card-detail-overlay/script.js";
import { staleTooltips } from "/utils/tooltip-lifetime.js";
import { lazyTooltip } from "/utils/tooltip-lazy.js";
import { createSheetRegistry } from "/utils/component-sheets.js";

const components = {
  navbar: { load: loadNavbar },
  tooltip: { load: loadTooltip },
  "unit-card-horizontal": { load: loadUnitCardHorizontal },
  "card-vertical": { load: loadCardVertical },
  "card-detail-overlay": { load: loadCardDetailOverlay },
};

const componentSheets = createSheetRegistry(document);

const STYLESHEET_LINK = /<link\b[^>]*\brel=["']stylesheet["'][^>]*>/gi;
const attributeOf = (tag, name) => tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, "i"))?.[1] ?? "";

/**
 * Split a component's markup into its content and the stylesheets it links.
 * The links are applied through the page's sheet registry instead of travelling
 * with each instance (see `component-sheets.js`).
 */
const splitMarkup = (markup) => {
  const sheets = [...markup.matchAll(STYLESHEET_LINK)].map(([tag]) => ({
    href: attributeOf(tag, "href"),
    media: attributeOf(tag, "media"),
  }));
  return { html: markup.replace(STYLESHEET_LINK, ""), sheets };
};

/**
 * A component's markup, fetched once per page. The request itself is shared, so
 * a grid mounting a hundred cards at once makes one fetch, not a hundred. A
 * failed fetch is forgotten, so the next load retries it.
 */
const componentMarkup = (component) => {
  const entry = components[component];
  entry.html ??= fetch(`/components/${component}/index.html`)
    .then((response) => {
      if (!response.ok) throw new Error(`/components/${component}/index.html responded ${response.status}`);
      return response.text();
    })
    .then(splitMarkup)
    .catch((error) => {
      entry.html = null;
      throw error;
    });
  return entry.html;
};

/**
 * Load a component's markup into the container and run its renderer.
 * The container must be attached to the document: components that measure
 * their layout while rendering (font fitting, overflow checks) need real
 * geometry, and a detached container measures as zero in every direction.
 *
 * The renderer waits for the component's own stylesheets, which the page's
 * sheet registry applies once and keeps. Markup laid out before its sheet
 * applies is unstyled, so a renderer that measures geometry would measure the
 * wrong tree: the card detail overlay read a full-width unstyled slot as its
 * card width and opened its rows off center.
 */
export const loadComponent = async (container, component, data = null) => {
  if (!components[component] || !container) console.error("Invalid component or container");

  const { html, sheets } = await componentMarkup(component);
  await Promise.all(sheets.map(({ href, media }) => componentSheets.ensure(href, media)));
  container.innerHTML = html;
  await components[component].load(container, data);
};

/**
 * The page's tooltip layer: every hover tooltip mounts on the body instead of
 * inside the host that owns the hover target.
 *
 * Tooltips float above the surface that hosts them. Inside the card detail
 * overlay a tooltip mounted in its host would sit in that card's slot, which
 * is a stacking context, and any card with a higher z-index would paint over
 * it; on a plain page it would resolve its absolute coordinates against the
 * nearest positioned ancestor rather than the page origin.
 *
 * Mounting on the body costs the host's own cleanup: a host removes its
 * subtree, and a body-mounted tooltip is not in it. The layer therefore watches
 * the document and drops a tooltip whose target has left, in the same task it
 * left in — a host that removes its subtree never fires the `mouseout` that
 * hides the frame, so nothing else would take it off the screen until another
 * tooltip mounted. The layer never grows past the tooltips of the surfaces
 * currently on the page.
 */
const mountedTooltips = new Set();

/**
 * Whether a prune pass was skipped because something in the mounted set was
 * still loading and could not be judged yet. It latches, so the pass is not
 * lost: whichever load settles next runs it.
 */
let pruneDeferred = false;

const dropTooltip = (tooltip) => {
  if (!mountedTooltips.delete(tooltip)) return;
  tooltip.controller.abort();
  tooltip.element.remove();
};

const pruneTooltips = () => {
  if (mountedTooltips.size === 0) {
    pruneDeferred = false;
    return;
  }
  // a tooltip that is still loading is never dropped, so a pass that meets one
  // has to be repeated once it settles rather than decided on a half-known set
  pruneDeferred = [...mountedTooltips].some((tooltip) => !tooltip.settled);
  for (const tooltip of staleTooltips([...mountedTooltips], (target) => target.isConnected)) dropTooltip(tooltip);
};

/**
 * Prune on every change to the document, so a target's removal is enough on its
 * own. One observer per page, installed with the first tooltip and kept:
 * pruning is one pass over the mounted set and removes nothing while none of
 * them is stale. Mutation callbacks run once per synchronous DOM change, after
 * it has finished, so a target that a host moved is connected again by the time
 * the rule reads it and its tooltip survives.
 *
 * Overlapping changes coalesce into one pass at the end of the task. A row of
 * cards mounts about ten tooltips each and every one of them changes the
 * document, so a pass per change walked a set of hundreds on each of hundreds of
 * changes; the pass is the same whichever of them runs it, and by the end of the
 * task every removal has already happened.
 */
let documentObserver = null;
let pruneScheduled = false;

const schedulePrune = () => {
  if (pruneScheduled) return;
  pruneScheduled = true;
  queueMicrotask(() => {
    pruneScheduled = false;
    pruneTooltips();
  });
};

const observeTooltipTargets = () => {
  if (documentObserver || typeof MutationObserver !== "function") return;
  documentObserver = new MutationObserver(schedulePrune);
  documentObserver.observe(document.body, { childList: true, subtree: true });
};

/**
 * Mount one tooltip for `hoverContainer` and start loading it. Returns the
 * tooltip element — already in the document, so a caller that has to remove it
 * early (a hover that ended while the tooltip was still loading) can — with
 * the load itself as `loaded`. `options` are the tooltip component's, minus
 * the hover target: `title`, `textList`, `iconPath`, `bare`, and
 * `initialHover`, which the component asks once wired where the pointer is, so
 * a tooltip built during a hover shows for that hover.
 */
export const mountTooltip = (hoverContainer, options = {}) => {
  const element = document.createElement("div");
  element.classList.add("tooltip-component");
  document.body.appendChild(element);
  const controller = new AbortController();
  const mounted = { target: hoverContainer, element, controller, settled: false, attached: hoverContainer.isConnected };
  mountedTooltips.add(mounted);
  observeTooltipTargets();
  const loaded = loadComponent(element, "tooltip", { ...options, hoverContainer, signal: controller.signal });
  // A mount is not what makes a tooltip stale — the observer installed above
  // prunes on every change to the document, which is the same task a removed
  // target leaves in. Pruning here as well made every mount walk every mounted
  // tooltip: a card mounts about ten, so a ten-card row walked a set of hundreds
  // on each of about a hundred mounts.
  //
  // What a mount does own is the tooltip that was still loading when its target
  // left: the prune pass cannot drop it yet, so the check is repeated for it once
  // it settles. The settle latch also means a pass skipped then is not lost.
  loaded
    .finally(() => {
      mounted.settled = true;
      if (!mounted.target.isConnected || !mounted.element.isConnected) {
        dropTooltip(mounted);
        return;
      }
      if (pruneDeferred) pruneTooltips();
    })
    .catch(() => dropTooltip(mounted));
  return { element, loaded, release: () => dropTooltip(mounted) };
};

/**
 * Drop one mounted tooltip whose hover target is still on the page, which the
 * layer's own rule would keep.
 */
const releaseTooltip = (element) => {
  for (const tooltip of mountedTooltips) {
    if (tooltip.element !== element) continue;
    dropTooltip(tooltip);
    return;
  }
};

/**
 * Attach a hover tooltip to `hoverContainer`. The tooltip is built on the
 * target's first hover (see `tooltip-lazy.js`), so attaching costs no DOM.
 * `iconPath` leads the tooltip; `bare` drops the frame chrome, for a tooltip
 * whose entry node is the whole tooltip (a card link's card face).
 *
 * Returns a handle whose `release()` detaches the tooltip for good: a caller
 * replacing a tooltip on a target that stays on the page (its copy changed)
 * releases the old one first, since the layer's own rule would keep it.
 */
export const addTooltip = (hoverContainer, title, textList, iconPath = null, { bare = false } = {}) => {
  const lazy = lazyTooltip(hoverContainer, ({ initialHover }) =>
    mountTooltip(hoverContainer, { title, textList, iconPath, bare, initialHover })
  );
  return {
    release() {
      const element = lazy.release();
      if (element) releaseTooltip(element);
    },
  };
};

/**
 * Whether the user asked for reduced motion. Every animation in the shared
 * components respects it, and they read the preference from here so the check
 * has one home.
 */
export const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Shrink the font size of the elements until the caller's overflow test stops
 * firing, starting at `max` em and stepping down to `min`. When the floor is
 * reached and content still overflows, the caller's CSS (ellipsis, clipping)
 * takes over. All sizes are in em relative to each element's parent.
 */
export const fitFontSize = (elements, isOverflowing, { max = 2, min = 0.8, step = 0.2 } = {}) => {
  if (elements.length === 0) return;
  const setFontSize = (size) => {
    for (const element of elements) element.style.fontSize = `${size}em`;
  };
  setFontSize(max);
  let size = max;
  while (size > min && isOverflowing()) {
    size = Math.max(min, size - step);
    setFontSize(size);
  }
};
