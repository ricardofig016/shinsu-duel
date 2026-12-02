import { buildDeployUnitAction } from "/game/actions.js";
import { matchPlacementSlot, replacesFieldUnit } from "/game/placement.js";
import { clearDragged, draggedHandIndex } from "./dragRecord.js";
import { dropUnwanted, orderChildren } from "./mounted.js";

/**
 * The placement slots mounted in one line container, kept per container and
 * apart from the units' registry: a line holds both, and the unit renderer
 * drops every element it did not mount itself.
 */
const placementZones = new WeakMap();

const placementZonesOf = (lineContainer) => {
  let registry = placementZones.get(lineContainer);
  if (!registry) {
    registry = new Map();
    placementZones.set(lineContainer, registry);
  }
  return registry;
};

/** Every mounted placement slot of the player's own board, in board order. */
const placementSlotEntries = () => {
  const entries = [];
  for (const line of ["frontline", "backline"]) {
    const lineContainer = document.querySelector(`#you-container .${line}-container`);
    entries.push(...placementZonesOf(lineContainer).values());
  }
  return entries;
};

/** Reveal the slots the dragged card may deploy into, and no others. */
export const revealPlacementSlots = (card) => {
  for (const mounted of placementSlotEntries()) {
    mounted.element.classList.toggle("hidden", !matchPlacementSlot(card, mounted.slot));
  }
};

/** Hide every placement slot again: a slot shows only while a card is dragged. */
export const hidePlacementSlots = () => {
  for (const mounted of placementSlotEntries()) mounted.element.classList.add("hidden");
};

/**
 * One drop target per placeable slot per line, built from the placement
 * registry and the board the last snapshot described. A position slot sends the
 * position code it names; a kind slot selects a line-targeted kind and sends its
 * own code, which the engine ignores for a non-standard kind — the resolved line
 * decides the destination.
 *
 * Idempotent, and re-run on every snapshot: the landmark slot carries whether a
 * drop on it replaces the landmark already on the field, which is board state.
 * Slots are reconciled like every other mounted element, so a slot keeps its
 * element across snapshots and a second snapshot leaves exactly one element per
 * placeable thing.
 */
export const prepareBoard = (placement, state, emitAction) => {
  const fieldUnits = ["frontline", "backline"].flatMap((line) => state?.you?.field?.[line] ?? []);
  for (let line of ["frontline", "backline"]) {
    const lineContainer = document.querySelector(`#you-container .${line}-container`);
    const registry = placementZonesOf(lineContainer);
    const wanted = new Set();
    const order = [];
    for (let slot of placement?.[line] ?? []) {
      const key = `${slot.kind}:${slot.code}`;
      wanted.add(key);
      let mounted = registry.get(key);
      if (!mounted) {
        const dropZoneContainer = document.createElement("div");
        dropZoneContainer.classList.add("position-drop-zone", "container-horizontal", "hidden");
        dropZoneContainer.dataset.positionCode = slot.code;
        dropZoneContainer.dataset.slotKind = slot.kind;
        // only set background-image when iconPath is present and valid to avoid
        // requesting invalid URLs
        const iconDiv = document.createElement("div");
        iconDiv.classList.add("position-drop-zone-icon");
        if (
          typeof slot.iconPath === "string" &&
          slot.iconPath.trim() !== "" &&
          slot.iconPath !== "undefined" &&
          slot.iconPath !== "null"
        ) {
          iconDiv.style.backgroundImage = `url(${slot.iconPath})`;
        }
        dropZoneContainer.appendChild(iconDiv);
        // the slot's code is read at drop time, like the hand index, so a
        // reconciled element always drops what it currently stands for
        dropZoneContainer.addEventListener("mouseup", () => {
          const handIndex = draggedHandIndex("unit");
          if (handIndex === null) return;
          emitAction(buildDeployUnitAction(handIndex, dropZoneContainer.dataset.positionCode));
          clearDragged();
        });
        lineContainer.appendChild(dropZoneContainer);
        mounted = { element: dropZoneContainer, slot };
        registry.set(key, mounted);
      }
      // the registry is the authority for what a slot accepts, so a reused
      // element reads the slot of this snapshot
      mounted.slot = slot;
      mounted.element.classList.toggle("replacing-landmark", replacesFieldUnit(slot, fieldUnits));
      order.push(mounted.element);
    }
    dropUnwanted(registry, wanted);
    // units lead the line container so the placement slots stay at the end,
    // exactly as the unit renderer orders it
    const units = [...lineContainer.children].filter((child) =>
      child.classList.contains("unit-card-horizontal-component")
    );
    orderChildren(lineContainer, units, order);
  }
};
