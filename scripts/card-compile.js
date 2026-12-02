import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import yaml from "js-yaml";
import Ajv from "ajv";

import { collectCardFiles } from "./lib/collect-card-files.js";
import { normalizeName } from "./lib/normalize-name.js";
import { stampRelatedCards } from "./lib/card-relations.js";
import { serializeArtifact } from "./lib/compiled-catalog.js";
import { buildCatalogMentions, packageCatalogMentions } from "./lib/catalog-mentions.js";
import {
  artworksDir,
  cardsDirectory,
  cardsOutputPath,
  catalogCopyPath,
  catalogMentionsPath,
  compiledSchemaPath,
  projectRoot,
  validatorPath,
} from "./lib/project-paths.js";
import { compileSharedCatalogCopy, linkRegistryFor, shippedLinkRegistry } from "./lib/compile-link-registry.js";
import { cleanCompiled, compileCard } from "./lib/compile-card.js";
import {
  resolveEvolveInto,
  resolveEvolvedFrom,
  resolveIgniteInto,
  resolveIgnitedFrom,
} from "./lib/transformation-links.js";
import { checkArtworks, checkIcons, listArtworkStems } from "./lib/asset-checks.js";

const colors = {
  reset: "\x1b[0m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  cyan: "\x1b[36m",
  yellow: "\x1b[33m",
};

/**
 * Compile the source YAML into the final keyed artifact shape **in memory**.
 *
 * This is the non-mutating path used by the data audit and tests: it loads
 * every YAML file, assigns the stable name-sorted cardIds, resolves
 * evolve/ignite cross-references, cleans sparse fields, and validates the
 * result against the compiled schema. It never writes a file.
 *
 * Duplicate card names are a hard failure — a duplicate would make the
 * evolve/ignite lookups and any by-name reference ambiguous, and one keyed
 * artifact entry would silently shadow the other.
 *
 * @returns {Promise<{ output: object, cards: object[], catalogCopy: object, catalogMentions: object }>}
 *   `output` is the cardId-keyed artifact object; `cards` is the same data as
 *   a flat array; the catalog fields are the compiled shared copy and the
 *   per-card inherited mentions they resolve to.
 */
export async function compileCards(options = {}) {
  const {
    cardsDirectory: cardsDir = cardsDirectory,
    compiledSchemaPath: schemaPath = compiledSchemaPath,
    artworksDirectory: artDir = artworksDir,
  } = options;

  // 1. Read all YAML files recursively
  const yamlFiles = await collectCardFiles(cardsDir);

  const rawCards = [];
  const errors = [];

  for (const file of yamlFiles) {
    try {
      const raw = await fs.readFile(file, "utf-8");
      const card = yaml.load(raw);
      if (card && card.type) {
        rawCards.push(card);
      } else {
        errors.push(`${file}: No valid card data found`);
      }
    } catch (err) {
      errors.push(`${file}: YAML parse error - ${err.message}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Errors loading cards:\n${errors.map((e) => `  ${e}`).join("\n")}`);
  }

  // 2. Sort by name for stable cardId assignment
  rawCards.sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  const seenNames = new Set();
  const duplicateNames = rawCards
    .map((card) => card.name || "")
    .filter((name) => (seenNames.has(name) ? true : (seenNames.add(name), false)));
  if (duplicateNames.length > 0) {
    throw new Error(`Duplicate card names: ${[...new Set(duplicateNames)].join(", ")}`);
  }

  // 3. Assign cardIds
  rawCards.forEach((card, index) => {
    card._tempId = index;
  });

  // 4. First pass: compile all cards with temporary IDs. The link registry
  //    is built once from the whole pool so every text link resolves against
  //    every card and series in it. Shared catalog copy compiles against the
  //    shipped pool as well: its `card:` links name shipped cards, so a
  //    compile over a smaller pool (a test-authored source directory) still
  //    resolves them.
  const linkRegistry = linkRegistryFor(rawCards, shippedLinkRegistry());
  const compiledCards = rawCards.map((raw) => compileCard(raw, rawCards.map((r) => ({
    name: r.name,
    cardId: r._tempId,
  })), linkRegistry));

  // Assign temporary cardIds
  compiledCards.forEach((card, index) => {
    card.cardId = rawCards[index]._tempId;
  });

  // 5. Resolve cross-references (evolve/ignite)
  for (const compiled of compiledCards) {
    const rawCard = rawCards.find((r) => r.name === compiled.name);
    if (!rawCard) continue;

    // Build list of all cards with their IDs for cross-referencing
    const allWithIds = compiledCards.map((c) => ({
      name: c.name,
      cardId: c.cardId,
      type: c.type,
    }));

    // Evolution
    if (compiled.type === "unit" && rawCard.evolve && rawCard.evolve.length > 0) {
      compiled.evolveInto = resolveEvolveInto(
        { ...rawCard, name: compiled.name },
        allWithIds,
        linkRegistry
      );
    }
    compiled.evolvedFrom = resolveEvolvedFrom(
      { ...rawCard, name: compiled.name, type: compiled.type },
      allWithIds
    );

    // Ignition
    if (compiled.type === "equipment" && rawCard.ignition && rawCard.ignition.length > 0) {
      compiled.igniteInto = resolveIgniteInto(
        { ...rawCard, name: compiled.name },
        allWithIds,
        linkRegistry
      );
    }
    compiled.ignitedFrom = resolveIgnitedFrom(
      { ...rawCard, name: compiled.name, type: compiled.type },
      allWithIds
    );
  }

  // 5a. Stamp slugs. The slug is a card's persistent identifier: the runtime
  //     cardId is a name-sorted compile-time index that shifts whenever cards
  //     are added or renamed, so everything persisted outside a running game
  //     (deck collections, starter decks) references cards by slug. A slug
  //     collision would silently merge two cards, so it fails the compile the
  //     same way a duplicate name does. Relations (5b) resolve text links and
  //     machine references through slugs, so they are stamped first.
  const seenSlugs = new Map();
  for (const card of compiledCards) {
    const slug = normalizeName(card.name);
    const owner = seenSlugs.get(slug);
    if (owner !== undefined) {
      throw new Error(`Duplicate card slugs: "${slug}" ("${owner}" and "${card.name}")`);
    }
    seenSlugs.set(slug, card.name);
    card.slug = slug;
  }

  // 5b. Stamp relations. Text links and machine-readable references were
  //     resolved during compilation; the recursive closure needs final
  //     cardIds, so it runs once every cross-reference is in place. A card
  //     also inherits the mentions of the shared catalog copy it carries or
  //     names (attributes, printed traits, positions, conditions it applies,
  //     glossary entries it links), which joins the mention edge as if the
  //     copy were its own.
  const catalogCopy = compileSharedCatalogCopy(linkRegistry);
  const catalogMentions = packageCatalogMentions(compiledCards, rawCards, {
    mentions: buildCatalogMentions(catalogCopy),
  });
  stampRelatedCards(compiledCards, catalogMentions);

  // 6. Clean up temporary fields
  const finalCards = compiledCards.map(cleanCompiled);

  // 7. Stamp artwork paths. The artwork contract binds `<slug>.png` files in
  //    the artworks directory to the card whose name produces that slug (the
  //    same derivation that names the YAML source). Cards without a file stay
  //    fieldless, matching cleanCompiled's sparse optional-field convention;
  //    gaps and orphans are reported by checkArtworks, not failed here.
  //    Slugs were stamped in 5a, so the artwork contract binds against them.
  const artworkStems = await listArtworkStems(artDir);
  for (const card of finalCards) {
    const stem = normalizeName(card.name);
    if (artworkStems.has(stem)) {
      card.artworkPath = `/assets/images/artworks/${stem}.png`;
    }
  }

  // 8. Convert to keyed object (by cardId as string), failing on any
  //    identity collision instead of silently shadowing an entry.
  const output = {};
  for (const card of finalCards) {
    const key = String(card.cardId);
    if (Object.prototype.hasOwnProperty.call(output, key)) {
      throw new Error(`Duplicate compiled cardId: ${key} ("${card.name}")`);
    }
    output[key] = card;
  }

  const compiledSchema = JSON.parse(await fs.readFile(schemaPath, "utf-8"));
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validateCompiled = ajv.compile(compiledSchema);

  if (!validateCompiled(output)) {
    const details = (validateCompiled.errors || [])
      .map((error) => `${error.instancePath || "output"}: ${error.message}`)
      .join("\n  ");
    throw new Error(`Compiled card data failed ${path.relative(projectRoot, schemaPath)}:\n  ${details}`);
  }

  return { output, cards: finalCards, catalogCopy, catalogMentions };
}

export async function compileAll(options = {}) {
  const {
    cardsDirectory: cardsDir = cardsDirectory,
    outputPath: outPath = cardsOutputPath,
    runValidate = true,
    artworksDirectory: artDir = artworksDir,
    // The compiled catalog copy is a peer artifact of the card catalog, so the
    // two are written from the same run. A caller that redirects `outputPath`
    // (a test compiling into a temp directory) must redirect these too, or it
    // would overwrite the checked-in artifacts.
    catalogCopyPath: copyPath = catalogCopyPath,
    catalogMentionsPath: mentionsPath = catalogMentionsPath,
  } = options;

  // Source YAML is the only authoring input. Never compile unvalidated cards.
  if (runValidate) {
    execFileSync(process.execPath, [validatorPath], {
      cwd: projectRoot,
      stdio: "inherit",
    });
  }

  const { output, cards: finalCards, catalogCopy, catalogMentions } = await compileCards({
    cardsDirectory: cardsDir,
    compiledSchemaPath: options.compiledSchemaPath,
    artworksDirectory: artDir,
  });

  // Write output. The compiled catalog copy is a peer artifact of the card
  // catalog and ships from the same run, so the two can never drift.
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(output, null, 2) + "\n", "utf-8");

  await fs.mkdir(path.dirname(copyPath), { recursive: true });
  await fs.writeFile(copyPath, serializeArtifact(catalogCopy), "utf-8");
  await fs.writeFile(mentionsPath, serializeArtifact(catalogMentions), "utf-8");

  // Check icons
  const missingIcons = await checkIcons(finalCards);

  // Check artwork coverage (warn-only, like icons)
  const { missing: missingArtworks, orphans: orphanArtworks } = await checkArtworks(finalCards, artDir);

  // Report
  console.log(`${colors.green}✓ Compiled ${finalCards.length} cards to ${path.relative(projectRoot, outPath)}${colors.reset}`);
  console.log(
    `  Shared catalog copy: ${path.relative(projectRoot, copyPath)} ` +
      `(${Object.keys(catalogMentions).length} cards inherit mentions)`
  );

  const units = finalCards.filter((c) => c.type === "unit").length;
  const skills = finalCards.filter((c) => c.type === "skill").length;
  const equipment = finalCards.filter((c) => c.type === "equipment").length;
  console.log(`  Units: ${units}  Skills: ${skills}  Equipment: ${equipment}`);

  const evolveCount = finalCards.filter((c) => c.evolveInto).length;
  const igniteCount = finalCards.filter((c) => c.igniteInto).length;
  if (evolveCount > 0) console.log(`  Evolution chains: ${evolveCount}`);
  if (igniteCount > 0) console.log(`  Ignition chains: ${igniteCount}`);

  if (missingIcons.length > 0) {
    console.log(`\n${colors.yellow}⚠ Missing ${missingIcons.length} icon(s):${colors.reset}`);
    missingIcons.forEach((icon) => console.log(`  - ${icon}`));
  }

  if (missingArtworks.length > 0) {
    console.log(`\n${colors.yellow}⚠ Missing ${missingArtworks.length} artwork(s):${colors.reset}`);
    missingArtworks.forEach((slug) => console.log(`  - ${slug}.png`));
  }

  if (orphanArtworks.length > 0) {
    console.log(`\n${colors.yellow}⚠ Unmatched ${orphanArtworks.length} artwork file(s):${colors.reset}`);
    orphanArtworks.forEach((slug) => console.log(`  - ${slug}.png`));
  }

  return finalCards;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  compileAll().catch((error) => {
    console.error(`${colors.red}Fatal error: ${error.message}${colors.reset}`);
    console.error(error.stack);
    process.exitCode = 1;
  });
}

