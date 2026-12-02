import { jest } from "@jest/globals";
import SeatPresence from "../../net/SeatPresence.js";

/**
 * The presence-window owner: a seat with no connection stays present for the
 * grace window, a returning connection cancels the window, and clearing a
 * room cancels every window it holds.
 */

const ROOM = "ROOM1";
const GRACE_MS = 100;

const sessionWith = (counts = {}) => ({
  roomCode: ROOM,
  connectionCount: (username) => counts[username] ?? 0,
});

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("SeatPresence", () => {
  test.each([-1, Number.NaN, Infinity, "3000"])("rejects grace %p", (graceMs) => {
    expect(() => new SeatPresence({ graceMs })).toThrow(TypeError);
  });

  test("a seat with a connection is present, a seat with none and no window is not", () => {
    const presence = new SeatPresence({ graceMs: GRACE_MS });
    expect(presence.isPresent(sessionWith({ Alice: 1 }), "Alice")).toBe(true);
    expect(presence.isPresent(sessionWith(), "Alice")).toBe(false);
  });

  test("a departed seat stays present until its window expires, then onExpire runs once", () => {
    const presence = new SeatPresence({ graceMs: GRACE_MS });
    const onExpire = jest.fn();

    presence.markGone(ROOM, "Alice", onExpire);
    expect(presence.isPresent(sessionWith(), "Alice")).toBe(true);

    jest.advanceTimersByTime(GRACE_MS);
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(presence.isPresent(sessionWith(), "Alice")).toBe(false);
  });

  test("a repeated departure keeps the window already running", () => {
    const presence = new SeatPresence({ graceMs: GRACE_MS });
    const first = jest.fn();
    const second = jest.fn();

    presence.markGone(ROOM, "Alice", first);
    jest.advanceTimersByTime(GRACE_MS / 2);
    presence.markGone(ROOM, "Alice", second);
    jest.advanceTimersByTime(GRACE_MS / 2);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  test("markPresent cancels the window, and is a no-op without one", () => {
    const presence = new SeatPresence({ graceMs: GRACE_MS });
    const onExpire = jest.fn();
    presence.markPresent(ROOM, "Alice");

    presence.markGone(ROOM, "Alice", onExpire);
    presence.markPresent(ROOM, "Alice");
    jest.advanceTimersByTime(GRACE_MS);

    expect(onExpire).not.toHaveBeenCalled();
    expect(presence.isPresent(sessionWith(), "Alice")).toBe(false);
  });

  test("clear cancels every window of the room and leaves other rooms alone", () => {
    const presence = new SeatPresence({ graceMs: GRACE_MS });
    const cleared = jest.fn();
    const other = jest.fn();

    presence.markGone(ROOM, "Alice", cleared);
    presence.markGone(ROOM, "Bob", cleared);
    presence.markGone("ROOM2", "Carol", other);
    presence.clear(ROOM);
    presence.clear(ROOM);
    jest.advanceTimersByTime(GRACE_MS);

    expect(cleared).not.toHaveBeenCalled();
    expect(other).toHaveBeenCalledTimes(1);
  });
});
