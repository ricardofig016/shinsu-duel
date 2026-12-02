/**
 * The board reconciles what it shows instead of rebuilding it. Mounting a card
 * measures layout (text fitting) and mounts about ten tooltips, so recreating
 * the whole board per snapshot made every update flash: the hand was even
 * painted half-built, briefly showing fewer cards than the player holds, and a
 * turn change delivers several snapshots in a row. Elements are kept per
 * container, keyed by what they show, so something that is still there keeps
 * its element and whatever state it carries, and only what changed is
 * remounted.
 */
const mountedElements = new WeakMap();

/** The element registry of one board container, created on first use. */
export const elementsOf = (container) => {
  let registry = mountedElements.get(container);
  if (!registry) {
    registry = new Map();
    mountedElements.set(container, registry);
  }
  return registry;
};

/** Drop every mounted element whose key is no longer wanted. */
export const dropUnwanted = (registry, wanted) => {
  for (const [key, mounted] of [...registry]) {
    if (wanted.has(key)) continue;
    mounted.element.remove();
    registry.delete(key);
  }
};

/**
 * Put `elements`, then `trailing`, in the container in that order. Only moves
 * what is out of place: a reorder must not remount anything, and `trailing`
 * keeps elements that belong after the cards (the position drop zones) last.
 */
export const orderChildren = (container, elements, trailing = []) => {
  const desired = [...elements, ...trailing];
  const current = [...container.children];
  if (current.length === desired.length && desired.every((element, index) => current[index] === element)) return;
  for (const element of desired) container.appendChild(element);
};
