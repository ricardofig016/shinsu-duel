import ActionHandler from "../ActionHandler.js";
import RequirementValidator from "../services/RequirementValidator.js";
import ShinsuService from "../services/ShinsuService.js";
import CombatSlotService from "../services/CombatSlotService.js";
import KeywordResolver from "../services/KeywordResolver.js";
import EVT from "../EventCatalog.js";
import { playbackUnit, recordMatchStep } from "../MatchPlayback.js";
import { resolveEffect } from "../EffectResolver.js";

/**
 * Use a unit's compiled DSL ability.
 */
export default class UseAbilityAction extends ActionHandler {
  static schema = {
    source: "string",
    username: "string",
    unitId: "string",
    abilityCode: "string",
  };
  static sourceAccess = { player: true, debug: false, system: false };

  /**
   * Resolve an abilityCode into its DSL and provenance.
   *
   * Native abilities are addressed by numeric index into `card.abilities`.
   * Abilities granted at runtime (e.g. by equipment via `grant_ability`) are
   * resolved through the authoritative AbilityRegistry.
   */
  static resolveAbility(gameState, unit, abilityCode) {
    if (typeof abilityCode === "string" && abilityCode.startsWith("granted:")) {
      return gameState._abilityRegistry.resolve(unit.id, abilityCode);
    }

    const abilityIndex = Number(abilityCode);
    const ability = unit.card.abilities?.[abilityIndex];
    if (!Number.isInteger(abilityIndex) || !ability) return null;
    return { ability, sourceType: "unit", sourceId: unit.id };
  }

  validate(data, gameState) {
    super.validate(data);
    const { username, unitId, abilityCode } = data;
    const playerState = gameState.playerStates[username];

    if (!playerState) throw new Error(`Player ${username} not found.`);
    if (gameState.currentTurn !== username) throw new Error("It's not your turn.");

    const unit = [...playerState.field.frontline, ...playerState.field.backline].find((u) => u.id === unitId);
    if (!unit) throw new Error(`Unit ${unitId} not found in your field.`);

    const resolved = UseAbilityAction.resolveAbility(gameState, unit, abilityCode);
    if (!resolved) throw new Error("Invalid abilityCode.");
    const { ability } = resolved;
    if (ability.position && ability.position !== unit.placedPositionCode) {
      throw new Error(`Ability requires the ${ability.position} position.`);
    }
    if (gameState.modifierStack.has(unit.id, "condition", "stunned")) {
      throw new Error("A Stunned unit cannot use abilities.");
    }

    const keywords = UseAbilityAction.effectiveKeywords(gameState, unit, ability);
    const isFree = keywords.has("free");

    const isShinheuh = unit.card.kind === "shinheuh";
    // Free is the keyword that stops an ability spending a combat slot, and a
    // Shinheuh combat slot is a combat slot (RULES.md §Shinheuh 3, §Combat
    // Slots 4). A non-Free Shinheuh ability still requires its own slot.
    if (!isFree) {
      if (isShinheuh) {
        if (!CombatSlotService.isShinheuhSlotAvailable(playerState)) throw new Error("Shinheuh combat slot is unavailable.");
      } else {
        const slot = playerState.combatSlots?.[unit.placedPositionCode];
        if (slot && !slot.available) throw new Error(`Combat slot for ${unit.placedPositionCode} is already used this round.`);
      }
    }

    const baseCost = ability.type === "spend_shinsu" ? ability.amount : 0;
    const heavy = gameState.modifierStack.getEffective(unit.id, "condition", "heavy");
    const abilityCost = baseCost + heavy;
    if (!ShinsuService.canAfford(playerState, abilityCost)) throw new Error("Not enough shinsu to use this ability.");
    RequirementValidator.validate(ability.requirements, { gameState, username, sourceUnit: unit, card: unit.card });
    return true;
  }

  /**
   * The effective keyword set for a unit, optionally using `ability`.
   *
   * Delegates to the shared `KeywordResolver`, so the keywords this action
   * acts on are the same set the seat view projects. `ability` is omitted by
   * callers that only want the unit's own keywords.
   */
  static effectiveKeywords(gameState, unit, ability = null) {
    return KeywordResolver.resolve(gameState, unit, ability);
  }

