import { EVENTS, buildError } from "./protocol.js";
import { isDevRoomCode } from "../devRooms.js";

export const WAITING_ROOM_MESSAGE = "Game has not started yet.";
export const NOT_A_PARTICIPANT_MESSAGE = "Room not found or you are not a participant.";
export const ALREADY_STARTED_MESSAGE = "The game has already started.";
export const NOT_A_DEV_ROOM_MESSAGE = "The dev console is only available in dev rooms (TESTROOMxx).";

export function isNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

export function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Seat and session guard for player input and dev-console paths. Answers the
 * connection with the refusal and returns false when the input cannot reach
 * the session. A validated connection without a session is parked in a room
 * whose second player has not joined yet. `requestId` names the dev-console
 * query a refusal answers, when the caller is one.
 */
export function guardSeat(session, username, connection, requestId = null) {
  if (!session) {
    connection.send(EVENTS.GAME_ERROR, buildError(WAITING_ROOM_MESSAGE, null, requestId));
    return false;
  }
  if (!session.hasSeat(username)) {
    connection.send(EVENTS.GAME_ERROR, buildError(NOT_A_PARTICIPANT_MESSAGE, null, requestId));
    return false;
  }
  return true;
}

/**
 * Gate for every dev-console path. A normal room is refused before its
 * session is read: the console is a dev-room tool and the room code is the
 * only thing that decides it (see `isDevRoomCode`). `requestId` names the
 * query a refusal answers, when the path is a query.
 */
export function guardDevRoom(session, connection, requestId = null) {
  if (session && isDevRoomCode(session.roomCode)) return true;
  connection.send(EVENTS.GAME_ERROR, buildError(NOT_A_DEV_ROOM_MESSAGE, null, requestId));
  return false;
}
