import { redirectToLogin } from "/utils/auth-redirect.js";
import { EVENTS, ERROR_CODES } from "/game/protocol.js";
import { createGameStore } from "/game/store.js";
import { STEP, roomCodeFromPath, followRoomStep } from "/game/steps.js";
import { getGlossary } from "/utils/glossary.js";
import { getCardCatalog } from "/utils/card-catalog.js";
import { getPositions } from "/utils/positions.js";
import { renderCombatSlots } from "./board/combatSlots.js";
import { renderDecisionPrompt } from "./board/decisionPrompt.js";
import { renderDecks } from "./board/decks.js";
import { renderFields } from "./board/fields.js";
import { renderHands } from "./board/hands.js";
import { renderFireCharge, renderLighthouses, renderPassButton, renderRound, renderShinsu } from "./board/hud.js";
import { setupGameOverScreen, showGameOver, showPeekReveal } from "./board/overlays.js";
import { prepareBoard } from "./board/placementSlots.js";
import { setupBoard } from "./board/setup.js";

const store = createGameStore();

const prepareData = async () => {
  // The positions payload serves the combat-position catalog and, under its own
  // `placement` key, the registry the board builds its drop targets from. The
  // two are read apart, by name: a registry entry carries no `.line`, so nothing
  // may find positions by iterating the payload's keys. The page-level cache is
  // the shared fetch the card faces read the same registry through, and failure
  // degrades like the glossary.
  const payload = await getPositions().catch((error) => {
    console.error(`Positions catalog unavailable: ${error.message}`);
    return null;
  });
  const { placement = {}, ...positions } = payload ?? {};
  // Tooltip copy is server-owned; the HUD tooltips degrade silently without it.
  const glossary = await getGlossary().catch((error) => {
    console.error(`Tooltip glossary unavailable: ${error.message}`);
    return null;
  });
  // The full card catalog powers card detail views: relation stamps and the
  // name-only equipment-attachment wire entries resolve against it. The
  // page-level cache shares one request with the card detail overlay, and
  // failure degrades like the glossary.
  const catalog = await getCardCatalog().catch((error) => {
    console.error(`Card catalog unavailable: ${error.message}`);
    return null;
  });
  return { positions, placement, glossary, catalog };
};

const render = async (state, data, emitAction) => {
  store.set(state);
  const positions = data.positions ?? {};
  renderRound(state, data.glossary);
  renderCombatSlots(state, positions, data.glossary);
  await renderDecks(state, data.glossary);
  renderLighthouses(state);
  // the drop targets answer to the board the snapshot describes: a landmark slot
  // says so while the player already fields a landmark
  prepareBoard(data.placement ?? {}, state, emitAction);
  await renderFields(state, emitAction);
  await renderHands(state);
  renderShinsu(state);
  renderPassButton(state);
  renderFireCharge(state);
  renderDecisionPrompt(store);
  showGameOver(state.gameOver, store);
};

document.addEventListener("DOMContentLoaded", async () => {
  const data = await prepareData();

  const roomCode = roomCodeFromPath(window.location.pathname);
  if (roomCode === null) {
    alert("Invalid or missing room code. Redirecting to Play page.");
    window.location.href = "/play";
    return;
  }

  const socket = io("/game", {
    query: { roomCode },
  });
  const emitAction = (action) => socket.emit(EVENTS.GAME_ACTION, action);
  const emitDecision = (decision) => socket.emit(EVENTS.GAME_DECISION, decision);

  // The room moves back to the deck step when a dev room restarts, so the
  // board hands the browser over to whichever step the server names. The game
  // ending is shown here, over the final board, rather than on the over step.
  followRoomStep(socket, roomCode, STEP.BOARD, { ignore: [EVENTS.GAME_INIT, EVENTS.GAME_OVER] });
  setupGameOverScreen(roomCode, store);

  // Every snapshot is the whole board, so updates that arrive while a render is
  // running collapse into it: rendering each one would paint the same board
  // again, and a turn change delivers several in a row (its own action, then
  // the opponent's or the bot's), which is what made the board flash.
  let pendingState = null;
  let rendering = false;
  const scheduleRender = (payload) => {
    pendingState = payload;
    if (rendering) return;
    rendering = true;
    void (async () => {
      while (pendingState) {
        const next = pendingState;
        pendingState = null;
        try {
          await render(next, data, emitAction);
        } catch (error) {
          console.error(`Game render failed: ${error.message}`);
        }
      }
      rendering = false;
    })();
  };

  socket.on(EVENTS.GAME_INIT, scheduleRender);
  socket.on(EVENTS.GAME_UPDATE, scheduleRender);
  socket.on(EVENTS.GAME_ERROR, (payload) => {
    // A connection rejected for identity means the session is gone, which the
    // login page can fix; every other rejection is the player's to read.
    if (payload?.code === ERROR_CODES.UNAUTHENTICATED) {
      socket.disconnect();
      redirectToLogin();
      return;
    }
    alert(payload?.message ?? "Something went wrong.");
  });
  socket.on(EVENTS.GAME_OVER, (payload) => showGameOver(payload, store));
  socket.on(EVENTS.GAME_HAND_PEEK, (payload) => showPeekReveal(payload));
  // after a transport reconnect the server treats the socket as new, so ask
  // for the current state view
  socket.on("connect", () => socket.emit(EVENTS.GAME_STATE_REQUEST));

  await setupBoard({ glossary: data.glossary, store, emitAction, emitDecision });
});