  execute(data, gameState) {
    const { username, unitId, abilityCode } = data;
    const playerState = gameState.playerStates[username];
    const unit = gameState._findUnit(unitId);
    const { ability } = UseAbilityAction.resolveAbility(gameState, unit, abilityCode);

    const keywords = UseAbilityAction.effectiveKeywords(gameState, unit, ability);
    const isFree = keywords.has("free");
    const isQuick = keywords.has("quick");

    const playbackCause = { kind: "ability", unit: playbackUnit(unit), abilityCode };
    recordMatchStep(gameState, "ability.started", { owner: username, unit: playbackCause.unit, ...(String(abilityCode).startsWith("granted:") ? {} : { abilityCode }) });
    gameState.markAbilityUsed(unitId);

    const isShinheuh = unit.card.kind === "shinheuh";
    // Mirrors validate: a Free ability spends no combat slot of either shape.
    if (!isFree) {
      if (isShinheuh) {
        CombatSlotService.consumeShinheuhSlot(playerState, gameState.eventBus);
      } else {
        CombatSlotService.consume(playerState, unit.placedPositionCode, gameState.eventBus);
      }
    }

    const baseCost = ability.type === "spend_shinsu" ? ability.amount : 0;
    const heavy = gameState.modifierStack.getEffective(unit.id, "condition", "heavy");
    if (heavy > 0) ShinsuService.spend(playerState, heavy, gameState.eventBus);
    const poison = gameState.modifierStack.getEffective(unit.id, "condition", "poisoned");
    const context = { emitChild: (eventName, payload) => gameState.eventBus.emit(eventName, payload) };

    const extra = {
      owner: username,
      sourceId: unit.id,
      sourceUnit: unit,
      sourceOwner: username,
      targetOwner: gameState.usernames.find((candidate) => candidate !== username),
      applyAbilityAugments: true,
      playbackCause,
    };

    // `modify_repeat`: the ability's effect resolves `repeat` times total,
    // but its shinsu cost is paid only once (cost is spent by `spend_shinsu`).
    // Each trigger is a fresh "use", so the `modify_ability` augment dedupe
    // Set is reset before each trigger (augments apply once per trigger).
    // Within a single trigger the Set is shared across all of that trigger's
    // steps, so a multi-step ability still applies each augment once.
    const repeat = gameState.modifierStack.getRepeat(unit);
    const effectPart = ability.type === "spend_shinsu" ? ability.effect : ability;
    const effects = [ability];
    for (let i = 1; i < Math.max(1, repeat); i++) effects.push(effectPart);

    const resolveTrigger = (index) => {
      if (index >= effects.length) return;
      extra.abilityAugmentedTargets = new Set();
      const result = resolveEffect(effects[index], context, gameState, extra);
      if (result?.pending) {
        gameState.appendPendingDecisionContinuation(() => resolveTrigger(index + 1));
      } else {
        resolveTrigger(index + 1);
      }
    };
    resolveTrigger(0);

    gameState.completeActionAfterDecision(() => {
      gameState.eventBus.emit(EVT.UNIT_ABILITY_USED, { username, unitId, abilityCode, quick: isQuick, free: isFree });
      if (poison > 0 && unit.isAlive()) {
        const poisonContext = { emitChild: (eventName, payload) => gameState.eventBus.emit(eventName, payload) };
        const cause = { kind: "condition", key: "poisoned", unit: playbackUnit(unit) };
        recordMatchStep(gameState, "condition.ticked", { unit: cause.unit, key: cause.key });
        resolveEffect({ type: "deal_damage", amount: poison, targetId: unit.id, raw: "Poisoned" }, poisonContext, gameState, {
          sourceId: unit.id,
          sourceUnit: unit,
          sourceOwner: username,
          targetOwner: username,
          damageCause: "condition",
          playbackCause: cause,
        });
      }
      if (!isQuick) gameState.endTurn();
    });
  }
}
