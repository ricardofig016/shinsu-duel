import fs from "node:fs/promises";
import path from "node:path";

import { normalizeName } from "./normalize-name.js";
import { artworksDir, iconsDir } from "./project-paths.js";

/**
 * Warn-only consistency checks between compiled cards and the icon and
 * artwork files the client loads for them. Each check reports gaps; none
 * fails the compile.
 */

/**
 * List the icon files the compiled cards need that do not exist.
 *
 * @param {object[]} cards - cleaned compiled cards
 * @returns {Promise<string[]>} missing paths relative to the icons directory
 */
export async function checkIcons(cards) {
  const missingIcons = [];
  const neededIcons = new Set();

  for (const card of cards) {
    for (const trait of card.traits || []) {
      neededIcons.add(`traits/${trait.code}.png`);
    }
  }

  for (const card of cards) {
    for (const posCode of card.positions || []) {
      neededIcons.add(`positions/${posCode}.png`);
    }
  }

  for (const card of cards) {
    for (const attrCode of card.attributes || []) {
      neededIcons.add(`attributes/${attrCode}.png`);
    }
  }

  // Conditions - check against known list, now in conditions/ folder
  const conditionCodes = [
    "burned", "cursed", "doomed", "exhausted", "frozen",
    "ghost", "heavy", "poisoned", "rooted", "stunned", "weak",
  ];
  for (const code of conditionCodes) {
    neededIcons.add(`conditions/${code}.png`);
  }

  for (const iconPath of neededIcons) {
    const fullPath = path.join(iconsDir, iconPath);
    try {
      await fs.access(fullPath);
    } catch {
      missingIcons.push(iconPath);
    }
  }

  return missingIcons;
}

/**
 * List the slug stems of the top-level artwork files in a directory.
 *
 * Only top-level `.png` files count: `raw/` holds pre-normalization sources
 * and is ignored by construction, as is the pipeline README. A missing
 * directory models as "no artwork exists" rather than a build failure.
 *
 * @param {string} dir - artworks directory
 * @returns {Promise<Set<string>>} filename stems without the .png extension
 */
export async function listArtworkStems(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return new Set();
    throw error;
  }
  const stems = new Set();
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".png")) {
      stems.add(entry.name.replace(/\.png$/, ""));
    }
  }
  return stems;
}

/**
 * Compare compiled cards against the artwork files.
 *
 * Missing: card slugs with no `<slug>.png` in the artworks directory.
 * Orphans: artwork files whose stem matches no card, which almost always
 * means a filename typo or a renamed card.
 *
 * @param {object[]} cards - cleaned compiled cards
 * @param {string} dir - artworks directory
 * @returns {Promise<{ missing: string[], orphans: string[] }>} slug stems,
 *   sorted, ready to be printed as `<slug>.png`
 */
export async function checkArtworks(cards, dir = artworksDir) {
  const stems = await listArtworkStems(dir);
  const missing = [];
  const cardStems = new Set();
  for (const card of cards) {
    const stem = normalizeName(card.name);
    cardStems.add(stem);
    if (!stems.has(stem)) {
      missing.push(stem);
    }
  }
  const orphans = [...stems].filter((stem) => !cardStems.has(stem)).sort();
  return { missing, orphans };
}
