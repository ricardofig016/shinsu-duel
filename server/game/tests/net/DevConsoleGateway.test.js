import { jest } from "@jest/globals";
import DevConsoleGateway from "../../net/DevConsoleGateway.js";
import { EVENTS } from "../../net/protocol.js";
import { NOT_A_DEV_ROOM_MESSAGE, WAITING_ROOM_MESSAGE } from "../../net/inboundGuards.js";

/**
 * The dev console's gating, with the gateway reduced to its three callbacks:
 * a refused message never reaches a callback or the session, and an accepted
 * one reaches exactly the callback its path names. The paths' engine-facing
 * behavior is covered through the gateway in `debugGateway`.
 */

const makeCallbacks = () => ({
  broadcastState: jest.fn(),
  answerGameOver: jest.fn(),
  restartSession: jest.fn(),
});

const makeConnection = () => {
  const sent = [];
  return { sent, send: (event, payload) => sent.push({ event, payload }) };
};

const makeSession = ({ roomCode = "TESTROOM01", isStarted = true, gameOver = null } = {}) => ({
  roomCode,
  isStarted,
  game: { gameOver },
  hasSeat: (username) => username === "Alice" || username === "Bob",
  applyAction: jest.fn(),
  setFirehoseEnabled: jest.fn(),
});

const lastError = (connection) =>
  connection.sent.filter((entry) => entry.event === EVENTS.GAME_ERROR).at(-1)?.payload ?? null;

describe("DevConsoleGateway", () => {
  test.each(["broadcastState", "answerGameOver", "restartSession"])("needs a %s callback", (name) => {
    expect(() => new DevConsoleGateway({ ...makeCallbacks(), [name]: undefined })).toThrow(TypeError);
  });

  describe("outside a dev room", () => {
    const paths = [
      ["submitDebugAction", { action: { type: "debug-draw-action", data: {} } }],
      ["submitDebugQuery", { query: { kind: "hand", requestId: "q1" } }],
      ["submitDebugFirehose", { payload: { enabled: false } }],
      ["submitDebugRestart", {}],
    ];

    test.each(paths)("%s is refused before the session or a callback is touched", (method, input) => {
      const callbacks = makeCallbacks();
      const devConsole = new DevConsoleGateway(callbacks);
      const session = makeSession({ roomCode: "ROOM1" });
      const connection = makeConnection();

      devConsole[method]({ session, username: "Alice", connection, ...input });

      expect(lastError(connection).message).toBe(NOT_A_DEV_ROOM_MESSAGE);
      expect(session.applyAction).not.toHaveBeenCalled();
      expect(session.setFirehoseEnabled).not.toHaveBeenCalled();
      for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled();
    });
  });

  test("a restart from a seated player in a dev room is handed to restartSession", () => {
    const callbacks = makeCallbacks();
    const session = makeSession();
    const connection = makeConnection();

    new DevConsoleGateway(callbacks).submitDebugRestart({ session, username: "Alice", connection });

    expect(callbacks.restartSession).toHaveBeenCalledWith(session, connection);
    expect(connection.sent).toEqual([]);
  });

  test("a restart from a player without a seat is refused", () => {
    const callbacks = makeCallbacks();
    const connection = makeConnection();

    new DevConsoleGateway(callbacks).submitDebugRestart({ session: makeSession(), username: "Mallory", connection });

    expect(callbacks.restartSession).not.toHaveBeenCalled();
    expect(lastError(connection)).not.toBeNull();
  });

  test("an accepted mutation is applied and broadcast through broadcastState", () => {
    const callbacks = makeCallbacks();
    const session = makeSession();
    const action = { type: "debug-draw-action", data: { username: "Bob", requestedBy: "Bob" } };

    new DevConsoleGateway(callbacks).submitDebugAction({ session, username: "Alice", connection: makeConnection(), action });

    expect(session.applyAction).toHaveBeenCalledWith(action);
    expect(action.data).toMatchObject({ requestedBy: "Alice", source: "debug" });
    expect(callbacks.broadcastState).toHaveBeenCalledWith(session, session.game);
  });

  test("a mutation after game over is answered through answerGameOver", () => {
    const callbacks = makeCallbacks();
    const session = makeSession({ gameOver: { winner: "Alice" } });
    const connection = makeConnection();

    new DevConsoleGateway(callbacks).submitDebugAction({
      session,
      username: "Alice",
      connection,
      action: { type: "debug-draw-action", data: {} },
    });

    expect(callbacks.answerGameOver).toHaveBeenCalledWith(session, connection);
    expect(session.applyAction).not.toHaveBeenCalled();
    expect(callbacks.broadcastState).not.toHaveBeenCalled();
  });

  test("a mutation before the game starts is refused with the waiting message", () => {
    const callbacks = makeCallbacks();
    const connection = makeConnection();

    new DevConsoleGateway(callbacks).submitDebugAction({
      session: makeSession({ isStarted: false }),
      username: "Alice",
      connection,
      action: { type: "debug-draw-action", data: {} },
    });

    expect(lastError(connection).message).toBe(WAITING_ROOM_MESSAGE);
    expect(callbacks.broadcastState).not.toHaveBeenCalled();
  });
});
