/**
 * The bot roster: the single source of every bot's and deck method's id and
 * presentation. The play page renders it, the room API validates a bot pick
 * against it, and the server's playstyle and deck-method registries refuse to
 * start unless they implement exactly these ids. Array order is display order.
 */

export const BOTS = Object.freeze([
  Object.freeze({ id: "whatever", name: "Whatever", blurb: "Passes every turn." }),
  Object.freeze({ id: "drunk", name: "Drunk", blurb: "Plays a valid action at random." }),
]);

export const DECK_METHODS = Object.freeze([
  Object.freeze({ id: "mirror", label: "Mirror mine" }),
  Object.freeze({ id: "generated", label: "Randomly generated" }),
  Object.freeze({ id: "random-owned", label: "Random from my decks" }),
]);

/**
 * @param {string} id a bot id from the roster
 * @returns {{ id: string, name: string, blurb: string }}
 * @throws {Error} when the roster has no such bot
 */
export function getBot(id) {
  const bot = BOTS.find((entry) => entry.id === id);
  if (!bot) throw new Error(`Unknown bot: "${id}"`);
  return bot;
}
