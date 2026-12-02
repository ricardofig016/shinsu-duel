import { roomPath } from "./steps.js";

/**
 * Continue a finished bot room in a fresh room against the same bot, and send
 * the browser there. The server answers the same room for a repeated request,
 * so a double click lands in one room.
 *
 * @param {string} roomCode the finished room
 * @param {{ request: (url: string, init: object) => Promise<Response>, navigate?: (path: string) => void }} options
 *   `request` is the page's authenticated fetch (`authFetch`)
 * @returns {Promise<{ ok: true, roomCode: string }|{ ok: false, message: string }>}
 */
export async function playAgain(roomCode, { request, navigate = (path) => window.location.assign(path) }) {
  let response;
  try {
    response = await request(`/game/${encodeURIComponent(roomCode)}/play-again`, { method: "POST" });
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
  const text = await response.text();
  if (!response.ok) return { ok: false, message: text || "This room cannot be played again." };
  navigate(roomPath(text));
  return { ok: true, roomCode: text };
}
