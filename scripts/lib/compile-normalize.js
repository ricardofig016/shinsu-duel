import { toCode } from "./code.js";
import { normalizePosition } from "./position-code.js";

/**
 * Authored display vocabulary → compiled codes for the card compiler.
 *
 * Position and attribute display names normalize through the shared maps in
 * `position-code.js` and `attribute-code.js`, which the relation resolver
 * uses too; this module owns the remaining card-field vocabulary.
 */

/**
 * Parse an authored trait string into its compiled `{ code, value }` form.
 *
 * @param {string} raw - authored trait, e.g. "Last One Standing" or "Strong 2"
 * @returns {{ code: string, value: number | null } | null}
 */
export function parseTrait(raw) {
  const str = String(raw).trim();
  const match = /^(.+?)(?:\s+(\d+))?$/i.exec(str);
  if (!match) return null;
  const name = match[1].toLowerCase();
  const value = match[2] ? parseInt(match[2], 10) : null;
  return {
    code: name.replace(/\s+/g, "-"), // matches traits.json keys (e.g. "last-one-standing")
    value: value,
  };
}

export function normalizeCondition(value) {
  return String(value).trim().toLowerCase();
}

export function normalizeTrait(value) {
  return toCode(value);
}

// Position filters in target/predicate descriptors map display names to codes.
// The special kinds (shinheuh/landmark/conduit) are filtered via `kind`/`line`,
// not `position`, so position filters only ever reference the five main positions.
export function normalizePositionFilter(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => normalizePosition(item));
  return normalizePosition(value);
}

export function normalizeAffiliation(value) {
  return toCode(value);
}

export function normalizeRank(value) {
  // Ranks keep their space ("high ranker"), unlike dashed codes.
  return String(value).trim().toLowerCase();
}

export function normalizeKind(value) {
  return toCode(value);
}

export function normalizeLine(value) {
  return String(value).trim().toLowerCase();
}

// Filter fields (affiliation/attribute/rank/position) may be a single value or
// an array expressing OR-matching. Normalize each element the same way.
export function normalizeList(value, fn) {
  if (Array.isArray(value)) return value.map((item) => fn(item));
  return fn(value);
}
