/**
 * A hover tooltip that is built on its target's first hover instead of when the
 * target renders.
 *
 * A tooltip is a whole component on the body, and a card carries about ten:
 * building them all up front made a catalog page mount hundreds of components
 * nobody hovered, and every one of them made each later layout measurement more
 * expensive. A lazy tooltip costs three listeners until it is needed.
 *
 * The tooltip component reveals itself on the target's `mouseover` and follows
 * `mousemove`, but it attaches those listeners only once its markup has loaded,
 * after the hover that asked for it. `initialHover` bridges that gap: the
 * component asks it, once wired, where the pointer is, and gets null if the
 * pointer has already left.
 *
 * A built tooltip that the layer later dropped (its target left the document)
 * is rebuilt on the next hover, so a target a host detaches and re-attaches
 * keeps its tooltip.
 *
 * @param {EventTarget} target the element whose hover opens the tooltip
 * @param {(options: { initialHover: () => ({ x: number, y: number } | null) }) => { element: Element }} mount
 *   builds the tooltip and returns its element, already in the document
 * @returns {{ readonly element: Element | null, release: () => Element | null }}
 *   `release` stops the target from building the tooltip and returns the built
 *   element, if any, for the caller to drop
 */
export function lazyTooltip(target, mount) {
  let pointer = null;
  let mounted = null;
  let released = false;

  const onEnter = (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (released || mounted?.element.isConnected) return;
    mounted = mount({ initialHover: () => pointer });
  };
  const onMove = (event) => {
    pointer = { x: event.clientX, y: event.clientY };
  };
  const onLeave = () => {
    pointer = null;
  };

  target.addEventListener("mouseenter", onEnter);
  target.addEventListener("mousemove", onMove);
  target.addEventListener("mouseleave", onLeave);

  return {
    get element() {
      return mounted?.element ?? null;
    },
    release() {
      released = true;
      target.removeEventListener("mouseenter", onEnter);
      target.removeEventListener("mousemove", onMove);
      target.removeEventListener("mouseleave", onLeave);
      return mounted?.element ?? null;
    },
  };
}
