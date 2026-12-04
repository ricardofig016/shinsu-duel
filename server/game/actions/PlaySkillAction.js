import ActionHandler from "../ActionHandler.js";
import ZoneService from "../services/ZoneService.js";
import ShinsuService from "../services/ShinsuService.js";
import RequirementValidator from "../services/RequirementValidator.js";
import SkillPlayService from "../services/SkillPlayService.js";
import ModifierService from "../services/ModifierService.js";

/** Plays a one-shot skill through the DSL effect resolver. */
export default class PlaySkillAction extends ActionHandler {
  static schema = {
    source: "string",
    username: "string",
    handId: "number",
  };
  static sourceAccess = { player: true, debug: false, system: false };

  validate(data, gameState) {
    super.validate(data);
    const player = gameState.playerStates[data.username];
    if (!player) throw new Error(`Player ${data.username} not found.`);
    if (gameState.currentTurn !== data.username) throw new Error("It's not your turn.");
    const card = player.hand[data.handId];
    if (!card || card.type !== "skill") throw new Error("Card is not a skill or not in hand.");
    if (!ShinsuService.canAfford(player, ModifierService.getEffectiveCost(card, data.username, gameState))) {
      throw new Error("Not enough shinsu to play this skill.");
    }
    RequirementValidator.validate(card.requirements, { gameState, username: data.username, card });
  }

  execute(data, gameState) {
    const player = gameState.playerStates[data.username];
    const card = ZoneService.removeFromHand(player, data.handId);
    const cost = ModifierService.getEffectiveCost(card, data.username, gameState);
    ShinsuService.spend(player, cost, gameState.eventBus);
    gameState.recordCardPlayed(data.username);

    const effectContext = {
      emitChild: (eventName, payload) => gameState.eventBus.emit(eventName, payload),
    };
    const extra = {
      owner: data.username,
      sourceId: card.id,
      sourceOwner: data.username,
      targetOwner: gameState.usernames.find((username) => username !== data.username),
    };

    // repeat_play: "the next time you play X, play it N more times". Consume the
    // queued repeats BEFORE the announce so SKILL_APPLIED observers see the
    // play's full effect count, and flatten every repetition into one ordered
    // effect list so pending-decision deferral stays uniform across the
    // original play and every repeat.
    const repeats = gameState.consumeRepeatPlays(data.username, card.name);
    const totalEffects = [];
    for (let i = 0; i < 1 + repeats; i++) totalEffects.push(...card.effects);

    SkillPlayService.play(gameState, effectContext, {
      card,
      effects: totalEffects,
      owner: data.username,
      extra,
    });

    gameState.completeActionAfterDecision(() => {
      ZoneService.discard(player, card);
      gameState.endTurn();
    });
  }
}
