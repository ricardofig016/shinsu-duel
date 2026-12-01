/**
 * The free-choice projection of a pending decision for a bot policy.
 *
 * A decision's `candidates` are the ids the seat may still pick and
 * `lockedIds` are engine-committed picks that must never be submitted; a
 * valid resolution chooses between `minChoices` and `maxChoices` of the free
 * ones. Every playstyle resolves decisions through this projection so the
 * view-verifiable contract stays in one place.
 */

import { moveKey } from "../turnOptions.js";

/**
 * @param {object} decision a pending decision as it appears in the seat view
 * @returns {string[]} candidate ids minus the locked ones
 */
export function freeCandidateIds(decision) {
  const locked = new Set(decision?.lockedIds ?? []);
  return (decision?.candidates ?? [])
    .map((candidate) => candidate.id)
    .filter((id) => !locked.has(id));
}

/**
 * @param {object} decision a pending decision as it appears in the seat view
 * @returns {{ min: number, max: number }} the valid choice-count range
 */
export function choiceCountRange(decision) {
  const min = decision?.minChoices ?? 1;
  return { min, max: decision?.maxChoices ?? min };
}

/**
 * Every answer to a decision, in a fixed order: choice counts from the minimum
 * up, and within a count the free candidates' combinations in candidate order.
 * Counts are capped at the free pool, so a pool smaller than the minimum yields
 * the whole pool once rather than nothing.
 *
 * @param {object} decision a pending decision as it appears in the seat view
 * @returns {Generator<{ decisionId: string, choices: string[] }>}
 */
export function* decisionAnswers(decision) {
  const pool = freeCandidateIds(decision);
  const { min, max } = choiceCountRange(decision);
  const low = Math.min(min, pool.length);
  const high = Math.max(low, Math.min(max, pool.length));
  for (let count = low; count <= high; count++) {
    for (const choices of combinations(pool, count)) {
      yield { decisionId: decision.decisionId, choices };
    }
  }
}

/**
 * The first answer `excluded` does not name, or null when every answer was
 * already attempted. The exclusion set is finite, so the scan ends after at
 * most one answer past its size.
 *
 * @param {object} decision a pending decision as it appears in the seat view
 * @param {Set<string>} [excluded] move keys already attempted
 * @returns {{ decisionId: string, choices: string[] }|null}
 */
export function firstOpenAnswer(decision, excluded = new Set()) {
  for (const answer of decisionAnswers(decision)) {
    if (!excluded.has(moveKey(answer))) return answer;
  }
  return null;
}

function* combinations(pool, count, start = 0, prefix = []) {
  if (prefix.length === count) {
    yield [...prefix];
    return;
  }
  for (let index = start; index <= pool.length - (count - prefix.length); index++) {
    prefix.push(pool[index]);
    yield* combinations(pool, count, index + 1, prefix);
    prefix.pop();
  }
}
