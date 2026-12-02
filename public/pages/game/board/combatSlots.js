import { addTooltip } from "/utils/component-util.js";
import { buildCombatSlotViewModel, buildShinheuhSlotViewModel } from "/game/viewModels.js";
import { buildPositionTooltipEntries } from "/utils/tooltip-entries.js";
import { dropUnwanted, elementsOf, orderChildren } from "./mounted.js";

// The Shinheuh combat slot is one resource, not tied to a line, so it paints
// the generic Shinheuh icon rather than a shinheuh unit chip's per-line badge
// (public/assets/icons/README.md). Its registry key sits outside the
// `slot-<position code>` family, so no position code can ever claim it.
const SHINHEUH_SLOT_KEY = "shinheuh-slot";
const SHINHEUH_SLOT_ICON_PATH = "/assets/icons/positions/shinheuh.png";

/** One combat slot frame: the icon div the slot's used state paints. */
const buildCombatSlotElement = (code, iconPath) => {
  const slot = document.createElement("div");
  slot.classList.add("combat-slot");
  slot.dataset.positionCode = code;
  const icon = document.createElement("div");
  icon.classList.add("combat-slot-icon");
  icon.style.backgroundImage = `url(${iconPath})`;
  slot.appendChild(icon);
  return slot;
};

/**
 * Combat slots are reconciled like every other mounted element: a slot keeps
 * its element and its tooltip (position copy does not change), and only its
 * used state and its place are updated. The Shinheuh slot is ordered after the
 * five position slots: those are the slots a seat always has, so the rare
 * Shinheuh slot appearing must not move them.
 */
export const renderCombatSlots = (state, positions, glossary) => {
  for (let player of ["you", "opponent"]) {
    const slotsContainer = document.querySelector(`#${player}-container .combat-slots-container`);
    const registry = elementsOf(slotsContainer);
    const wanted = new Set();
    const order = [];
    for (let code of state[player].combatSlotCodes) {
      const key = `slot-${code}`;
      wanted.add(key);
      let mounted = registry.get(key);
      if (!mounted) {
        const position = positions[code];
        const iconPath = position?.iconPath ?? `/assets/icons/positions/${code}.png`;
        const slot = buildCombatSlotElement(code, iconPath);
        slotsContainer.appendChild(slot);
        mounted = { element: slot };
        registry.set(key, mounted);
        addTooltip(slot, position?.name ?? code, buildPositionTooltipEntries(position, glossary), iconPath);
      }
      mounted.element.classList.toggle("used", buildCombatSlotViewModel(state[player], code).used);
      order.push(mounted.element);
    }
    const shinheuh = buildShinheuhSlotViewModel(state[player]);
    if (shinheuh) {
      wanted.add(SHINHEUH_SLOT_KEY);
      let mounted = registry.get(SHINHEUH_SLOT_KEY);
      if (!mounted) {
        const slot = buildCombatSlotElement("shinheuh", SHINHEUH_SLOT_ICON_PATH);
        slotsContainer.appendChild(slot);
        mounted = { element: slot };
        registry.set(SHINHEUH_SLOT_KEY, mounted);
        // The slot carries no line, so the position builder leaves out its line
        // label and keeps the kind's own copy: the Shinheuh name as the title,
        // the Shinheuh description as the body. Without the glossary there is
        // no copy to show, and the slot mounts without a tooltip.
        const kind = glossary?.kinds?.shinheuh;
        if (kind) {
          addTooltip(slot, kind.name, buildPositionTooltipEntries(kind, glossary), SHINHEUH_SLOT_ICON_PATH);
        }
      }
      mounted.element.classList.toggle("used", shinheuh.used);
      order.push(mounted.element);
    }
    dropUnwanted(registry, wanted);
    orderChildren(slotsContainer, order);
  }
};
