import { MAX_STAGE, MIN_STAGE, parseStage, stageName } from "./stage-name.js";
import { compileTransformationTriggers } from "./compile-nodes.js";
import { linkRegistryFor } from "./compile-link-registry.js";

/**
 * Cross-references between transformation stages. Each resolver runs once
 * every card in the pool has its cardId, and reads the pool as
 * `{ name, cardId, type }` entries.
 *
 * Evolution targets follow the Roman-numeral stage convention in
 * `stage-name.js`; ignition targets are named `"<name> - Ignited"`.
 */

export function resolveEvolveInto(card, allCards, linkRegistry = linkRegistryFor(allCards)) {
  if (card.type !== "unit") return null;
  const evolveTriggers = card.evolve;
  if (!Array.isArray(evolveTriggers) || evolveTriggers.length === 0) return null;

  const current = parseStage(card.name);
  const root = current ? current.root : card.name;
  const stage = current ? current.stage : 1;
  if (stage + 1 > MAX_STAGE) {
    throw new Error(`"${card.name}" is at the maximum evolution stage (${MAX_STAGE}).`);
  }

  const expectedEvolvedName = stageName(root, stage + 1);
  const evolvedCard = allCards.find((c) => c.name === expectedEvolvedName);

  if (!evolvedCard) {
    throw new Error(`Evolution target "${expectedEvolvedName}" for "${card.name}" does not exist.`);
  }
  if (evolvedCard.type !== "unit") {
    throw new Error(`Evolution target "${expectedEvolvedName}" for "${card.name}" must be a unit, got "${evolvedCard.type}".`);
  }

  const triggers = compileTransformationTriggers(evolveTriggers, card.name, "evolve", linkRegistry);

  return {
    triggers,
    cardId: evolvedCard.cardId,
  };
}

export function resolveEvolvedFrom(card, allCards) {
  if (card.type !== "unit") return null;
  const current = parseStage(card.name);
  if (!current) return null;

  const baseName = current.stage === MIN_STAGE
    ? current.root
    : stageName(current.root, current.stage - 1);
  const baseCard = allCards.find((c) => c.name === baseName);
  return baseCard ? baseCard.cardId : null;
}

export function resolveIgniteInto(card, allCards, linkRegistry = linkRegistryFor(allCards)) {
  if (card.type !== "equipment") return null;
  const ignitionTriggers = card.ignition;
  if (!Array.isArray(ignitionTriggers) || ignitionTriggers.length === 0) return null;

  const expectedIgnitedName = card.name + " - Ignited";
  const ignitedCard = allCards.find((c) => c.name === expectedIgnitedName);

  if (!ignitedCard) {
    throw new Error(`Ignition target "${expectedIgnitedName}" for "${card.name}" does not exist or is not equipment.`);
  }

  const triggers = compileTransformationTriggers(ignitionTriggers, card.name, "ignition", linkRegistry);

  return {
    triggers,
    cardId: ignitedCard.cardId,
  };
}

export function resolveIgnitedFrom(card, allCards) {
  if (card.type !== "equipment") return null;
  if (!card.name.toLowerCase().includes(" - ignited")) return null;

  const baseName = card.name.replace(/\s*-\s*ignited\s*/i, "").trim();
  const baseCard = allCards.find((c) => c.name === baseName);
  return baseCard ? baseCard.cardId : null;
}
