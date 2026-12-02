import { toCode } from "./code.js";
import { ATTRIBUTE_CODES } from "./attribute-code.js";
import { POSITION_CODES } from "./position-code.js";
import { normalizeKeyword, normalizeKind, normalizeLine, parseTrait } from "./compile-normalize.js";
import { compileEntries, compileRequirements } from "./compile-nodes.js";
import { linkRegistryFor } from "./compile-link-registry.js";
import { tokenizeSegments } from "../../public/utils/card-text.js";

// Deck constraints are structured check objects carrying their own authored
// display text; they tokenize like every other DSL node.
function compileDeckConstraints(constraints, cardName, linkRegistry) {
  return (constraints || []).map((constraint, index) => {
    if (!constraint || typeof constraint !== "object" || Array.isArray(constraint)) {
      throw new Error(`${cardName}.deckConstraints[${index}]: expected an object`);
    }
    const compiled = { ...constraint };
    if (compiled.raw !== undefined) {
      if (typeof compiled.raw !== "string") {
        throw new Error(`${cardName}.deckConstraints[${index}].raw: must be a string`);
      }
      compiled.text = tokenizeSegments(compiled.raw, `${cardName}.deckConstraints[${index}].raw`, linkRegistry);
      delete compiled.raw;
    }
    return compiled;
  });
}

/**
 * Compile one source card into its pre-link compiled shape. `cardId` and the
 * evolve/ignite cross-references stay null until the caller assigns ids and
 * resolves them (see `transformation-links.js`); `cleanCompiled` then strips
 * the result to the sparse compiled contract.
 */
export function compileCard(rawCard, allCards, linkRegistry = linkRegistryFor([rawCard])) {
  const type = rawCard.type;
  const cardName = rawCard.name || "<unnamed>";

  // `entryHp` is a unit-only field (a skill or equipment has no battlefield
  // entry to initialize); JSON Schema cannot express the cross-field bound,
  // so both rejections live here.
  if (rawCard.entryHp !== undefined && rawCard.entryHp !== null && type !== "unit") {
    throw new Error(`${cardName}: "entryHp" is only valid on unit cards`);
  }

  // Base fields (shared by all card types)
  const compiled = {
    cardId: null, // assigned after sorting
    type: type,
    name: rawCard.name || "",
    series: rawCard.series ? toCode(rawCard.series) : null,
    sobriquet: rawCard.sobriquet || null,
    cost: rawCard.cost ?? 0,
    keywords: (rawCard.keywords || []).map(normalizeKeyword),
    deckConstraints: compileDeckConstraints(rawCard.deckConstraints, cardName, linkRegistry),
  };

  if (type === "unit") {
    compiled.hp = rawCard.hp ?? 0;
    if (rawCard.entryHp !== undefined && rawCard.entryHp !== null && rawCard.entryHp > compiled.hp) {
      throw new Error(
        `${cardName}: "entryHp" (${rawCard.entryHp}) cannot exceed "hp" (${compiled.hp}) — a unit cannot enter above its max`
      );
    }
    compiled.entryHp = rawCard.entryHp ?? null;
    compiled.rank = rawCard.rank || null;
    compiled.kind = rawCard.kind ? normalizeKind(rawCard.kind) : "standard";
    compiled.line = rawCard.line ? normalizeLine(rawCard.line) : null;

    // Positions — only the five main positions; special kinds have none.
    compiled.positions = (rawCard.positions || []).map((p) => POSITION_CODES[p.toLowerCase()] || toCode(p));
    compiled.rules = compileEntries(rawCard.rules, `${cardName}.rules`, linkRegistry);

    // Traits — { code, value? } objects (value only present for numeric traits)
    const parsedTraits = (rawCard.traits || [])
      .map(parseTrait)
      .filter(Boolean);
    compiled.traits = parsedTraits.map((t) => {
      if (t.value !== null) return { code: t.code, value: t.value };
      return { code: t.code };
    });

    // Attributes
    compiled.attributes = (rawCard.attributes || []).map(
      (a) => ATTRIBUTE_CODES[a.toLowerCase()] || toCode(a)
    );

    // Affiliations
    compiled.affiliations = (rawCard.affiliations || []).map(toCode);

    // Abilities + passives — structured DSL nodes (same shape as effects)
    compiled.abilities = compileEntries(rawCard.abilities, `${cardName}.abilities`, linkRegistry);
    compiled.passives = compileEntries(rawCard.passives, `${cardName}.passives`, linkRegistry);

    // Evolution (computed after all cards have cardIds)
    compiled._evolveRaw = rawCard.evolve || [];
    compiled.evolveInto = null;
    compiled.evolvedFrom = null;

    // Effects/Requirements not applicable to units
    compiled.requirements = [];
    compiled.effects = [];
    compiled.igniteInto = null;
    compiled.ignitedFrom = null;
  }

  if (type === "skill") {
    compiled.requirements = compileRequirements(rawCard.requirements, cardName, linkRegistry);
    compiled.effects = compileEntries(rawCard.effects, `${cardName}.effects`, linkRegistry);

    // Not applicable to skills
    compiled.hp = null;
    compiled.rank = null;
    compiled.positions = [];
    compiled.traits = [];
    compiled.attributes = [];
    compiled.affiliations = [];
    compiled.abilities = [];
    compiled.passives = [];
    compiled.evolveInto = null;
    compiled.evolvedFrom = null;
    compiled.igniteInto = null;
    compiled.ignitedFrom = null;
  }

  if (type === "equipment") {
    compiled.requirements = compileRequirements(rawCard.requirements, cardName, linkRegistry);
    compiled.effects = compileEntries(rawCard.effects, `${cardName}.effects`, linkRegistry);

    // Ignition (computed after all cards have cardIds)
    compiled._ignitionRaw = rawCard.ignition || [];
    compiled.igniteInto = null;
    compiled.ignitedFrom = null;

    // Not applicable to equipment
    compiled.hp = null;
    compiled.rank = null;
    compiled.positions = [];
    compiled.traits = [];
    compiled.attributes = [];
    compiled.affiliations = [];
    compiled.abilities = [];
    compiled.passives = [];
    compiled.evolveInto = null;
    compiled.evolvedFrom = null;
  }

  return compiled;
}

