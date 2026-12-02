import { authFetch } from "/utils/auth-redirect.js";
import { buildSwitchPositionAction } from "/game/actions.js";
import { playAgain } from "/game/playAgain.js";
import { buildGameOverViewModel } from "/game/viewModels.js";

/* ── the hand-peek reveal ─────────────────────────────────────────────── */

export const showPeekReveal = (payload) => {
  const overlay = document.querySelector("#peek-overlay");
  const cards = document.querySelector("#peek-overlay-cards");
  cards.replaceChildren(
    ...(payload?.cards ?? []).map((card) => {
      const li = document.createElement("li");
      li.textContent = card.cost != null ? `${card.name} (${card.cost})` : card.name;
      return li;
    })
  );
  overlay.classList.remove("hidden");
};

export const bindPeekOverlay = () => {
  document.querySelector("#peek-overlay").addEventListener("click", (event) => {
    event.currentTarget.classList.add("hidden");
  });
};

/* ── the end-of-game screen ───────────────────────────────────────────── */

/**
 * The end-of-game screen. The result arrives twice: inside every final state
 * view, and as the server's `game-over` result, which alone says whether the
 * room offers another game, so the screen keeps the richest result it has
 * seen. "View board" hides the screen until the player asks for it again.
 */
const gameOverScreen = { result: null, dismissed: false };

const renderGameOver = (store) => {
  const model = buildGameOverViewModel(gameOverScreen.result, store.state?.you?.username);
  const showing = model !== null && !gameOverScreen.dismissed;
  document.querySelector("#game-over-overlay").classList.toggle("hidden", !showing);
  document.querySelector("#game-over-reopen").classList.toggle("hidden", model === null || showing);
  if (!model) return;
  document.querySelector("#game-over-headline").textContent = model.headline;
  document.querySelector("#game-over-detail").textContent = model.detail;
  document.querySelector("#game-over-play-again").classList.toggle("hidden", !model.playAgain);
};

export const showGameOver = (gameOver, store) => {
  if (!gameOver) return;
  gameOverScreen.result = { ...gameOver, playAgain: gameOver.playAgain ?? gameOverScreen.result?.playAgain };
  renderGameOver(store);
};

export const setupGameOverScreen = (roomCode, store) => {
  document.querySelector("#game-over-view-board").addEventListener("click", () => {
    gameOverScreen.dismissed = true;
    renderGameOver(store);
  });
  document.querySelector("#game-over-reopen").addEventListener("click", () => {
    gameOverScreen.dismissed = false;
    renderGameOver(store);
  });
  const playAgainButton = document.querySelector("#game-over-play-again");
  playAgainButton.addEventListener("click", async () => {
    playAgainButton.disabled = true;
    const outcome = await playAgain(roomCode, { request: authFetch });
    if (outcome.ok) return;
    playAgainButton.disabled = false;
    const error = document.querySelector("#game-over-error");
    error.textContent = outcome.message;
    error.classList.remove("hidden");
  });
};

/* ── the position chooser ─────────────────────────────────────────────── */

const hidePositionChooser = () => {
  document.querySelector("#position-chooser").classList.add("hidden");
};

/** Offer the switch destinations `codes` of `unit` at the pointer of `event`. */
export const openPositionChooser = (event, unit, codes, emitAction) => {
  const chooser = document.querySelector("#position-chooser");
  chooser.replaceChildren(
    ...codes.map((code) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = unit.positions[code].name;
      button.addEventListener("click", (chooseEvent) => {
        chooseEvent.stopPropagation();
        emitAction(buildSwitchPositionAction(unit.id, code));
        hidePositionChooser();
      });
      return button;
    })
  );
  chooser.classList.remove("hidden");
  chooser.style.left = `${Math.min(event.clientX, window.innerWidth - chooser.offsetWidth - 8)}px`;
  chooser.style.top = `${Math.min(event.clientY, window.innerHeight - chooser.offsetHeight - 8)}px`;
};

/** Clicking anywhere outside the chooser closes it. */
export const bindPositionChooserDismiss = () => {
  document.addEventListener("click", (event) => {
    const chooser = document.querySelector("#position-chooser");
    if (!chooser.classList.contains("hidden") && !chooser.contains(event.target)) hidePositionChooser();
  });
};
