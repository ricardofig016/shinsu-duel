import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import yaml from "js-yaml";
import Ajv from "ajv";

import { collectCardFiles } from "./lib/collect-card-files.js";
import { normalizeName } from "./lib/normalize-name.js";
import { createPoolLinkRegistry } from "./lib/card-link-registry.js";
import { stampRelatedCards } from "./lib/card-relations.js";
import { serializeArtifact } from "./lib/compiled-catalog.js";
import { buildCatalogMentions, packageCatalogMentions } from "./lib/catalog-mentions.js";
import { cleanCompiled, compileCard } from "./lib/compile-card.js";
import { compileSharedCatalogCopy, shippedLinkRegistry } from "./lib/compile-link-registry.js";
import {
  resolveEvolveInto,
  resolveEvolvedFrom,
  resolveIgniteInto,
  resolveIgnitedFrom,
} from "./lib/transformation-links.js";

/**
 * Compiles the test-owned fixture catalog.
 *
 * Fixtures are authored as YAML in `server/game/tests/fixtures/yaml/` using
 * the **same source shape as `data/cards`** (display names for positions/
 * attributes/affiliations, string traits, raw `evolve`/`ignition` strings).
 * This script normalizes and schema-validates them through the real compiler,
 * then emits the compiled artifact `fixtures/cards.json` that `cards.js`
 * imports. A fixture author never hand-writes the compiled shape or the
 * `cardId` — ids are assigned here.
 *
 * Id assignment deviates from `card-compile.js`'s name-sorted assignment:
 *   - Generic fillers keep ids 1..40 (generated, never authored) so the
 *     numeric-id ordering that `createLegalDeck` relies on is preserved and
 *     default decks contain only fillers.
 *   - Named fixtures are name-sorted and assigned 10000+ (mirrors the real
 *     compiler's stable name-sorted assignment).
 *
 * `card-validate.js` domain rules (rank→cost ranges, kind/position/line/rule
 * constraints) do not apply to fixtures; they are small, load-bearing mirrors
 * that deliberately exercise edge shapes. Schema validation still runs.
 */

const currentFile = fileURLToPath(import.meta.url);
const projectRoot = path.resolve(path.dirname(currentFile), "..");
const fixturesYamlDir = path.join(projectRoot, "server", "game", "tests", "fixtures", "yaml");
const outputPath = path.join(projectRoot, "server", "game", "tests", "fixtures", "cards.json");
const catalogCopyPath = path.join(projectRoot, "server", "game", "tests", "fixtures", "catalog-copy.json");
const catalogMentionsPath = path.join(projectRoot, "server", "game", "tests", "fixtures", "catalog-mentions.json");
const compiledSchemaPath = path.join(projectRoot, "schemas", "compiled-cards.schema.json");

// ── Generic filler units (deck padding; ≥30 needed for legal decks) ──────
// Fillers use the LOWEST ids because JS integer-like object keys sort
// numerically and `createLegalDeck` slices the first eligible cards. Keeping
// fillers first means deck-based assertions never depend on a named fixture.
export const FILLER_START = 1;
export const FILLER_COUNT = 40;

// Named fixtures are assigned ids starting here (name-sorted), mirroring
// `card-compile.js`'s stable assignment but offset past the filler range.
export const NAMED_ID_START = 10000;

function buildFillers() {
  const fillers = [];
  for (let i = 0; i < FILLER_COUNT; i++) {
    fillers.push({
      cardId: FILLER_START + i,
      type: "unit",
      name: `Test Filler ${i + 1}`,
      cost: 1,
      hp: 3,
      rank: "regular",
      positions: ["fisherman"],
      traits: [],
      attributes: [],
      affiliations: [],
      abilities: [],
      passives: [],
      deckConstraints: [],
    });
  }
  return fillers;
}

