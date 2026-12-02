import {
  buildFireChargeViewModel,
  buildRoundViewModel,
  buildShinsuViewModel,
} from "/game/viewModels.js";

export const renderRound = (state) => {
  const model = buildRoundViewModel(state);
  document.querySelector("#round-number").textContent = model.round;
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