export function cleanCompiled(card) {
  // Remove internal temporary fields
  delete card._evolveRaw;
  delete card._ignitionRaw;

  // Delete optional single-value fields when null (sparse schema)
  if (card.sobriquet === null) delete card.sobriquet;
  if (card.series === null) delete card.series;
  if (card.rank === null) delete card.rank;
  if (card.hp === null) delete card.hp;
  if (card.entryHp === null) delete card.entryHp;
  if (card.line === null) delete card.line;
  if (card.evolveInto === null) delete card.evolveInto;
  if (card.evolvedFrom === null) delete card.evolvedFrom;
  if (card.igniteInto === null) delete card.igniteInto;
  if (card.ignitedFrom === null) delete card.ignitedFrom;
  if (card.keywords && card.keywords.length === 0) delete card.keywords;
  if (!card.rules || card.rules.length === 0) delete card.rules;

  // Positions are meaningful only for standard units; delete when empty
  // (special kinds and non-unit cards have none).
  if (!card.positions || card.positions.length === 0) delete card.positions;

  // Delete type-inappropriate empty arrays (sparse schema)
  // Unit-only arrays — remove from non-unit cards
  if (card.type !== "unit") {
    if (!card.traits || card.traits.length === 0) delete card.traits;
    if (!card.attributes || card.attributes.length === 0) delete card.attributes;
    if (!card.affiliations || card.affiliations.length === 0) delete card.affiliations;
    if (!card.abilities || card.abilities.length === 0) delete card.abilities;
    if (!card.passives || card.passives.length === 0) delete card.passives;
  }
  // Skill/equipment-only arrays
  if (card.requirements && card.requirements.length === 0) delete card.requirements;
  if (card.effects && card.effects.length === 0) delete card.effects;

  return card;
}
