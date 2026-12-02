/**
 * The stylesheets components link, applied once per page and kept.
 *
 * A component's markup carries a `<link>` to its own sheet, and the markup is
 * removed with the component. Styling a fresh instance from a link that another
 * instance owns therefore lasts only as long as that instance: the card detail
 * overlay reopened while the previous one was still closing, measured its slot
 * against a sheet that the closing overlay then took away, and laid its row out
 * from the unstyled, full-width slot, landing at the screen's left edge.
 *
 * Each sheet gets one link of its own in the document head, which no component
 * owns and nothing removes, so a sheet that has applied once stays applied. The
 * first request per sheet waits for it to load; every later one resolves at
 * once. A sheet that fails to load is forgotten, so the next request retries.
 *
 * @param {Document} doc the document whose head holds the sheets
 * @returns {{ ensure: (href: string, media?: string) => Promise<void> }}
 */
export function createSheetRegistry(doc) {
  const sheets = new Map();

  const keyOf = (href, media) => `${href}|${media ?? ""}`;

  return {
    ensure(href, media = "") {
      const key = keyOf(href, media);
      if (sheets.has(key)) return sheets.get(key);

      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      if (media) link.media = media;
      link.dataset.componentSheet = "";
      const applied = new Promise((resolve) => {
        link.addEventListener("load", () => resolve(true), { once: true });
        link.addEventListener("error", () => resolve(false), { once: true });
      }).then((loaded) => {
        if (loaded) return;
        // A failed sheet must not count as applied: the next request retries.
        sheets.delete(key);
        link.remove();
      });
      sheets.set(key, applied);
      doc.head.appendChild(link);
      return applied;
    },
  };
}
