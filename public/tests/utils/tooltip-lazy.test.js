import { jest } from "@jest/globals";
import { lazyTooltip } from "../../utils/tooltip-lazy.js";

const fakeTarget = () => {
  const handlers = {};
  return {
    handlers,
    addEventListener: (type, handler) => (handlers[type] ??= new Set()).add(handler),
    removeEventListener: (type, handler) => handlers[type]?.delete(handler),
    fire: (type, event = {}) => [...(handlers[type] ?? [])].forEach((handler) => handler(event)),
  };
};

const fakeTooltip = () => ({ element: { isConnected: true } });

describe("lazyTooltip", () => {
  test("builds nothing until the target is hovered", () => {
    const target = fakeTarget();
    const mount = jest.fn(fakeTooltip);
    const lazy = lazyTooltip(target, mount);
    expect(mount).not.toHaveBeenCalled();
    expect(lazy.element).toBeNull();
  });

  test("builds once on the first hover and reuses it after", () => {
    const target = fakeTarget();
    const mount = jest.fn(fakeTooltip);
    const lazy = lazyTooltip(target, mount);
    target.fire("mouseenter", { clientX: 1, clientY: 2 });
    target.fire("mouseleave");
    target.fire("mouseenter", { clientX: 3, clientY: 4 });
    expect(mount).toHaveBeenCalledTimes(1);
    expect(lazy.element).toBe(mount.mock.results[0].value.element);
  });

  test("reports where the pointer is now, or null once it left", () => {
    const target = fakeTarget();
    let initialHover = null;
    lazyTooltip(target, (options) => {
      initialHover = options.initialHover;
      return fakeTooltip();
    });
    target.fire("mouseenter", { clientX: 1, clientY: 2 });
    target.fire("mousemove", { clientX: 5, clientY: 6 });
    expect(initialHover()).toEqual({ x: 5, y: 6 });
    // the tooltip finished loading after the hover ended: it must not show
    target.fire("mouseleave");
    expect(initialHover()).toBeNull();
  });

  test("rebuilds a tooltip the layer dropped", () => {
    // a host that detaches and re-attaches a target keeps its tooltip
    const target = fakeTarget();
    const built = [];
    lazyTooltip(target, () => {
      const tooltip = fakeTooltip();
      built.push(tooltip);
      return tooltip;
    });
    target.fire("mouseenter", {});
    built[0].element.isConnected = false;
    target.fire("mouseenter", {});
    expect(built).toHaveLength(2);
  });

  test("release stops building and hands back what was built", () => {
    const target = fakeTarget();
    const mount = jest.fn(fakeTooltip);
    const lazy = lazyTooltip(target, mount);
    expect(lazy.release()).toBeNull();
    target.fire("mouseenter", {});
    expect(mount).not.toHaveBeenCalled();
    expect(Object.values(target.handlers).every((set) => set.size === 0)).toBe(true);

    const other = fakeTarget();
    const built = lazyTooltip(other, mount);
    other.fire("mouseenter", {});
    expect(built.release()).toBe(mount.mock.results[0].value.element);
  });
});
