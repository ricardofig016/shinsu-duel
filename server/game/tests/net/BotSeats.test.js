import { jest } from "@jest/globals";
import BotSeats from "../../net/BotSeats.js";

/**
 * The bot seat owner: one seat per room, reused until replaced or released,
 * reassembled from the arguments that assembled it, and stopped whenever it
 * leaves the map.
 */

const ROOM = "ROOM1";
const room = { bot: { playstyle: "random", deckMethod: "mirror" }, seed: 7 };

const makeFactory = () => {
  const assembled = [];
  const createBotSeat = jest.fn((args) => {
    const seat = { seatName: "[BOT] Test", args, controller: { stop: jest.fn() } };
    assembled.push(seat);
    return seat;
  });
  return { createBotSeat, assembled };
};

const makeOwner = (createBotSeat) => {
  const registry = { name: "registry" };
  const submitter = { name: "submitter" };
  return { owner: new BotSeats({ createBotSeat, registry, submitter }), registry, submitter };
};

describe("BotSeats", () => {
  test("rejects a factory that is neither a function nor null", () => {
    expect(() => new BotSeats({ createBotSeat: {}, registry: {}, submitter: {} })).toThrow(TypeError);
  });

  test("a server without a factory reports no bots and refuses to assemble", () => {
    const { owner } = makeOwner(null);
    expect(owner.available).toBe(false);
    expect(() => owner.seatFor(ROOM, room, "Alice")).toThrow("not available");
    expect(owner.get(ROOM)).toBeNull();
  });

  test("assembles once per room from the room record, the registry and the submitter", () => {
    const { createBotSeat } = makeFactory();
    const { owner, registry, submitter } = makeOwner(createBotSeat);

    const seat = owner.seatFor(ROOM, room, "Alice");

    expect(owner.seatFor(ROOM, room, "Alice")).toBe(seat);
    expect(owner.get(ROOM)).toBe(seat);
    expect(createBotSeat).toHaveBeenCalledTimes(1);
    expect(createBotSeat).toHaveBeenCalledWith({
      roomCode: ROOM,
      spec: room.bot,
      seed: room.seed,
      opponentName: "Alice",
      registry,
      submitter,
    });
  });

  test("a factory that throws leaves no seat behind", () => {
    const { owner } = makeOwner(() => {
      throw new Error("bad spec");
    });
    expect(() => owner.seatFor(ROOM, room, "Alice")).toThrow("bad spec");
    expect(owner.get(ROOM)).toBeNull();
  });

  test("reassemble replaces the seat from the same arguments and stops the old controller", () => {
    const { createBotSeat, assembled } = makeFactory();
    const { owner } = makeOwner(createBotSeat);
    const first = owner.seatFor(ROOM, room, "Alice");

    const second = owner.reassemble(ROOM);

    expect(second).not.toBe(first);
    expect(second.args).toBe(first.args);
    expect(first.controller.stop).toHaveBeenCalledTimes(1);
    expect(owner.get(ROOM)).toBe(second);
    expect(assembled).toHaveLength(2);
  });

  test("reassemble on a room without a bot returns null", () => {
    const { createBotSeat } = makeFactory();
    const { owner } = makeOwner(createBotSeat);
    expect(owner.reassemble(ROOM)).toBeNull();
    expect(createBotSeat).not.toHaveBeenCalled();
  });

  test("a reassembly that throws keeps the old seat running", () => {
    const { createBotSeat } = makeFactory();
    const { owner } = makeOwner(createBotSeat);
    const first = owner.seatFor(ROOM, room, "Alice");
    createBotSeat.mockImplementationOnce(() => {
      throw new Error("gone");
    });

    expect(() => owner.reassemble(ROOM)).toThrow("gone");
    expect(owner.get(ROOM)).toBe(first);
    expect(first.controller.stop).not.toHaveBeenCalled();
  });

  test("release stops and forgets the seat, and is a no-op when repeated", () => {
    const { createBotSeat } = makeFactory();
    const { owner } = makeOwner(createBotSeat);
    const seat = owner.seatFor(ROOM, room, "Alice");

    expect(owner.release(ROOM)).toBe(seat);
    expect(seat.controller.stop).toHaveBeenCalledTimes(1);
    expect(owner.get(ROOM)).toBeNull();
    expect(owner.release(ROOM)).toBeNull();
    expect(seat.controller.stop).toHaveBeenCalledTimes(1);
  });
});
