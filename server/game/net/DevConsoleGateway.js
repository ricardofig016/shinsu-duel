import { resolveDebugQuery } from "./debugQueries.js";
import { EVENTS, buildError, buildDebugResult } from "./protocol.js";
import {
  WAITING_ROOM_MESSAGE,
  NOT_A_PARTICIPANT_MESSAGE,
  isNonEmptyString,
  isPlainObject,
  guardSeat,
  guardDevRoom,
} from "./inboundGuards.js";

/**
 * Validation and gating for the dev console's inbound messages: `debug-action`,
 * `debug-query`, `debug-firehose`, and `debug-restart`. Every path is refused
 * outside a dev room (see `guardDevRoom`), then passes the same seat and state
 * guards as player input. Mutations flow through the engine like player
 * actions; queries only read; the firehose toggle flips a session flag; the
 * restart is handed to the gateway, which owns the session lifecycle.
 *
 * The gateway's own work is reached only through the callbacks it passes in,
 * so this class never holds the gateway or its state.
 */
export default class DevConsoleGateway {
  #broadcastState;
  #answerInputError;
  #answerGameOver;
  #restartSession;

  /**
   * @param {object} callbacks
   * @param {(session: object, game: object) => void} callbacks.broadcastState broadcast an accepted mutation
   * @param {(session: object, connection: object) => void} callbacks.answerGameOver answer one connection with the ended game's result
   * @param {(session: object, connection: object) => void} callbacks.restartSession replace a dev room's session
   */
  constructor({ broadcastState, answerGameOver, restartSession, answerInputError = (_session, connection, error) => connection.send(EVENTS.GAME_ERROR, buildError(error.message)) }) {
    for (const [name, callback] of Object.entries({ broadcastState, answerGameOver, restartSession })) {
      if (typeof callback !== "function") throw new TypeError(`DevConsoleGateway needs a ${name} callback.`);
    }
    this.#answerInputError = answerInputError;
    this.#broadcastState = broadcastState;
    this.#answerGameOver = answerGameOver;
    this.#restartSession = restartSession;
  }

  /**
   * Validated inbound path for dev-console mutations. Same contract as the
   * player action path — the payload's identity is never trusted, the engine
   * decides — with two additions:
   *
   *  - the room must be a dev room, checked before the session is touched;
   *  - the message is stamped `source: "debug"` and `requestedBy`, so only
   *    debug actions accept it and the replay artifact records who issued it.
   */
  submitDebugAction({ session, username, connection, action }) {
    if (!isPlainObject(action) || !isNonEmptyString(action.type) || !isPlainObject(action.data)) {
      connection.send(EVENTS.GAME_ERROR, buildError("Malformed debug action payload."));
      return;
    }
    if (!guardDevRoom(session, connection)) return;
    if (!guardSeat(session, username, connection)) return;
    if (!session.isStarted) {
      connection.send(EVENTS.GAME_ERROR, buildError(WAITING_ROOM_MESSAGE));
      return;
    }

    const game = session.game;
    if (session.fault) { this.#answerInputError(session, connection, session.fault); return; }
    if (game.gameOver) {
      this.#answerGameOver(session, connection);
      return;
    }

    // The seat a command acts on is part of the payload and is validated
    // against the session; the identity of the player issuing it is not.
    if (action.data.username !== undefined && !session.hasSeat(action.data.username)) {
      connection.send(EVENTS.GAME_ERROR, buildError(NOT_A_PARTICIPANT_MESSAGE));
      return;
    }
    action.data.requestedBy = username;
    action.data.source = "debug";

    try {
      session.applyAction(action);
    } catch (error) {
      this.#answerInputError(session, connection, error);
      return;
    }

    this.#broadcastState(session, game);
  }

  /**
   * Validated inbound path for dev-console queries. A query only reads: it
   * never touches the revision counter and never reaches the Logger, so the
   * replay artifact stays exactly as long as the mutations actually applied.
   * The answer is targeted at the sender, and `requestId` is echoed so the
   * console can resolve the matching promise.
   *
   * Every refusal of a query echoes the request id it refuses, so the console
   * settles exactly the query being answered. A refusal that names no request
   * (a rejected action, for instance) is never a query's answer, and the
   * console leaves its queries in flight when it sees one.
   */
  submitDebugQuery({ session, username, connection, query }) {
    const requestId = isNonEmptyString(query?.requestId) ? query.requestId : null;

    if (!isPlainObject(query) || requestId === null || !isNonEmptyString(query.kind)) {
      connection.send(EVENTS.GAME_ERROR, buildError("Malformed debug query payload.", null, requestId));
      return;
    }
    if (!guardDevRoom(session, connection, requestId)) return;
    if (!guardSeat(session, username, connection, requestId)) return;
    if (!session.isStarted) {
      connection.send(EVENTS.GAME_ERROR, buildError(WAITING_ROOM_MESSAGE, null, requestId));
      return;
    }

    const target = query.username === undefined ? username : query.username;
    if (!session.hasSeat(target)) {
      connection.send(EVENTS.GAME_ERROR, buildError(NOT_A_PARTICIPANT_MESSAGE, null, requestId));
      return;
    }

    let data;
    try {
      data = resolveDebugQuery({
        game: session.game,
        kind: query.kind,
        username: target,
        unitId: query.unitId ?? null,
      });
    } catch (error) {
      connection.send(EVENTS.GAME_ERROR, buildError(error.message, null, requestId));
      return;
    }

    connection.send(EVENTS.GAME_DEBUG_RESULT, buildDebugResult({ requestId, kind: query.kind, data }));
  }

  /**
   * Toggle the dev-room event firehose for this session. The firehose carries
   * no game state: the switch lives on the session, the toggle is never
   * recorded, and only dev rooms ever have a firehose to toggle.
   */
  submitDebugFirehose({ session, username, connection, payload }) {
    if (!isPlainObject(payload) || typeof payload.enabled !== "boolean") {
      connection.send(EVENTS.GAME_ERROR, buildError("Malformed firehose payload."));
      return;
    }
    if (!guardDevRoom(session, connection)) return;
    if (!guardSeat(session, username, connection)) return;

    session.setFirehoseEnabled(payload.enabled);
  }

  /** Gate a dev-room restart; the gateway's `restartSession` replaces the session. */
  submitDebugRestart({ session, username, connection }) {
    if (!guardDevRoom(session, connection)) return;
    if (!guardSeat(session, username, connection)) return;

    this.#restartSession(session, connection);
  }
}
