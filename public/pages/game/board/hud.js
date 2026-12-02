import {
  buildFireChargeViewModel,
  buildRoundViewModel,
  buildShinsuViewModel,
} from "/game/viewModels.js";
import { addTooltip } from "/utils/component-util.js";
import { buildHudTooltipEntries } from "/utils/tooltip-entries.js";

/**
 * The round tooltip's copy carries the round number, so it is replaced only
 * when the round changes; the replaced one is released because its hover
 * target stays on the page.
 */
let roundTooltip = null;

const syncRoundTooltip = (indicator, { round, normalShinsuCap }, roundEntry) => {
  if (roundTooltip?.round === round) return;
  roundTooltip?.tooltip.release();
  roundTooltip = null;
  const entries = buildHudTooltipEntries(roundEntry, { round, shinsuCap: normalShinsuCap });
  if (entries.length === 0) return;
  roundTooltip = { round, tooltip: addTooltip(indicator, roundEntry.name, entries) };
};

export const renderRound = (state, glossary) => {
  const model = buildRoundViewModel(state);
  document.querySelector("#round-number").textContent = model.round;
  syncRoundTooltip(document.querySelector("#round-indicator"), model, glossary?.hud?.round ?? null);
};

export const renderLighthouses = (state) => {
  for (let player of ["you", "opponent"]) {
    const lighthouseContainer = document.querySelector(`#${player}-container .lighthouse-container`);
    lighthouseContainer.querySelector("h1").textContent = state[player].lighthouses.amount;
  }
};

export const renderShinsu = (state) => {
  for (let player of ["you", "opponent"]) {
    const model = buildShinsuViewModel(state[player].shinsu);
    const circles = document.querySelectorAll(`#${player}-container .shinsu-circle`);
    const states = [...model.normal, ...model.recharged];
    circles.forEach((circle, i) => {
      circle.className = "shinsu-circle";
      if (states[i]) circle.classList.add(states[i]);
    });
  }
};

export const renderPassButton = (state) => {
  for (let player of ["you", "opponent"]) {
    const passButtonFrame = document.querySelector(`#${player}-container .pass-button-frame`);
    passButtonFrame.querySelector("h2").textContent = state[player].passButton.text;
    if (state[player].username === state.currentTurn) passButtonFrame.classList.add("current-turn");
    else passButtonFrame.classList.remove("current-turn");
  }
};

export const renderFireCharge = (state) => {
  const model = buildFireChargeViewModel(state);
  const container = document.querySelector("#fire-charge-container");
  // visible while the mechanic is live: charges held or generation available
  container.classList.toggle("hidden", !model.canGenerate && model.charges === 0);
  document.querySelector("#fire-charge-count").textContent = model.charges;
  document.querySelector("#fire-charge-generate").disabled = !model.canGenerate;
};
