import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createRoomStore,
  memoryRoomStorage,
  fileRoomStorage,
  isRoomFull,
  offersPlayAgain,
} from "../roomStore.js";

const ENDED_AT = new Date("2026-01-02T03:04:05.000Z");
const RESULT = { winner: "Bob", reason: "deck exhausted" };
const BOT = { bot: "drunk", deckMethod: "generated" };

const makeStore = (rooms = {}) => ({
  rooms,
  store: createRoomStore({ storage: memoryRoomStorage(rooms), now: () => ENDED_AT }),
});

describe("room store: creating and joining", () => {
  test("create stores an empty room with a fresh code and a seed", async () => {
    const { rooms, store } = makeStore();

    const friend = await store.create({ opponent: "friend" });
    const bot = await store.create({ opponent: "bot", bot: BOT });

    expect(friend).toMatch(/^[0-9A-Z]{6}$/);
    expect(bot).not.toBe(friend);
    expect(rooms[friend]).toEqual({ players: [], opponent: "friend", seed: expect.any(Number) });
    expect(rooms[bot]).toEqual({ players: [], opponent: "bot", bot: BOT, seed: expect.any(Number) });
  });

  test("create refuses an unknown opponent and a mismatched bot spec", () => {
    const { store } = makeStore();
    expect(() => store.create({ opponent: "ghost" })).toThrow(TypeError);
    expect(() => store.create({ opponent: "bot" })).toThrow(TypeError);
    expect(() => store.create({ opponent: "friend", bot: BOT })).toThrow(TypeError);
  });

  test("join seats players until the room is full", async () => {
    const { rooms, store } = makeStore({ R1: { players: [], opponent: "friend", seed: 1 } });

    expect(await store.join("R1", "Alice")).toBe("joined");
    expect(await store.join("R1", "Alice")).toBe("seated");
    expect(await store.join("R1", "Bob")).toBe("joined");
    expect(await store.join("R1", "Mallory")).toBe("full");
    expect(await store.join("NOPE", "Alice")).toBe("missing");
    expect(rooms.R1.players).toEqual(["Alice", "Bob"]);
  });

  test("concurrent joins never lose a seat", async () => {
    const { rooms, store } = makeStore({ R1: { players: [], opponent: "friend", seed: 1 } });
    await Promise.all([store.join("R1", "Alice"), store.join("R1", "Bob")]);
    expect([...rooms.R1.players].sort()).toEqual(["Alice", "Bob"]);
  });

  test("get returns a copy, so a caller cannot mutate the stored record", async () => {
    const { rooms, store } = makeStore({ R1: { players: ["Alice"], opponent: "friend", seed: 1 } });
    const room = await store.get("R1");
    room.players.push("Mallory");
    expect(rooms.R1.players).toEqual(["Alice"]);
    expect(await store.get("NOPE")).toBeNull();
    expect(await store.get("constructor")).toBeNull();
  });

  test("a bot room is full once its creator is seated", () => {
    expect(isRoomFull({ players: ["Alice"], opponent: "bot" })).toBe(true);
    expect(isRoomFull({ players: ["Alice"], opponent: "friend" })).toBe(false);
    expect(isRoomFull({ players: ["Alice", "Bob"], opponent: "friend" })).toBe(true);
  });
});

