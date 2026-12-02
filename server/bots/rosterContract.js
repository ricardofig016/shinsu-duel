/**
 * Throw unless a registry implements exactly the ids the roster lists.
 *
 * @param {string} kind what the registry holds, named in the error
 * @param {string[]} implemented the registry's ids
 * @param {string[]} listed the roster's ids
 * @throws {Error} naming every missing and every unlisted id
 */
export function assertImplementsRoster(kind, implemented, listed) {
  const missing = listed.filter((id) => !implemented.includes(id));
  const unlisted = implemented.filter((id) => !listed.includes(id));
  if (missing.length === 0 && unlisted.length === 0) return;
  const problems = [];
  if (missing.length > 0) problems.push(`no implementation for ${missing.map((id) => `"${id}"`).join(", ")}`);
  if (unlisted.length > 0) problems.push(`not in the roster: ${unlisted.map((id) => `"${id}"`).join(", ")}`);
  throw new Error(`Bot ${kind} registry does not match the roster: ${problems.join("; ")}.`);
}
