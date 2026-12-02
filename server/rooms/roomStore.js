import crypto from "node:crypto";
import path from "node:path";
import fs from "fs-extra";
import { readJsonFile } from "../utils/file-util.js";
import { generateSeed } from "../game/utils/SeededRng.js";
import { isDevRoomCode } from "../game/devRooms.js";

/**
 * Room records — one per room code, keyed by code.
 *
 * A record is `{ players, opponent, bot?, seed, result?, nextRoom? }`. `result`
 * is `{ winner, reason, endedAt }` and marks the room finished: it is written
 * once, when the room's game ends, and a finished room never starts another
 * game. `nextRoom` is the room a finished bot room's player continued in.
 *
 * The store is the only writer of room records. The game routes (creating and
 * joining rooms) and the socket gateway (recording results) share one store per
 * server boot, because every mutation is a read-modify-write of the whole
 * collection and the store serializes them; two stores over the same storage
 * would lose each other's writes. Reads queue in the same order, so a read
 * that was asked for after a write sees it.
 */

/** The only declaration of where room records live. */
export const roomsFilePath = path.resolve("server/data/rooms.json");

const ROOM_CODE_SPACE = 36 ** 6;

function freshRoomCode(rooms) {
  let roomCode;
  do roomCode = crypto.randomInt(0, ROOM_CODE_SPACE).toString(36).toUpperCase().padStart(6, "0");
  while (rooms[roomCode]);
  return roomCode;
}

/**
 * Room records in a JSON file, the production storage. A write lands in a
 * temporary file that replaces the records in one rename, so a reader never
 * sees a half-written file.
 */
export function fileRoomStorage(filePath = roomsFilePath) {
  return {
    read: () => readJsonFile(filePath),
    write: async (rooms) => {
      const temporary = `${filePath}.${process.pid}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(rooms, null, 2));
      await fs.rename(temporary, filePath);
    },
  };
}

/**
 * Room records in a caller-owned object, for embedded and test boots. Reads
 * return the object itself and writes replace its contents, so the caller sees
 * every change through the object it passed in.
 */
export function memoryRoomStorage(rooms = {}) {
  return {
    read: async () => rooms,
    write: async (next) => {
      if (next === rooms) return;
      for (const code of Object.keys(rooms)) delete rooms[code];
      Object.assign(rooms, next);
    },
  };
}

/**
 * Whether a room's human seats are all taken. A bot room is full once its
 * creator has claimed the seat: the other seat belongs to the bot.
 * @param {object} room a room record
 */
export function isRoomFull(room) {
  return room.players.length >= 2 || (room.opponent === "bot" && room.players.length >= 1);
}

/**
 * Whether a room, once finished, offers its player a fresh game against the
 * same opponent. Only a bot room does: a friend needs to agree to a rematch,
 * and a dev room is replayed with the console's restart instead.
 * @param {string} roomCode
 * @param {{ opponent: string }} room a room record
 */
export function offersPlayAgain(roomCode, room) {
  return room.opponent === "bot" && !isDevRoomCode(roomCode);
}

function assertResult(result) {
  if (!result || typeof result !== "object") throw new TypeError("A room result needs a winner and a reason.");
  for (const field of ["winner", "reason"]) {
    if (typeof result[field] !== "string" || result[field].trim() === "") {
      throw new TypeError(`A room result needs a non-empty ${field}.`);
    }
  }
}

/**
 * @param {{ storage?: { read: () => Promise<object>, write: (rooms: object) => Promise<void> },
 *   now?: () => Date }} [options] `now` stamps a result's `endedAt`
 */
export function createRoomStore({ storage = fileRoomStorage(), now = () => new Date() } = {}) {
  let queue = Promise.resolve();
  const exclusive = (task) => {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  };

  const copy = (room) => (room ? structuredClone(room) : null);

  return {
    /** @returns {Promise<object|null>} a copy of the room record, or null for an unknown code */
    get(roomCode) {
      return exclusive(async () => {
        const rooms = await storage.read();
        return copy(Object.prototype.hasOwnProperty.call(rooms, roomCode) ? rooms[roomCode] : null);
      });
    },

    /**
     * Create an empty room with a fresh code and seed.
     * @param {{ opponent: "bot"|"friend", bot?: { bot: string, deckMethod: string }|null }} spec
     * @returns {Promise<string>} the new room code
     */
    create({ opponent, bot = null }) {
      if (!["bot", "friend"].includes(opponent)) throw new TypeError(`Unknown opponent type "${opponent}".`);
      if ((opponent === "bot") !== (bot !== null)) throw new TypeError("A bot spec belongs to bot rooms only.");
      return exclusive(async () => {
        const rooms = await storage.read();
        const roomCode = freshRoomCode(rooms);
        rooms[roomCode] = { players: [], opponent, ...(bot ? { bot: { ...bot } } : {}), seed: generateSeed() };
        await storage.write(rooms);
        return roomCode;
      });
    },

    /**
     * Seat a player in a room.
     * @returns {Promise<"joined"|"seated"|"missing"|"full">} `seated` when the
     *   player already held a seat
     */
    join(roomCode, username) {
      return exclusive(async () => {
        const rooms = await storage.read();
        const room = rooms[roomCode];
        if (!room) return "missing";
        if (room.players.includes(username)) return "seated";
        if (isRoomFull(room)) return "full";
        room.players.push(username);
        await storage.write(rooms);
        return "joined";
      });
    },

    /**
     * Open the room a finished bot room's player continues in: a fresh bot
     * room with the same bot spec, with the player already seated. The new
     * code is kept on the finished room as `nextRoom`, so asking again (a
     * second click, a second tab) lands in the same room instead of opening
     * another.
     *
     * @returns {Promise<{ status: "opened"|"missing"|"forbidden"|"unfinished"|"unavailable", roomCode?: string }>}
     *   `forbidden` when the player has no seat in the room, `unfinished` while
     *   its game has no result, `unavailable` for a room that is not a bot room
     */
    playAgain(roomCode, username) {
      return exclusive(async () => {
        const rooms = await storage.read();
        const room = rooms[roomCode];
        if (!room) return { status: "missing" };
        if (!room.players.includes(username)) return { status: "forbidden" };
        if (!room.result) return { status: "unfinished" };
        if (!offersPlayAgain(roomCode, room)) return { status: "unavailable" };
        if (room.nextRoom && rooms[room.nextRoom]) return { status: "opened", roomCode: room.nextRoom };

        const nextRoom = freshRoomCode(rooms);
        rooms[nextRoom] = { players: [username], opponent: "bot", bot: { ...room.bot }, seed: generateSeed() };
        room.nextRoom = nextRoom;
        await storage.write(rooms);
        return { status: "opened", roomCode: nextRoom };
      });
    },

    /**
     * Mark a room finished. The first result is the room's result: recording
     * again leaves it untouched and returns the stored one.
     * @param {string} roomCode
     * @param {{ winner: string, reason: string }} result
     * @returns {Promise<{ winner: string, reason: string, endedAt: string }>}
     */
    recordResult(roomCode, result) {
      assertResult(result);
      return exclusive(async () => {
        const rooms = await storage.read();
        const room = rooms[roomCode];
        if (!room) throw new Error(`Unknown room "${roomCode}".`);
        if (!room.result) {
          room.result = { winner: result.winner, reason: result.reason, endedAt: now().toISOString() };
          await storage.write(rooms);
        }
        return copy(room.result);
      });
    },
  };
}