describe("room store: results", () => {
  test("recordResult stamps the result once; a second result never replaces it", async () => {
    const { rooms, store } = makeStore({ R1: { players: ["Alice", "Bob"], opponent: "friend", seed: 1 } });

    const first = await store.recordResult("R1", RESULT);
    const second = await store.recordResult("R1", { winner: "Alice", reason: "lighthouses depleted" });

    const expected = { ...RESULT, endedAt: ENDED_AT.toISOString() };
    expect(first).toEqual(expected);
    expect(second).toEqual(expected);
    expect(rooms.R1.result).toEqual(expected);
  });

  test("recordResult refuses a malformed result and an unknown room", async () => {
    const { store } = makeStore({ R1: { players: [], opponent: "friend", seed: 1 } });
    expect(() => store.recordResult("R1", null)).toThrow(TypeError);
    expect(() => store.recordResult("R1", { winner: "", reason: "x" })).toThrow(TypeError);
    expect(() => store.recordResult("R1", { winner: "Bob" })).toThrow(TypeError);
    await expect(store.recordResult("NOPE", RESULT)).rejects.toThrow(/Unknown room/);
  });

  test("the file storage persists the result for the next boot", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "shinsu-rooms-"));
    const filePath = path.join(directory, "rooms.json");
    try {
      fs.writeFileSync(filePath, JSON.stringify({ R1: { players: ["Alice", "Bob"], opponent: "friend", seed: 1 } }));
      await createRoomStore({ storage: fileRoomStorage(filePath), now: () => ENDED_AT }).recordResult("R1", RESULT);

      const reopened = createRoomStore({ storage: fileRoomStorage(filePath) });
      expect((await reopened.get("R1")).result).toEqual({ ...RESULT, endedAt: ENDED_AT.toISOString() });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("room store: play again", () => {
  const finishedBotRoom = () => ({
    players: ["Alice"],
    opponent: "bot",
    bot: BOT,
    seed: 1,
    result: { ...RESULT, endedAt: ENDED_AT.toISOString() },
  });

  test("opens a fresh bot room with the player seated and the same bot", async () => {
    const { rooms, store } = makeStore({ R1: finishedBotRoom() });

    const outcome = await store.playAgain("R1", "Alice");

    expect(outcome.status).toBe("opened");
    expect(rooms[outcome.roomCode]).toEqual({ players: ["Alice"], opponent: "bot", bot: BOT, seed: expect.any(Number) });
    expect(rooms.R1.nextRoom).toBe(outcome.roomCode);
  });

  test("asking again, even concurrently, lands in the same room", async () => {
    const { rooms, store } = makeStore({ R1: finishedBotRoom() });

    const [first, second] = await Promise.all([store.playAgain("R1", "Alice"), store.playAgain("R1", "Alice")]);
    const third = await store.playAgain("R1", "Alice");

    expect(second.roomCode).toBe(first.roomCode);
    expect(third.roomCode).toBe(first.roomCode);
    expect(Object.keys(rooms)).toHaveLength(2);
  });

  test("refuses strangers, unknown and unfinished rooms, and rooms that are not bot rooms", async () => {
    const { store } = makeStore({
      R1: finishedBotRoom(),
      R2: { ...finishedBotRoom(), result: undefined },
      R3: { players: ["Alice", "Bob"], opponent: "friend", seed: 1, result: { ...RESULT, endedAt: "x" } },
      TESTROOM01: finishedBotRoom(),
    });

    expect(await store.playAgain("R1", "Mallory")).toEqual({ status: "forbidden" });
    expect(await store.playAgain("NOPE", "Alice")).toEqual({ status: "missing" });
    expect(await store.playAgain("R2", "Alice")).toEqual({ status: "unfinished" });
    expect(await store.playAgain("R3", "Alice")).toEqual({ status: "unavailable" });
    expect(await store.playAgain("TESTROOM01", "Alice")).toEqual({ status: "unavailable" });
  });

  test("only a bot room outside the dev rooms offers another game", () => {
    expect(offersPlayAgain("AB12CD", { opponent: "bot" })).toBe(true);
    expect(offersPlayAgain("AB12CD", { opponent: "friend" })).toBe(false);
    expect(offersPlayAgain("TESTROOM01", { opponent: "bot" })).toBe(false);
  });
});

describe("memory storage", () => {
  test("writes land in the caller's object", async () => {
    const rooms = { OLD: { players: [] } };
    const storage = memoryRoomStorage(rooms);
    await storage.write({ NEW: { players: ["Alice"] } });
    expect(rooms).toEqual({ NEW: { players: ["Alice"] } });
  });
});
