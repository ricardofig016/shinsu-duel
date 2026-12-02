import { loadComponent } from "/utils/component-util.js";
import { authFetch } from "/utils/auth-redirect.js";
import { roomCodeFromPath } from "/game/steps.js";
import { buildGameOverViewModel } from "/game/viewModels.js";
import { playAgain } from "/game/playAgain.js";

/**
 * The over step: where a finished room's address lands once its game is gone.
 * The board shows the ending as it happens; this page answers every later
 * visit from the result the room recorded.
 */

const byId = (id) => document.getElementById(id);

const roomCode = roomCodeFromPath(window.location.pathname);

const showError = (message) => {
  const error = byId("over-error");
  error.textContent = message;
  error.classList.remove("hidden");
};

const fetchJson = async (url) => {
  const response = await authFetch(url);
  if (!response.ok) throw new Error((await response.text()) || "This room's result is not available.");
  return response.json();
};

document.addEventListener("DOMContentLoaded", async () => {
  await loadComponent(byId("navbar-component"), "navbar");

  if (roomCode === null) {
    window.location.replace("/play");
    return;
  }

  let result;
  let username;
  try {
    [result, { username }] = await Promise.all([fetchJson(`/game/${encodeURIComponent(roomCode)}/result`), fetchJson("/auth/status")]);
  } catch (error) {
    showError(error.message);
    return;
  }

  const model = buildGameOverViewModel(result, username);
  byId("over-headline").textContent = model.headline;
  byId("over-detail").textContent = model.detail;
  if (result.endedAt) byId("over-ended").textContent = `Ended ${new Date(result.endedAt).toLocaleString()}`;

  const playAgainButton = byId("over-play-again");
  playAgainButton.classList.toggle("hidden", !model.playAgain);
  playAgainButton.addEventListener("click", async () => {
    playAgainButton.disabled = true;
    const outcome = await playAgain(roomCode, { request: authFetch });
    if (outcome.ok) return;
    playAgainButton.disabled = false;
    showError(outcome.message);
  });
});
