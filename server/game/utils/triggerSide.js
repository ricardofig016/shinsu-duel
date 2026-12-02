/**
 * Whether `otherOwner` satisfies a trigger side descriptor relative to
 * `owner`: `ally` is the same player, `enemy` the opposing player, and `any`
 * or no side has no constraint. An unknown `otherOwner` matches only no
 * constraint.
 *
 * @param {"ally"|"enemy"|"any"|undefined} side
 * @param {string} owner
 * @param {string|null|undefined} otherOwner
 * @returns {boolean}
 */
export function matchesRelativeSide(side, owner, otherOwner) {
  if (!side || side === "any") return true;
  if (otherOwner === undefined || otherOwner === null) return false;
  return side === "ally" ? otherOwner === owner : otherOwner !== owner;
}
