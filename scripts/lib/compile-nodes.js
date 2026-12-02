import { toCode } from "./code.js";
import { normalizeAttribute } from "./attribute-code.js";
import {
  normalizeAffiliation,
  normalizeCondition,
  normalizeKind,
  normalizeLine,
  normalizeList,
  normalizePositionFilter,
  normalizeRank,
  normalizeTrait,
} from "./compile-normalize.js";
import { tokenizeSegments } from "../../public/utils/card-text.js";
import dslCatalog from "../../schemas/dsl-catalog.json" with { type: "json" };

// ── Structured DSL node compilation ─────────────────────────────────────────
// Effects, abilities, and passives are authored as structured DSL nodes in
// YAML (see docs/COMPILED_CARD_DSL.md). The compiler validates and normalizes
// them — it never guesses meaning from prose. `raw` is display-only text and
// is preserved verbatim. Human-readable vocab in code-bearing fields is
// normalized to internal codes before the compiled-schema check.

const NESTED_NODE_KEYS = ["effect", "ability", "then", "otherwise"];
const NESTED_DESCRIPTOR_KEYS = ["target", "targets", "card", "source", "if", "trigger", "when", "per_unit"];

// Node ownership — `schemas/dsl-catalog.json` is the canonical inventory of
// DSL discriminators. The compiler refuses any node, trigger, or predicate
// type outside it, so unknown vocabulary fails at the source path that
// introduced it instead of as a late schema error. Nested nodes are checked
// too: `normalizeEffectObject` routes every nested node through `compileNode`.
const CATALOG_NODE_TYPES = new Set([
  ...dslCatalog.structural,
  ...dslCatalog.markers,
  ...dslCatalog.effects,
  ...dslCatalog.modifiers,
  ...dslCatalog.rules,
]);
const CATALOG_TRIGGER_TYPES = new Set(dslCatalog.triggers);
const CATALOG_PREDICATE_TYPES = new Set(dslCatalog.predicates);
const CATALOG_REQUIREMENT_TYPES = new Set(dslCatalog.requirements);
const SIDE_TARGET_TRIGGER_TYPES = new Set(["kill", "silenced"]);

function validateTriggerTarget(trigger, context) {
  if (trigger.target === undefined) return;
  if (!SIDE_TARGET_TRIGGER_TYPES.has(trigger.type)) {
    throw new Error(`${context}.target: trigger type "${trigger.type}" does not accept a target`);
  }
  const target = trigger.target;
  const valid = target && typeof target === "object" && !Array.isArray(target) &&
    Object.keys(target).length === 1 && ["ally", "enemy", "any"].includes(target.side);
  if (!valid) throw new Error(`${context}.target: expected { side: ally | enemy | any }`);
}

export function normalizeEffectObject(obj, context, linkRegistry = null) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error(`${context}: expected an object`);
  }

  const normalized = { ...obj };

  // Authored display text compiles into display segments at the node's own
  // source path, replacing `raw` — the runtime never sees authoring syntax.
  if (obj.raw !== undefined) {
    if (typeof obj.raw !== "string") {
      throw new Error(`${context}.raw: must be a string`);
    }
    normalized.text = tokenizeSegments(obj.raw, `${context}.raw`, linkRegistry);
    delete normalized.raw;
  }

  if (obj.condition !== undefined) normalized.condition = normalizeCondition(obj.condition);
  if (obj.trait !== undefined) normalized.trait = normalizeTrait(obj.trait);
  if (obj.traitNot !== undefined) normalized.traitNot = normalizeTrait(obj.traitNot);
  if (obj.position !== undefined) normalized.position = normalizePositionFilter(obj.position);
  if (obj.affiliation !== undefined) normalized.affiliation = normalizeList(obj.affiliation, normalizeAffiliation);
  if (obj.attribute !== undefined) normalized.attribute = normalizeList(obj.attribute, normalizeAttribute);
  if (obj.rank !== undefined) normalized.rank = normalizeList(obj.rank, normalizeRank);
  if (obj.kind !== undefined) normalized.kind = normalizeKind(obj.kind);
  if (obj.line !== undefined) normalized.line = normalizeLine(obj.line);
  if (obj.series !== undefined) normalized.series = toCode(obj.series);

  // Nested effect nodes: sequence.steps is an array; the rest are single.
  // Each nested node goes through compileNode so its `type` is validated
  // against the catalog at its own source path.
  if (obj.steps !== undefined) {
    if (!Array.isArray(obj.steps)) {
      throw new Error(`${context}.steps: expected an array`);
    }
    normalized.steps = obj.steps.map((step, i) =>
      compileNode(step, `${context}.steps[${i}]`, linkRegistry)
    );
  }
  for (const key of NESTED_NODE_KEYS) {
    if (obj[key] !== undefined) {
      normalized[key] = compileNode(obj[key], `${context}.${key}`, linkRegistry);
    }
  }

  // Descriptor/predicate/trigger objects — recurse only when object-valued
  // (a trigger's string `source` is left as-is).
  for (const key of NESTED_DESCRIPTOR_KEYS) {
    if (obj[key] !== undefined && typeof obj[key] === "object") {
      normalized[key] = normalizeEffectObject(obj[key], `${context}.${key}`, linkRegistry);
    }
  }

  const trigger = obj.trigger;
  if (
    trigger && typeof trigger === "object" && !Array.isArray(trigger) &&
    typeof trigger.type === "string" && !CATALOG_TRIGGER_TYPES.has(trigger.type)
  ) {
    throw new Error(
      `${context}.trigger: unknown trigger type "${trigger.type}" — list it in schemas/dsl-catalog.json and both card schemas`
    );
  }
  if (trigger && typeof trigger === "object" && !Array.isArray(trigger)) {
    validateTriggerTarget(trigger, `${context}.trigger`);
  }
  // `triggers` is the plural form: an effect that fires on more than one event
  // (e.g. a Conduit passive that fires on both round start and activation).
  // Each entry is validated against the trigger catalog and normalized like the
  // singular `trigger`.
  const triggersArr = obj.triggers;
  if (triggersArr !== undefined) {
    if (!Array.isArray(triggersArr)) {
      throw new Error(`${context}.triggers: expected an array`);
    }
    normalized.triggers = triggersArr.map((t, i) => {
      if (!t || typeof t !== "object" || Array.isArray(t)) {
        throw new Error(`${context}.triggers[${i}]: expected a trigger object`);
      }
      if (typeof t.type !== "string" || t.type.trim() === "") {
        throw new Error(`${context}.triggers[${i}]: missing non-empty "type"`);
      }
      if (!CATALOG_TRIGGER_TYPES.has(t.type)) {
        throw new Error(
          `${context}.triggers[${i}]: unknown trigger type "${t.type}" — list it in schemas/dsl-catalog.json and both card schemas`
        );
      }
      validateTriggerTarget(t, `${context}.triggers[${i}]`);
      return normalizeEffectObject(t, `${context}.triggers[${i}]`, linkRegistry);
    });
  }
  const predicate = obj.if;
  if (
    predicate && typeof predicate === "object" && !Array.isArray(predicate) &&
    typeof predicate.type === "string" && !CATALOG_PREDICATE_TYPES.has(predicate.type)
  ) {
    throw new Error(
      `${context}.if: unknown predicate type "${predicate.type}" — list it in schemas/dsl-catalog.json and both card schemas`
    );
  }

  return normalized;
}

