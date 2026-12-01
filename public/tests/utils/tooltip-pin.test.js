import {
  createTooltipPins,
  hideTooltipFrame,
  listenForPinKey,
  showTooltipFrame,
  TOOLTIP_HIDDEN_EVENT,
} from "../../utils/tooltip-pin.js";

/** A stand-in element: a class list, a connection flag, and an optional pinned ancestor. */
const element = ({ insidePinned = null } = {}) => {
  const classes = new Set();
  const self = {
    isConnected: true,
    inside: new Set(),
    contains: (other) => self.inside.has(other),
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
      toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
    },
    closest: (selector) =>
      selector === ".tooltip-frame.pinned" && insidePinned?.classList.contains("pinned") ? insidePinned : null,
  };
  insidePinned?.inside.add(self);
  return self;
};

describe("showTooltipFrame", () => {
  test("a tooltip shown later stacks above one shown earlier, whatever their mount order", () => {
    const innerMountedFirst = { ...element(), style: {} };
    const previewMountedLater = { ...element(), style: {} };
    showTooltipFrame(previewMountedLater);
    showTooltipFrame(innerMountedFirst);

    expect(innerMountedFirst.classList.contains("active")).toBe(true);
    expect(Number(innerMountedFirst.style.zIndex)).toBeGreaterThan(Number(previewMountedLater.style.zIndex));
    expect(Number(previewMountedLater.style.zIndex)).toBeGreaterThan(100);
  });

  test("a tooltip already showing keeps its layer", () => {
    const frame = { ...element(), style: {} };
    showTooltipFrame(frame);
    const layer = frame.style.zIndex;
    showTooltipFrame({ ...element(), style: {} });
    showTooltipFrame(frame);

    expect(frame.style.zIndex).toBe(layer);
  });
});

describe("hideTooltipFrame", () => {
  test("hides a showing frame and announces it once", () => {
    const frame = element();
    const events = [];
    frame.dispatchEvent = (event) => events.push(event.type);
    frame.classList.add("active");

    hideTooltipFrame(frame);
    hideTooltipFrame(frame);

    expect(frame.classList.contains("active")).toBe(false);
    expect(events).toEqual([TOOLTIP_HIDDEN_EVENT]);
  });
});

const tooltip = (pins, options) => {
  const frame = element();
  const target = element(options);
  const result = { frame, target, record: pins.track({ frame, target }), hidden: 0 };
  frame.dispatchEvent = () => (result.hidden += 1);
  return result;
};

const show = (pins, { frame, record }) => {
  frame.classList.add("active");
  pins.opened(record);
};

