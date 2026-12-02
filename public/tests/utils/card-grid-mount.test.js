import { createCardGrid } from "../../utils/card-grid-mount.js";

const fakeElement = (name = null) => {
  const classes = new Set();
  return {
    name,
    classList: {
      contains: (cls) => classes.has(cls),
      toggle: (cls, force) => (force ? classes.add(cls) : classes.delete(cls)),
    },
  };
};

const view = (cardId, name, extra = {}) => ({ cardId, name, cost: 1, type: "unit", ...extra });

const VIEWS = [view(1, "Karaka"), view(2, "Rachel"), view(3, "Karaka II"), view(4, "Baam")];

/** A grid whose card mounts resolve only when the test says so. */
const harness = ({ isRendered = () => true } = {}) => {
  const grid = { order: [], appendChild(element) {
    grid.order = grid.order.filter((child) => child !== element).concat(element);
  } };
  const pending = new Map();
  const mounts = [];
  const cardGrid = createCardGrid({
    gridElement: grid,
    countElement: { innerText: "" },
    views: VIEWS,
    isRendered,
    mountCard: (card) => {
      mounts.push(card.cardId);
      return new Promise((resolve, reject) => pending.set(card.cardId, { resolve, reject }));
    },
  });
  const finish = (cardId) => {
    const element = fakeElement(cardId);
    pending.get(cardId).resolve(element);
    return element;
  };
  const visibleNames = () =>
    grid.order.filter((element) => !element.classList.contains("hidden")).map((element) => element.name);
  return { cardGrid, mounts, finish, pending, visibleNames, grid };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("createCardGrid", () => {
  test("mounts nothing before the first sync", () => {
    const { mounts } = harness();
    expect(mounts).toEqual([]);
  });

  test("a filtered first sync mounts only the matches", async () => {
    const { cardGrid, mounts, finish, visibleNames } = harness();
    const visible = cardGrid.show({ criteria: { text: "karaka" }, sortKey: "name-asc" });
    expect(visible.map((card) => card.cardId)).toEqual([1, 3]);
    expect(mounts).toEqual([1, 3]);
    finish(3);
    finish(1);
    await cardGrid.settled();
    expect(visibleNames()).toEqual([1, 3]);
  });

  test("the count and the views state the whole catalog before any card mounts", () => {
    const countElement = { innerText: "" };
    const grid = createCardGrid({
      gridElement: { appendChild() {} },
      countElement,
      views: VIEWS,
      mountCard: () => new Promise(() => {}),
    });
    grid.show({ criteria: { text: "karaka" }, sortKey: "name-asc" });
    expect(countElement.innerText).toBe("2 shown");
    expect(grid.views).toBe(VIEWS);
  });

  test("a card mounts once across repeated and overlapping syncs", async () => {
    const { cardGrid, mounts, finish } = harness();
    cardGrid.show({ criteria: { text: "karaka" }, sortKey: "name-asc" });
    cardGrid.show({ criteria: { text: "karaka" }, sortKey: "name-asc" });
    cardGrid.show({ sortKey: "name-asc" });
    expect(mounts).toEqual([1, 3, 4, 2]);
    [1, 2, 3, 4].forEach(finish);
    await cardGrid.settled();
    cardGrid.show({ criteria: { text: "rachel" }, sortKey: "name-asc" });
    cardGrid.show({ sortKey: "name-asc" });
    expect(mounts).toEqual([1, 3, 4, 2]);
  });

  test("the latest sync decides what is visible when an earlier mount lands late", async () => {
    const { cardGrid, finish, visibleNames } = harness();
    cardGrid.show({ sortKey: "name-asc" });
    cardGrid.show({ criteria: { text: "rachel" }, sortKey: "name-asc" });
    [1, 2, 3, 4].forEach(finish);
    await flush();
    await cardGrid.settled();
    expect(visibleNames()).toEqual([2]);
  });

  test("mounted cards follow the display order", async () => {
    const { cardGrid, finish, visibleNames } = harness();
    cardGrid.show({ sortKey: "name-asc" });
    [4, 3, 2, 1].forEach(finish);
    await cardGrid.settled();
    expect(visibleNames()).toEqual([4, 1, 3, 2]);
    cardGrid.show({ sortKey: "name-desc" });
    expect(visibleNames()).toEqual([2, 3, 1, 4]);
  });

  test("a grid that is not rendered mounts nothing until a later sync", async () => {
    let rendered = false;
    const { cardGrid, mounts } = harness({ isRendered: () => rendered });
    cardGrid.show({ sortKey: "name-asc" });
    expect(mounts).toEqual([]);
    rendered = true;
    cardGrid.show({ sortKey: "name-asc" });
    expect(mounts).toEqual([4, 1, 3, 2]);
  });

  test("a failed mount is reported and retried on the next sync", async () => {
    const errors = [];
    let attempt = 0;
    const grid = createCardGrid({
      gridElement: { appendChild() {} },
      views: [VIEWS[0]],
      mountCard: () => (++attempt === 1 ? Promise.reject(new Error("boom")) : Promise.resolve(fakeElement(1))),
      onMountError: (error) => errors.push(error.message),
    });
    grid.show({ sortKey: "name-asc" });
    await grid.settled();
    expect(errors).toEqual(["boom"]);
    grid.show({ sortKey: "name-asc" });
    await grid.settled();
    expect(grid.byCardId.has(1)).toBe(true);
  });
});
