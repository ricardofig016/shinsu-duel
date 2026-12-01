import shuffle from "../../game/utils/shuffle.js";
import { choiceCountRange, freeCandidateIds } from "./decisions.js";
import { moveKey, projectTurnOptions } from "../turnOptions.js";

const PASS = { type: "pass-turn-action", data: {} };

/**
 * How much Drunk favors each move category, highest first. A category's
 * chance is its weight over the summed weights of the categories that still
 * have a move, so every category stays reachable and pass is never weighed.
 * A fire charge is the Hwayeomsa core ability, so it counts as an ability.
 */
export const CATEGORY_WEIGHTS = Object.freeze({
  ability: 5,
  skill: 4,
  equip: 3,
  deploy: 2,
  switch: 1,
});

const CATEGORY_OF = Object.freeze({
  "use-ability-action": "ability",
  "generate-fire-charge-action": "ability",
  "play-skill-action": "skill",
  "equip-equipment-action": "equip",
  "deploy-unit-action": "deploy",
  "switch-position-action": "switch",
});

/**
 * The "Drunk" playstyle: each turn a weighted random move category, then a
 * uniformly random move within it; each decision a random valid subset.
 *
 * The pool comes from `server/bots/turnOptions.js`, the one projection of the
 * engine's action preconditions, so this playstyle owns no candidate logic of
 * its own — it only chooses. Picking the category first keeps a hand full of
 * deploy and switch variants from drowning out the rarer abilities and skills.
 * Pass does nothing, so it is held back until it is the only move left.
 */
export default class DrunkPlaystyle {
  /**
   * Choose the turn action from the seat view.
   *
   * @param {object} view the seat's redacted state view
   * @param {{ next(): number }} rng seeded rng
   * @param {Set<string>} [excluded] move keys already offered this snapshot
   * @returns {{ type: string, data: object }} a player action without identity fields
   */
  decideTurn(view, rng, excluded = new Set()) {
    return this.#pick(view, rng, excluded);
  }

  /**
   * Choose the next move after a refusal: the same pool, minus everything
   * already attempted, through the same selection. The pool is finite, so a
   * seat whose every move is refused drains to a pass.
   *
   * @param {object} view the seat's redacted state view
   * @param {Set<string>} excluded move keys already offered this snapshot
   * @param {{ next(): number }} rng seeded rng
   * @returns {{ type: string, data: object }} a player action without identity fields
   */
  resolveRetry(view, excluded, rng) {
    return this.#pick(view, rng, excluded);
  }

  /**
   * Resolve a pending decision owned by the seat.
   *
   * @param {object} decision the pending decision from the seat view
   * @param {{ next(): number }} rng seeded rng
   * @returns {{ decisionId: string, choices: string[] }}
   */
  resolveDecision(decision, rng) {
    const pool = freeCandidateIds(decision);
    const { min, max } = choiceCountRange(decision);
    const high = Math.min(max, pool.length);
    const count = Math.min(min, pool.length) + Math.floor(rng.next() * (high - Math.min(min, pool.length) + 1));
    return { decisionId: decision.decisionId, choices: shuffle([...pool], rng).slice(0, count) };
  }

  /**
   * A weighted category pick over the moves `excluded` does not name, then a
   * uniform pick within the category. Pass is the answer when no other move
   * is left.
   */
  #pick(view, rng, excluded) {
    const attempted = excluded instanceof Set ? excluded : new Set(excluded ?? []);
    const remaining = projectTurnOptions(view).filter((move) => !attempted.has(moveKey(move)));

    const byCategory = new Map();
    for (const move of remaining) {
      const category = CATEGORY_OF[move.type];
      if (!category) continue;
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category).push(move);
    }
    if (byCategory.size === 0) return PASS;

    const categories = Object.keys(CATEGORY_WEIGHTS).filter((category) => byCategory.has(category));
    const moves = byCategory.get(weightedPick(categories, rng));
    return moves[Math.min(moves.length - 1, Math.floor(rng.next() * moves.length))];
  }
}

function weightedPick(categories, rng) {
  const total = categories.reduce((sum, category) => sum + CATEGORY_WEIGHTS[category], 0);
  let roll = rng.next() * total;
  for (const category of categories) {
    roll -= CATEGORY_WEIGHTS[category];
    if (roll < 0) return category;
  }
  return categories[categories.length - 1];
}
