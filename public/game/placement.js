/**
 * The board's placement rules, read against the placement registry the
 * positions route serves. No DOM access here.
 */

/**
 * Whether one placement slot accepts the card being dragged. A slot selects a
 * kind — a position slot selects `standard`, a kind slot selects its own kind —
 * and the card's resolved deploy lines must take in the line the slot sits on.
 * A standard slot additionally names a position the card prints: a unit printed
 * with the fisherman alone may not be dropped on the scout slot beside it, even
 * though both slots sit on the frontline.
 *
 * This is the board's whole reveal rule. Nothing enumerates a card's printed
 * positions to decide where it may go: the server resolves those into
 * `deployLines`, and the board reads the same answer the engine deploys by.
 */
export const matchPlacementSlot = (card, slot) => {
  const kind = card?.kind ?? "standard";
  if (slot?.kind !== kind) return false;
  if (!(slot.lines ?? []).some((line) => (card?.deployLines ?? []).includes(line))) return false;
  if (kind !== "standard") return true;
  return Object.hasOwn(card.positions ?? {}, slot.code);
};

/**
 * Whether dropping on a slot replaces a unit the player already has on the
 * field. The engine keeps at most one landmark per player and destroys the
 * standing one when the next landmark deploys, so the landmark slot is the one
 * drop that substitutes rather than adds; the board marks it while a landmark
 * is dragged.
 */
export const replacesFieldUnit = (slot, fieldUnits) => {
  if (slot?.kind !== "landmark") return false;
  return (fieldUnits ?? []).some((unit) => (unit.card?.kind ?? "standard") === "landmark");
};
