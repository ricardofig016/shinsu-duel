import { createSheetRegistry } from "../../utils/component-sheets.js";

/**
 * A minimal document: links append to a head and report their own load or
 * error when the test says so.
 */
function fakeDocument() {
  const head = {
    links: [],
    appendChild(link) {
      link.parent = head;
      head.links.push(link);
    },
  };
  const doc = {
    head,
    createElement(tag) {
      const listeners = {};
      return {
        tag,
        dataset: {},
        addEventListener(event, handler) {
          listeners[event] = handler;
        },
        fire(event) {
          listeners[event]?.();
        },
        remove() {
          head.links = head.links.filter((link) => link !== this);
        },
      };
    },
  };
  return doc;
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("component sheet registry", () => {
  test("a sheet is linked once in the head and every request shares its load", async () => {
    const doc = fakeDocument();
    const sheets = createSheetRegistry(doc);

    const first = sheets.ensure("/components/a/styles.css");
    const second = sheets.ensure("/components/a/styles.css");
    let resolved = false;
    void first.then(() => (resolved = true));
    await settle();

    expect(doc.head.links).toHaveLength(1);
    expect(doc.head.links[0]).toMatchObject({ rel: "stylesheet", href: "/components/a/styles.css" });
    expect(second).toBe(first);
    expect(resolved).toBe(false);

    doc.head.links[0].fire("load");
    await first;
    expect(resolved).toBe(true);
  });

  test("an applied sheet stays linked, so a later component never waits or loses it", async () => {
    // The regression: a component inherited its sheet from another instance's
    // link, and closing that instance took the styles away mid-measure.
    const doc = fakeDocument();
    const sheets = createSheetRegistry(doc);
    const first = sheets.ensure("/components/a/styles.css");
    doc.head.links[0].fire("load");
    await first;

    const again = sheets.ensure("/components/a/styles.css");
    await again;

    expect(doc.head.links).toHaveLength(1);
    expect(doc.head.links[0].parent).toBe(doc.head);
  });

  test("different sheets and media get their own links", () => {
    const doc = fakeDocument();
    const sheets = createSheetRegistry(doc);

    sheets.ensure("/components/a/styles.css");
    sheets.ensure("/components/b/styles.css");
    sheets.ensure("/components/a/styles.css", "print");

    expect(doc.head.links.map((link) => [link.href, link.media ?? ""])).toEqual([
      ["/components/a/styles.css", ""],
      ["/components/b/styles.css", ""],
      ["/components/a/styles.css", "print"],
    ]);
  });

  test("a sheet that fails to load is forgotten and retried by the next request", async () => {
    const doc = fakeDocument();
    const sheets = createSheetRegistry(doc);

    const failed = sheets.ensure("/components/a/styles.css");
    doc.head.links[0].fire("error");
    await failed;
    expect(doc.head.links).toHaveLength(0);

    const retry = sheets.ensure("/components/a/styles.css");
    expect(retry).not.toBe(failed);
    expect(doc.head.links).toHaveLength(1);
  });
});
