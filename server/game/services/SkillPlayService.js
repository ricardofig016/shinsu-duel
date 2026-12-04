import { resolveEffects } from "../EffectResolver.js";
import Card from "../Card.js";
import { playbackCard } from "../MatchPlayback.js";
import EVT from "../EventCatalog.js";

/**
 * Announce-and-resolve segment shared by every skill play.
 *
 * One definition of "play a skill": record the play on the game-long
 * skills-played counter (evolution triggers read it), emit `SKILL_APPLIED` as
 * `{ owner, cardName, card }`, resolve the card's effect nodes with the
 * caller's `extra`, then emit `SKILL_TARGET_RESOLVED` once for each living
 * unit an effect targeted. Target events wait for any decision the play opens.
 * The player path (`PlaySkillAction`) and synthetic plays
 * (`PlayJeonsulBaangHandler`) both delegate here, so subscribers see the same
 * payload shapes regardless of who played the card.
 *
 * Static service in the `UnitService`/`ZoneService` style. The EffectResolver
 * import is circular (resolver → handler → this service) and safe because
 * resolution runs at call time, mirroring PassiveManager.
 */
export default class SkillPlayService {
  /**
   * Announce a skill play, then resolve its effects.
   *
   * @param {import('../GameState.js').default} gameState
   * @param {object} context — EventBus EventContext (announce goes out via emitChild)
   * @param {object} request
   * @param {Card} request.card — the played card instance
   * @param {Array<object>} [request.effects] — effect nodes to resolve; defaults to `card.effects`
   * @param {string} request.owner — username of the playing (or owning) player
   * @param {object} [request.extra] — extra payload merged into each resolved effect
   * @returns {*} resolveEffects result
   */
  static play(gameState, context, request) {
    const { card, effects, owner, extra } = request || {};
    if (!(card instanceof Card)) {
      throw new Error("SkillPlayService: request.card must be a Card instance");
    }
    if (!owner) throw new Error("SkillPlayService: request.owner is required");

    // The counter is recorded before the announcement so every subscriber —
    // execute- or post-phase — observes the play it is reacting to.
    gameState.recordSkillPlayed(owner);
    const play = { owner, cardName: card.name, card };
    context.emitChild(EVT.SKILL_APPLIED, play);

    const targetIds = new Set();
    const pendingBefore = gameState.pendingDecision;
    const results = resolveEffects(effects ?? card.effects, context, gameState, {
      ...extra,
      playbackCause: { kind: "skill", owner, card: playbackCard(card) },
      onUnitTargetResolved: (targetId) => targetIds.add(targetId),
    });

    const publishTargets = () => {
      for (const targetId of targetIds) {
        if (gameState._findUnit(targetId)) {
          context.emitChild(EVT.SKILL_TARGET_RESOLVED, { ...play, targetId });
        }
      }
    };
    if (gameState.pendingDecision && gameState.pendingDecision !== pendingBefore) {
      gameState.appendPendingDecisionContinuation(publishTargets);
    } else {
      publishTargets();
    }
    return results;
  }
}
