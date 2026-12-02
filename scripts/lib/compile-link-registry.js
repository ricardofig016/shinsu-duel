import fs from "node:fs";

import { createPoolLinkRegistry } from "./card-link-registry.js";
import { compileCatalogCopy } from "./compiled-catalog.js";
import { cardsOutputPath } from "./project-paths.js";
import attributesCatalog from "../../server/data/attributes.json" with { type: "json" };
import traitsCatalog from "../../server/data/traits.json" with { type: "json" };
import positionsCatalog from "../../server/data/positions.json" with { type: "json" };
import conditionsCatalog from "../../server/data/conditions.json" with { type: "json" };
import glossaryCatalog from "../../server/data/glossary.json" with { type: "json" };

// One registry per compilation pool, built from the pool's names and series,
// backs every text-link tokenization in the compiler.

export function linkRegistryFor(cards, fallback = null) {
  return createPoolLinkRegistry(cards, fallback);
}

let shippedRegistry = null;

/**
 * Link registry for the shipped card pool. Shared catalog copy is authored
 * against that pool, so its `card:` links resolve here even when the cards
 * being compiled belong to a different pool. Built once per process from the
 * checked-in artifact.
 */
export function shippedLinkRegistry() {
  if (!shippedRegistry) {
    const shipped = JSON.parse(fs.readFileSync(cardsOutputPath, "utf-8"));
    shippedRegistry = createPoolLinkRegistry(Object.values(shipped));
  }
  return shippedRegistry;
}

/**
 * Compile the shared catalog copy that card prose and tooltips display.
 *
 * The catalogs are the authoring source; the compiled artifact is a build
 * product that is never read back into a source file. Their `card:` links
 * name cards from the **shipped pool**, which is where the copy is authored,
 * so the registry carries the shipped pool's names and series and a caller
 * that compiles a different pool (fixtures) merges that pool in. Compiling
 * them against a fixture-only pool would fail on every shipped reference.
 *
 * @param {{ resolve: (type: string, ref: string) => object | null }} [registry]
 *   pool link registry; defaults to the shipped pool
 * @returns {object} compiled catalog copy artifact
 */
export function compileSharedCatalogCopy(registry = shippedLinkRegistry()) {
  return compileCatalogCopy(
    {
      attributes: attributesCatalog,
      traits: traitsCatalog,
      positions: positionsCatalog,
      conditions: conditionsCatalog,
      glossary: glossaryCatalog,
    },
    registry
  );
}
