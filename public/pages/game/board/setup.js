import { addTooltip } from "/utils/component-util.js";
import { buildHudTooltipEntries } from "/utils/tooltip-entries.js";
import { buildCombatSlotViewModel, buildUnitViewModel } from "/game/viewModels.js";
import {
  buildEquipEquipmentAction,
  buildGenerateFireChargeAction,
  buildPassTurnAction,
  buildPlaySkillAction,
} from "/game/actions.js";
import { bindDecisionConfirm } from "./decisionPrompt.js";
import { clearDragged, draggedHandIndex } from "./dragRecord.js";
import { alignHandCards } from "./hands.js";
import { bindPeekOverlay, bindPositionChooserDismiss, openPositionChooser } from "./overlays.js";

const findUnit = (state, player, unitId) => {
  for (const line of ["frontline", "backline"]) {
    const unit = state[player].field[line].find((candidate) => candidate.id === unitId);
    if (unit) return unit;
  }
  return null;
};

/**
 * Everything the board mounts or binds once: the tooltips whose copy never
 * changes, and the listeners that outlive a snapshot. Re-binding these on every
 * snapshot would stack handlers and mount a second tooltip per container, so
 * they stay out of the render path; the placement slots, which do re-render,
 * keep to themselves.
 */
export const setupBoard = async ({ glossary, store, emitAction, emitDecision }) => {
  for (let player of ["you", "opponent"]) {
    // lighthouses
    const lighthouseTooltip = glossary?.hud?.lighthouses;
    if (lighthouseTooltip) {
      const lighthouseContainer = document.querySelector(`#${player}-container .lighthouse-container`);
      addTooltip(
        lighthouseContainer.querySelector("img"),
        lighthouseTooltip.name,
        buildHudTooltipEntries(lighthouseTooltip)
      );
    }

    // shinsu
    const shinsuTooltip = glossary?.hud?.shinsuBoard;
    const rechargedTooltip = glossary?.hud?.rechargedShinsu;
    if (shinsuTooltip && rechargedTooltip) {
      const shinsuContainer = document.querySelector(`#${player}-container .shinsu-container`);
      const normalContainer = shinsuContainer.querySelector(".normal-shinsu");
      addTooltip(normalContainer, shinsuTooltip.name, buildHudTooltipEntries(shinsuTooltip));
      const rechargedContainer = shinsuContainer.querySelector(".recharged-shinsu");
      addTooltip(rechargedContainer, rechargedTooltip.name, buildHudTooltipEntries(rechargedTooltip));
    }
  }

  // dropping a skill anywhere on the opponent's side plays it
  document.querySelector("#opponent-container").addEventListener("mouseup", () => {
    const handIndex = draggedHandIndex("skill");
    if (handIndex === null) return;
    emitAction(buildPlaySkillAction(handIndex));
    clearDragged();
  });

  // dropping an equipment card on one of your deployed units equips it
  document.querySelector("#you-container").addEventListener("mouseup", (event) => {
    const handIndex = draggedHandIndex("equipment");
    if (handIndex === null) return;
    const unitDiv = event.target.closest(".unit-card-horizontal-component");
    if (!unitDiv || !unitDiv.dataset.unitId) return;
    const state = store.state;
    const unitView = state ? findUnit(state, "you", unitDiv.dataset.unitId) : null;
    if (!unitView) return;
    emitAction(buildEquipEquipmentAction(handIndex, unitView.id));
    clearDragged();
  });

  // hovering a deployed unit highlights its position's combat slot
  for (let player of ["you", "opponent"]) {
    const sideContainer = document.querySelector(`#${player}-container`);
    let highlightedSlot = null;
    const clearHighlight = () => {
      highlightedSlot?.classList.remove("highlight-available", "highlight-used");
      highlightedSlot = null;
    };
    sideContainer.addEventListener("mouseover", (event) => {
      const unitDiv = event.target.closest(".unit-card-horizontal-component");
      if (!unitDiv || !unitDiv.dataset.unitId) return;
      const state = store.state;
      const unitView = state ? findUnit(state, player, unitDiv.dataset.unitId) : null;
      if (!unitView?.placedPositionCode) return;
      const slot = sideContainer.querySelector(
        `.combat-slots-container [data-position-code="${unitView.placedPositionCode}"]`
      );
      if (!slot || slot === highlightedSlot) return;
      clearHighlight();
      slot.classList.add(
        buildCombatSlotViewModel(state[player], unitView.placedPositionCode).used
          ? "highlight-used"
          : "highlight-available"
      );
      highlightedSlot = slot;
    });
    sideContainer.addEventListener("mouseout", (event) => {
      const unitDiv = event.target.closest(".unit-card-horizontal-component");
      if (!unitDiv) return;
      const relatedUnitDiv = event.relatedTarget?.closest?.(".unit-card-horizontal-component") ?? null;
      if (relatedUnitDiv === unitDiv) return; // still inside the same unit
      clearHighlight();
    });
  }

  // pass button
  const passButtonFrame = document.querySelector(`#you-container .pass-button-frame`);
  passButtonFrame.addEventListener("click", () => {
    emitAction(buildPassTurnAction());
  });

  // fire charges: the Hwayeomsa core ability
  const fireChargeTooltip = glossary?.hud?.fireCharges;
  if (fireChargeTooltip) {
    const fireChargeContainer = document.querySelector("#fire-charge-container");
    addTooltip(
      fireChargeContainer.querySelector("h2"),
      fireChargeTooltip.name,
      buildHudTooltipEntries(fireChargeTooltip)
    );
  }
  document.querySelector("#fire-charge-generate").addEventListener("click", () => {
    emitAction(buildGenerateFireChargeAction());
  });

  // hand focus follows the cursor; attached once so re-renders never stack
  // listeners. The hover class the card styles itself from is set here too: the
  // hand is what knows which card the pointer is on, and it keeps knowing while
  // a card is turned, which the browser's own hover does not.
  for (let player of ["you", "opponent"]) {
    const handContainer = document.querySelector(`#${player}-container .hand-container`);
    handContainer.addEventListener("mousemove", (event) => {
      let closestCard = null;
      let closestDistance = Infinity;
      const cards = handContainer.querySelectorAll(".card-vertical-component");
      cards.forEach((card) => {
        card.classList.remove("focused");
        const cardRect = card.getBoundingClientRect();
        const cardCenterX = cardRect.left + cardRect.width / 2;
        const distance = Math.abs(event.clientX - cardCenterX);
        if (distance < closestDistance) {
          closestDistance = distance;
          closestCard = card;
        }
      });
      if (closestCard) closestCard.classList.add("focused");
      cards.forEach((card) => card.classList.toggle("card-vertical-hovered", card === closestCard));
    });
    handContainer.addEventListener("mouseleave", () => {
      handContainer
        .querySelectorAll(".card-vertical-component")
        .forEach((card) => card.classList.remove("focused", "card-vertical-hovered"));
    });
  }

  // keep the hands aligned when the window resizes
  window.addEventListener("resize", alignHandCards);

  // board clicks on your units: switch position
  for (let line of ["frontline", "backline"]) {
    const lineContainer = document.querySelector(`#you-container .${line}-container`);
    lineContainer.addEventListener("click", (event) => {
      const unitDiv = event.target.closest(".unit-card-horizontal-component");
      if (!unitDiv || !unitDiv.dataset.unitId) return;
      const state = store.state;
      if (!state) return;
      const unitView = findUnit(state, "you", unitDiv.dataset.unitId);
      if (!unitView) return;
      const unit = buildUnitViewModel(unitView);
      if (state.currentTurn !== state.you.username) return;
      const codes = unit.switchDestinations.filter((code) => unit.positions[code]);
      if (codes.length === 0) return;
      // keep the opening click from immediately closing the chooser
      event.stopPropagation();
      openPositionChooser(event, unit, codes, emitAction);
    });
  }

  bindPositionChooserDismiss();
  bindDecisionConfirm(emitDecision);
  bindPeekOverlay();
};
