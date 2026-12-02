import { EVENTS } from "../../net/protocol.js";
import {
  WAITING_ROOM_MESSAGE,
  NOT_A_PARTICIPANT_MESSAGE,
  NOT_A_DEV_ROOM_MESSAGE,
  isNonEmptyString,
  isPlainObject,
  guardSeat,
  guardDevRoom,
} from "../../net/inboundGuards.js";

/**
 * The shared inbound guards: payload shape predicates, and the seat and
 * dev-room gates that answer the refused connection themselves.
 */

const makeConnection = () => {
  const sent = [];
  return { sent, send: (event, payload) => sent.push({ event, payload }) };
};

const sessionFor = (roomCode, seats = ["Alice", "Bob"]) => ({
  roomCode,
  hasSeat: (username) => seats.includes(username),
});

describe("shape predicates", () => {
  test("isNonEmptyString accepts only strings with visible content", () => {
    expect(isNonEmptyString("a")).toBe(true);
    for (const value of ["", "   ", null, undefined, 1, {}]) expect(isNonEmptyString(value)).toBe(false);
  });

  test("isPlainObject rejects null and arrays", () => {
    expect(isPlainObject({})).toBe(true);
    for (const value of [null, [], "x", 1, undefined]) expect(isPlainObject(value)).toBe(false);
  });
});

describe("guardSeat", () => {
  test("passes a seated player without answering", () => {
    const connection = makeConnection();
    expect(guardSeat(sessionFor("ROOM1"), "Alice", connection)).toBe(true);
    expect(connection.sent).toEqual([]);
  });

  test("refuses a missing session as the waiting room, echoing the request id", () => {
    const connection = makeConnection();
    expect(guardSeat(null, "Alice", connection, "q1")).toBe(false);
    expect(connection.sent).toEqual([
      { event: EVENTS.GAME_ERROR, payload: { message: WAITING_ROOM_MESSAGE, requestId: "q1" } },
    ]);
  });

  test("refuses a player without a seat", () => {
    const connection = makeConnection();
    expect(guardSeat(sessionFor("ROOM1"), "Mallory", connection)).toBe(false);
    expect(connection.sent).toEqual([{ event: EVENTS.GAME_ERROR, payload: { message: NOT_A_PARTICIPANT_MESSAGE } }]);
  });
});

describe("guardDevRoom", () => {
  test("passes a dev room", () => {
    const connection = makeConnection();
    expect(guardDevRoom(sessionFor("TESTROOM01"), connection)).toBe(true);
    expect(connection.sent).toEqual([]);
  });

  test.each([
    ["a normal room", sessionFor("ROOM1")],
    ["no session", null],
  ])("refuses %s, echoing the request id", (_label, session) => {
    const connection = makeConnection();
    expect(guardDevRoom(session, connection, "q1")).toBe(false);
    expect(connection.sent).toEqual([
      { event: EVENTS.GAME_ERROR, payload: { message: NOT_A_DEV_ROOM_MESSAGE, requestId: "q1" } },
    ]);
  });
});
