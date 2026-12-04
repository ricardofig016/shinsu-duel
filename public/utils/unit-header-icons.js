/**
 * The header-icon list a card face shows for a unit's printed features and its
 * attachments.
 *
 * Both card faces state the same thing: they draw the icons in the same
 * canonical order and explain each one through the same tooltip. Only their
 * presentation differs — the vertical card lays them out on the right of its
 * title row, the horizontal card hangs them as ribbons off its top edge. This
 * module owns the list, so neither face can drift from the other, and the
 * vertical card's back face reads the same list for its sections.
 *
 * The builders read a flattened view model, glossary, and optional card
 * catalog. Neither the builders nor the catalog loader touch the DOM.
 *
 * One descriptor is `{ kind, iconPath, title, texts, gameTexts }`: `texts` is
 * the tooltip's list (the game text, then the flavor that explains it, which
 * the tooltip ordering rule fixes) and `gameTexts` is the card's own copy
 * alone, which is what the card back shows.
 */

import { getCardCatalog } from "./card-catalog.js";
import { buildCardListEntry, buildCatalogEntryParts, buildEntryTitle, buildProseEntry } from "./tooltip-entries.js";

/**
 * The concept clauses of the list, in the order the card-vertical header draws
 * them. Each names the glossary concept that explains it, the icon it draws,
 * the card-view field that carries its printed text, and how one entry of that
 * field states its display segments. A trigger field holds one segment list
 * per entry; a passive ability and a requirement hold an object whose `text`
 * is that list, the requirement stating the compiled `check` beside it.
 */
const CLAUSES = [
  { concept: "evolve", iconPath: "/assets/icons/other/evolve.png", field: "evolveTriggers", textOf: (entry) => entry },
  { concept: "ignition", iconPath: "/assets/icons/other/ignition.png", field: "igniteTriggers", textOf: (entry) => entry },
  { concept: "passives", iconPath: "/assets/icons/other/passive.png", field: "passiveAbilities", textOf: (entry) => entry?.text },
  { concept: "requirements", iconPath: "/assets/icons/other/requirements.png", field: "requirements", textOf: (entry) => entry?.text },
];

/** One icon for a unit's equipment attachments, whatever they are. */
const EQUIPMENT_ICON = "/assets/icons/other/equipment.png";

const isAttachmentName = (name) => typeof name === "string" && name.trim() !== "";

const isUsablePath = (path) =>
  typeof path === "string" && path.trim() !== "" && path !== "undefined" && path !== "null";

/**
 * A clause's text from the card view, as tooltip entries. The clause names the
 * field that holds its prose and how one entry of that field states it, so no
 * caller restates either.
 */
const textForClause = (model, { field, textOf }) => {
  const value = model?.[field];
  if (!Array.isArray(value) || value.length === 0) return [];
  return value.map((item) => ({ segments: textOf(item) }));
};

/** A tooltip's text list: the game-relevant entries, then the flavor entry. */
const tooltipTexts = (gameTexts, flavor) => (flavor ? [...gameTexts, flavor] : [...gameTexts]);

/** One clause of the list: the card's printed text for that concept, then the
 * glossary's italic description of it (the glossary name titles the tooltip).
 * The card's text is the game-relevant part, so it leads and the concept
 * follows it. Null when there is nothing to explain, so the caller contributes
 * no icon.
 */
const conceptClause = (concepts, { concept, iconPath }, texts) => {
  const copy = concepts?.[concept];
  if (!copy || texts.length === 0) return null;
  return {
    kind: concept,
    iconPath,
    title: copy.name,
    texts: tooltipTexts(texts, buildProseEntry(copy.description, "italic")),
    gameTexts: texts,
  };
};

/**
 * The card's printed features as one display list: a single equipment icon for
 * any number of attachments, then one icon per attribute in the canonical
 * order the card view delivers, then evolve, ignition, passive abilities, and
 * requirements. Each entry carries the tooltip that explains it; an entry
 * without an icon to draw is dropped, because a card face cannot render it.
 *
 * @param {object} model a flattened card or unit view
 * @param {object|null} glossary the `/glossary` payload, when it loaded
 * @param {Map<string, object>} [cardsByName] catalog views indexed by lowercase name
 */
export const buildUnitHeaderIcons = (model, glossary, cardsByName) => {
  const concepts = glossary?.concepts ?? null;
  const entries = [];
  const add = (entry) => {
    if (isUsablePath(entry.iconPath) && entry.title) entries.push(entry);
  };

  const attachments = (model?.equipmentAttachments ?? []).filter(isAttachmentName);
  if (attachments.length > 0) {
    const texts = [buildCardListEntry(attachments.map((name) => ({
      name,
      slug: cardsByName?.get(name.toLowerCase())?.slug,
    })))];
    add({
      kind: "equipment",
      iconPath: EQUIPMENT_ICON,
      title: glossary?.types?.equipment?.name ?? "Equipment",
      texts,
      gameTexts: texts,
    });
  }

  for (const attribute of model?.attributes ?? []) {
    const { gameTexts, flavor } = buildCatalogEntryParts(attribute);
    add({
      kind: "attribute",
      iconPath: attribute.iconPath,
      title: buildEntryTitle(attribute),
      texts: tooltipTexts(gameTexts, flavor),
      gameTexts,
    });
  }

  for (const clause of CLAUSES) {
    const texts = textForClause(model, clause);
    if (texts.length === 0) continue;
    const entry = conceptClause(concepts, clause, texts);
    if (entry) add(entry);
  }

  return entries;
};

export const loadUnitHeaderIcons = async (model, glossary) => {
  const catalog = model?.equipmentAttachments?.some(isAttachmentName)
    ? await getCardCatalog().catch(() => null)
    : null;
  return buildUnitHeaderIcons(model, glossary, catalog?.byName);
};

/**
 * The card's header information as the sections its back face shows: one
 * section per header icon, in the same canonical order, labeled with that
 * icon's own tooltip title and carrying only the card's game-relevant text.
 * Equipment attachments describe runtime state, not the card, so they stay off
 * the back. A section whose entry states no game text has nothing to say and is
 * dropped; a card left with no sections returns [], which is how the back knows
 * the card has nothing to turn over for.
 *
 * @param {object} model a flattened card or unit view
 * @param {object|null} glossary the `/glossary` payload, when it loaded
 * @returns {Array<{ title: string, texts: object[] }>}
 */
export const buildCardBackSections = (model, glossary) =>
  buildUnitHeaderIcons(model, glossary)
    .filter((entry) => entry.kind !== "equipment")
    .map((entry) => ({ title: entry.title, texts: entry.gameTexts }))
    .filter((section) => section.texts.length > 0);