describe("tooltip pins", () => {
  test("pressing Shift pins only the tooltips that are showing", () => {
    const pins = createTooltipPins({ isHovered: () => false });
    const showing = tooltip(pins);
    const hidden = tooltip(pins);
    show(pins, showing);

    pins.press();

    expect(pins.held).toBe(true);
    expect(showing.record.pinned).toBe(true);
    expect(showing.frame.classList.contains("pinned")).toBe(true);
    expect(hidden.record.pinned).toBe(false);
  });

  test("a tooltip opened while Shift is held stays unpinned unless it opened inside a pinned tooltip", () => {
    const pins = createTooltipPins({ isHovered: () => false });
    const outer = tooltip(pins);
    show(pins, outer);
    pins.press();

    const elsewhere = tooltip(pins);
    show(pins, elsewhere);
    const nested = tooltip(pins, { insidePinned: outer.frame });
    show(pins, nested);

    expect(elsewhere.record.pinned).toBe(false);
    expect(nested.record.pinned).toBe(true);
  });

  test("releasing Shift unpins and hides tooltips the pointer is not over", () => {
    const hovered = new Set();
    const pins = createTooltipPins({ isHovered: (el) => hovered.has(el) });
    const left = tooltip(pins);
    const onFrame = tooltip(pins);
    const onTarget = tooltip(pins);
    for (const t of [left, onFrame, onTarget]) show(pins, t);
    pins.press();
    hovered.add(onFrame.frame);
    hovered.add(onTarget.target);

    pins.release();

    expect(pins.held).toBe(false);
    for (const t of [left, onFrame, onTarget]) {
      expect(t.record.pinned).toBe(false);
      expect(t.frame.classList.contains("pinned")).toBe(false);
    }
    expect(left.frame.classList.contains("active")).toBe(false);
    expect(left.hidden).toBe(1);
    expect(onFrame.frame.classList.contains("active")).toBe(true);
    expect(onTarget.frame.classList.contains("active")).toBe(true);
  });

  test("releasing Shift over a nested tooltip keeps the whole chain open", () => {
    const hovered = new Set();
    const pins = createTooltipPins({ isHovered: (el) => hovered.has(el) });
    const outer = tooltip(pins);
    show(pins, outer);
    pins.press();
    const nested = tooltip(pins, { insidePinned: outer.frame });
    show(pins, nested);
    hovered.add(nested.frame);

    pins.release();

    expect(outer.frame.classList.contains("active")).toBe(true);
    expect(nested.frame.classList.contains("active")).toBe(true);
    expect(nested.record.pinned).toBe(false);
  });

  test("leaving the innermost tooltip closes the chain, and leaving the outer one closes its children", () => {
    const hovered = new Set();
    const pins = createTooltipPins({ isHovered: (el) => hovered.has(el) });
    const outer = tooltip(pins);
    show(pins, outer);
    pins.press();
    const nested = tooltip(pins, { insidePinned: outer.frame });
    show(pins, nested);
    hovered.add(nested.frame);
    pins.release();

    hovered.delete(nested.frame);
    hovered.add(outer.frame);
    pins.left(nested.record);
    expect(nested.frame.classList.contains("active")).toBe(false);
    expect(outer.frame.classList.contains("active")).toBe(true);

    show(pins, nested);
    hovered.clear();
    pins.left(outer.record);
    expect(outer.frame.classList.contains("active")).toBe(false);
    expect(nested.frame.classList.contains("active")).toBe(false);

    show(pins, outer);
    show(pins, nested);
    pins.left(nested.record);
    expect(nested.frame.classList.contains("active")).toBe(false);
    expect(outer.frame.classList.contains("active")).toBe(false);
  });

  test("a pinned tooltip ignores the pointer leaving it", () => {
    const pins = createTooltipPins({ isHovered: () => false });
    const t = tooltip(pins);
    show(pins, t);
    pins.press();

    pins.left(t.record);

    expect(t.frame.classList.contains("active")).toBe(true);
  });

  test("key repeat and a release without a press change nothing", () => {
    const pins = createTooltipPins({ isHovered: () => false });
    const t = tooltip(pins);
    pins.release();
    show(pins, t);
    pins.press();
    t.frame.classList.remove("active");
    pins.press();

    expect(t.record.pinned).toBe(true);
  });

  test("forgets tooltips removed from the page", () => {
    const pins = createTooltipPins({ isHovered: () => false });
    const gone = tooltip(pins);
    show(pins, gone);
    gone.frame.isConnected = false;

    pins.press();

    expect(gone.record.pinned).toBe(false);
  });
});

describe("listenForPinKey", () => {
  const fakeWindow = () => {
    const handlers = {};
    return {
      handlers,
      addEventListener: (type, handler) => {
        (handlers[type] ??= []).push(handler);
      },
      fire: (type, event = {}) => (handlers[type] ?? []).forEach((handler) => handler(event)),
    };
  };

  test("Shift presses and releases, other keys do nothing, and losing focus releases", () => {
    const target = fakeWindow();
    const pins = createTooltipPins({ isHovered: () => false });
    listenForPinKey(target, pins);

    target.fire("keydown", { key: "a" });
    expect(pins.held).toBe(false);
    target.fire("keydown", { key: "Shift" });
    expect(pins.held).toBe(true);
    target.fire("keyup", { key: "Shift" });
    expect(pins.held).toBe(false);
    target.fire("keydown", { key: "Shift" });
    target.fire("blur");
    expect(pins.held).toBe(false);
  });

  test("listens once per window", () => {
    const target = fakeWindow();
    const pins = createTooltipPins();
    listenForPinKey(target, pins);
    listenForPinKey(target, pins);

    expect(target.handlers.keydown).toHaveLength(1);
  });
});
