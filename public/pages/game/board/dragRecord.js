/**
 * The hand card being dragged, as `{ kind, handIndex }`, or null. Only one card
 * drags at a time, and each drop target reads the record for its own kind: a
 * unit drop zone answers only to a unit, the opponent's side only to a skill,
 * your units only to an equipment.
 */
let dragged = null;

export const setDragged = (kind, handIndex) => {
  dragged = { kind, handIndex };
};

/** The dragged card's hand index when the drag is of `kind`, else null. */
export const draggedHandIndex = (kind) => (dragged?.kind === kind ? dragged.handIndex : null);

/**
 * Every drag ends by clearing the record a drop target did not consume. A
 * release that lands on nothing is still the end of that drag, and a record
 * left behind makes the next click anywhere on the board read as that card's
 * drop.
 */
export const clearDragged = () => {
  dragged = null;
};
