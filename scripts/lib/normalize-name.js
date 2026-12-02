/**
 * Canonical card slug: the lowercase snake_case derivation shared by every
 * consumer that needs a stable, human-readable card identifier.
 *
 * Consumers:
 * - card-validate.js enforces that each card's YAML file is named
 *   `<slug>.yml`, making the slug the enforced on-disk identity.
 * - card-create.js scaffolds new card files with the same rule.
 * - card-compile.js stamps each card's slug and matches artwork files named
 *   `<slug>.png`; asset-checks.js reports artwork gaps and orphans.
 *
 * "Ha Yuri Zahard" → "ha_yuri_zahard"
 * "Woon's Hammer" → "woons_hammer"
 *
 * @param {string} rawName - card display name, e.g. "Twenty-Fifth Baam"
 * @returns {string} slug, e.g. "twenty_fifth_baam"
 */
export function normalizeName(rawName) {
  return rawName
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}
