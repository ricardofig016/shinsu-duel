import { redirectToLogin } from "/utils/auth-redirect.js";
import { EVENTS, ERROR_CODES } from "/game/protocol.js";
import { MatchPlayback } from "/game/matchPlayback.js";
import { createMatchPresentation } from "./board/matchPresentation.js";
import { clearDragged } from "./board/dragRecord.js";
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
  const presentation = createMatchPresentation(showPeekReveal);
  const playback = new MatchPlayback({
    render: (state) => render(state, data, emitAction),
    present: presentation,
    requestBaseline: () => socket.emit(EVENTS.GAME_STATE_REQUEST),
    onError: (error) => console.error("Match playback failed", error),
    onReady: (ready) => {
      document.body.classList.toggle("match-input-locked", !ready);
      if (!ready) {
        clearDragged();
        document.querySelector("#position-chooser").classList.add("hidden");
        document.querySelector("#decision-prompt").classList.add("hidden");
      } else {
        renderDecisionPrompt(store);
      }
    },
    onCommit: (state) => {
      if (state.gameOver) showGameOver(state.gameOver, store);
    },
  });
  const emitAction = (action) => playback.submit((version) => socket.emit(EVENTS.GAME_ACTION, { ...action, ...version }));
  const emitDecision = (decision) => playback.submit((version) => socket.emit(EVENTS.GAME_DECISION, { ...decision, ...version }));

  followRoomStep(socket, roomCode, STEP.BOARD, { ignore: [EVENTS.GAME_INIT, EVENTS.GAME_OVER] });
  setupGameOverScreen(roomCode, store);
  socket.on(EVENTS.GAME_INIT, (state) => playback.baseline(state));
  socket.on(EVENTS.GAME_UPDATE, (update) => playback.update(update));
  socket.on(EVENTS.GAME_ERROR, (payload) => {
    if (payload?.code === ERROR_CODES.UNAUTHENTICATED) {
      socket.disconnect();
      redirectToLogin();
      return;
    }
    if (payload?.code === ERROR_CODES.MATCH_FAULTED) playback.fault();
    else if (payload?.code === ERROR_CODES.STALE_MOVE) playback.stale();
    else if (!payload?.requestId) playback.reject();
    if (!payload?.requestId && payload?.code !== ERROR_CODES.STALE_MOVE) alert(payload?.message ?? "Something went wrong.");
  });
  socket.on(EVENTS.GAME_OVER, (payload) => {
    if (!playback.hasTerminalUpdate) showGameOver(payload, store);
  });
  socket.on("connect", () => playback.connect());
  socket.on("disconnect", () => playback.disconnect());
  await setupBoard({ glossary: data.glossary, store, emitAction, emitDecision });
});