export function compileNode(node, context, linkRegistry = null) {
  if (node === null || typeof node !== "object" || Array.isArray(node)) {
    throw new Error(`${context}: expected a structured effect object`);
  }
  if (typeof node.type !== "string" || node.type.trim() === "") {
    throw new Error(`${context}: missing non-empty "type"`);
  }
  if (!CATALOG_NODE_TYPES.has(node.type)) {
    throw new Error(
      `${context}: unknown node type "${node.type}" — list it in schemas/dsl-catalog.json and both card schemas before compiling`
    );
  }
  return normalizeEffectObject(node, context, linkRegistry);
}

export function compileEntries(entries, context, linkRegistry = null) {
  return (entries || []).map((entry, i) => compileNode(entry, `${context}[${i}]`, linkRegistry));
}

// ── Transformation trigger compilation ──────────────────────────────────────
// Evolution and ignition triggers are authored as the same structured trigger
// objects passives use (see docs/COMPILED_CARD_DSL.md). The compiler validates
// each entry's `type` against the catalog at its own source path and
// normalizes code-bearing fields; the runtime never sees authoring syntax.

export function compileTransformationTriggers(entries, cardName, kind, linkRegistry = null) {
  return (entries || [])
    .filter((entry) => entry !== null && entry !== undefined)
    .map((entry, index) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error(
          `${cardName}.${kind}[${index}]: expected a structured trigger object with a "type" and "raw"`
        );
      }
      if (typeof entry.type !== "string" || !CATALOG_TRIGGER_TYPES.has(entry.type)) {
        throw new Error(
          `${cardName}.${kind}[${index}]: unknown trigger type "${entry.type}" — list it in schemas/dsl-catalog.json and both card schemas`
        );
      }
      validateTriggerTarget(entry, `${cardName}.${kind}[${index}]`);
      return normalizeEffectObject(entry, `${cardName}.${kind}[${index}]`, linkRegistry);
    });
}

// ── Requirement compilation ─────────────────────────────────────────────────
// Play/attach requirements are structured check objects (see the requirements
// grammar in docs/COMPILED_CARD_DSL.md). The compiler validates each `type`
// against the catalog and normalizes code-bearing fields; RequirementValidator
// consumes the compiled objects.

export function compileRequirements(entries, cardName, linkRegistry = null) {
  return (entries || []).map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(
        `${cardName}.requirements[${index}]: expected a structured requirement object with a "type" and "raw"`
      );
    }
    if (typeof entry.type !== "string" || !CATALOG_REQUIREMENT_TYPES.has(entry.type)) {
      throw new Error(
        `${cardName}.requirements[${index}]: unknown requirement type "${entry.type}" — list it in schemas/dsl-catalog.json and both card schemas`
      );
    }
    return normalizeEffectObject(entry, `${cardName}.requirements[${index}]`, linkRegistry);
  });
}