export async function compileFixtures() {
  // 1. Collect named fixtures (YAML source) + generated fillers.
  const yamlFiles = await collectCardFiles(fixturesYamlDir);
  const fillers = buildFillers();
  const namedCards = [];

  for (const file of yamlFiles) {
    const raw = await fs.readFile(file, "utf-8");
    const card = yaml.load(raw);
    if (!card || !card.type) {
      throw new Error(`${path.relative(projectRoot, file)}: no valid card data`);
    }
    if (card.cardId !== undefined) {
      throw new Error(
        `${path.relative(projectRoot, file)}: "cardId" is assigned automatically by the fixture compiler; remove it`
      );
    }
    namedCards.push(card);
  }

  // 2. Assign ids dynamically. Fillers keep the lowest ids (1..40) so
  // `createLegalDeck` slices them first; named fixtures are name-sorted and
  // assigned 10000+ (mirrors card-compile.js's name-sorted assignment).
  namedCards.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  namedCards.forEach((card, index) => {
    card.cardId = NAMED_ID_START + index;
  });

  const rawCards = [...fillers, ...namedCards];

  // 3. Compile each card through the real compiler. Card text resolves
  //    against the fixture pool; shared catalog copy resolves against the
  //    shipped pool, because that is where the copy is authored and its
  //    `card:` links name shipped cards fixtures never carry (the Hwayeomsa
  //    core ability names Fire Core). Neither pool's data leaks into the
  //    other's artifact: only the shared authoring catalogs are compiled
  //    twice, once per pool.
  const linkRegistry = createPoolLinkRegistry(rawCards, shippedLinkRegistry());
  const compiled = rawCards.map((raw) => {
    const card = compileCard(raw, rawCards.map((r) => ({ name: r.name, cardId: r.cardId })), linkRegistry);
    card.cardId = raw.cardId;
    return card;
  });

  // 4. Resolve evolution/ignition cross-references.
  const allWithIds = compiled.map((c) => ({ name: c.name, cardId: c.cardId, type: c.type }));
  for (const card of compiled) {
    const raw = rawCards.find((r) => r.name === card.name);
    if (!raw) throw new Error(`internal: raw card not found for "${card.name}"`);

    if (card.type === "unit" && raw.evolve && raw.evolve.length > 0) {
      card.evolveInto = resolveEvolveInto({ ...raw, name: card.name }, allWithIds, linkRegistry);
    }
    card.evolvedFrom = resolveEvolvedFrom({ ...raw, name: card.name, type: card.type }, allWithIds);

    if (card.type === "equipment" && raw.ignition && raw.ignition.length > 0) {
      card.igniteInto = resolveIgniteInto({ ...raw, name: card.name }, allWithIds, linkRegistry);
    }
    card.ignitedFrom = resolveIgnitedFrom({ ...raw, name: card.name, type: card.type }, allWithIds);
  }

  // 4a. Stamp slugs, mirroring the shipped compiler: the slug is the
  //     persistent card identifier, so fixtures carry it too. Relations (4b)
  //     resolve text links and machine references through slugs.
  for (const card of compiled) {
    card.slug = normalizeName(card.name);
  }

  // 4b. Stamp relations from the compiled text links, the machine references,
  //     and the mentions of the shared catalog copy each card carries or
  //     names. Fixture compilation produces the test-owned catalog copy so no
  //     suite ever reads the shipped compiled artifacts.
  const catalogCopy = compileSharedCatalogCopy(linkRegistry);
  const catalogMentions = packageCatalogMentions(compiled, rawCards, {
    mentions: buildCatalogMentions(catalogCopy),
  });
  stampRelatedCards(compiled, catalogMentions);

  // 5. Clean up temporary/empty fields to the sparse compiled contract.
  const finalCards = compiled.map(cleanCompiled);

  // 6. Validate against the compiled schema.
  const output = {};
  for (const card of finalCards) output[String(card.cardId)] = card;

  const compiledSchema = JSON.parse(await fs.readFile(compiledSchemaPath, "utf-8"));
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(compiledSchema);
  if (!validate(output)) {
    const details = (validate.errors || [])
      .map((error) => `${error.instancePath || "output"}: ${error.message}`)
      .join("\n  ");
    throw new Error(`Compiled fixture data failed ${path.relative(projectRoot, compiledSchemaPath)}:\n  ${details}`);
  }

  // 7. Write the artifact.
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, JSON.stringify(output, null, 2) + "\n", "utf-8");
  await fs.writeFile(catalogCopyPath, serializeArtifact(catalogCopy), "utf-8");
  await fs.writeFile(catalogMentionsPath, serializeArtifact(catalogMentions), "utf-8");

  console.log(`✓ Compiled ${finalCards.length} fixture cards to ${path.relative(projectRoot, outputPath)}`);
  console.log(`  Shared catalog copy: ${path.relative(projectRoot, catalogCopyPath)}`);
  return finalCards;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  compileFixtures().catch((error) => {
    console.error(`Fatal error: ${error.message}`);
    console.error(error.stack);
    process.exitCode = 1;
  });
}
