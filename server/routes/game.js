import express from "express";
import winston from "winston";
import { createAccountStore } from "../accounts/accountStore.js";
import { createAuthGate } from "./authentication.js";
import { botPlaystyles, botDeckMethods } from "../bots/botSeat.js";
import { createRoomStore, isRoomFull, offersPlayAgain } from "../rooms/roomStore.js";
import { STEP, roomStep, stepPath, stepDocument, deniedDocument } from "../game/net/roomSteps.js";

// middleware
const logger = winston.createLogger({
  level: "info",
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [
    new winston.transports.File({ filename: "server/logs/error.log", level: "error" }),
    new winston.transports.File({ filename: "server/logs/combined.log" }),
  ],
});

/**
 * Game routes: creating and joining rooms, continuing a finished bot room, and
 * serving each room address the step the room is in.
 *
 * @param {{ rooms?: object, accounts?: object, registry?: object }} [options]
 *   `rooms` is the room store (`server/rooms/roomStore.js`), shared with the
 *   socket gateway so both write through one serialized store. `accounts` is
 *   the account store the session gate reads, injectable so a server boot
 *   shares one store across the login routes, the gate, and the socket.
 *   `registry` is the session registry the room pages read to resolve which
 *   step a room is in; without it every unfinished room reads as waiting.
 */
export function createGameRouter({ rooms = createRoomStore(), accounts = createAccountStore(), registry = null } = {}) {
  const router = express.Router();
  const { requireApiSession, requirePageSession } = createAuthGate({ accounts });

  router.get("/", (req, res) => {
    res.redirect("/play");
  });

  router.post("/createRoom", requireApiSession, (req, res, next) => {
    const { opponent, bot, deckMethod } = req.body;
    if (!["bot", "friend"].includes(opponent))
      return res.status(400).send("Invalid opponent type. Must be 'bot' or 'friend'");

    let botSpec = null;
    if (opponent === "bot") {
      if (typeof bot !== "string" || !botPlaystyles.has(bot))
        return res.status(400).send("Unknown bot.");
      if (typeof deckMethod !== "string" || !botDeckMethods.has(deckMethod))
        return res.status(400).send("Unknown deck method.");
      botSpec = { bot, deckMethod };
    }

    rooms
      .create({ opponent, bot: botSpec })
      .then((roomCode) => {
        logger.info(
          `Room created with code: ${roomCode}, opponent: ${opponent}${botSpec ? `, bot: ${botSpec.bot}/${botSpec.deckMethod}` : ""}`
        );
        res.send(roomCode);
      })
      .catch(next);
  });

  /**
   * Serve the step the room is in, wherever the request asked to be.
   *
   * Every room address resolves to the same answer, so a shared or stale link
   * always lands a player at the step the room has reached; a request for
   * another step is redirected to the canonical address for the current one.
   * A visitor who is not in the room's player list is seated by the waiting
   * room itself (`POST /:roomCode/join`) when a seat is free, and gets the
   * denied page when the room is unknown or full.
   */
  const serveRoomStep = (requested) => async (req, res, next) => {
    const { roomCode } = req.params;
    const username = req.session.username;
    try {
      const room = roomCode ? await rooms.get(roomCode) : null;
      if (!room) {
        logger.warn(`Invalid access attempt to inexistant room: ${roomCode} by user: ${username}`);
        // Add request context to help track where malformed requests originate from
        logger.warn(
          `Request details: originalUrl=${req.originalUrl}, referer=${req.headers.referer || "none"}, method=${
            req.method
          }, ip=${req.ip}, params=${JSON.stringify(req.params)}, query=${JSON.stringify(req.query)}`
        );
        return res.status(404).sendFile(deniedDocument());
      }
      // A finished room is always full: its game only started once every seat
      // was taken.
      if (!room.players.includes(username) && isRoomFull(room)) {
        logger.warn(`Invalid access attempt to room: ${roomCode} by user: ${username}`);
        return res.status(403).sendFile(deniedDocument());
      }

      const step = roomStep({ room, session: registry?.get(roomCode) ?? null });
      if (step !== requested) return res.redirect(stepPath(roomCode, step));
      return res.sendFile(stepDocument(step));
    } catch (error) {
      return next(error);
    }
  };

  // The board keeps the bare room address; the other steps are named.
  router.get("/:roomCode", requirePageSession, serveRoomStep(STEP.BOARD));
  router.get("/:roomCode/waiting", requirePageSession, serveRoomStep(STEP.WAITING));
  router.get("/:roomCode/deck", requirePageSession, serveRoomStep(STEP.DECK));
  router.get("/:roomCode/over", requirePageSession, serveRoomStep(STEP.OVER));

  /** The result of a finished room, for its players. */
  router.get("/:roomCode/result", requireApiSession, async (req, res, next) => {
    const { roomCode } = req.params;
    const username = req.session.username;
    try {
      const room = await rooms.get(roomCode);
      if (!room) return res.status(404).send("Invalid room code");
      if (!room.players.includes(username)) return res.status(403).send("You are not a player in this room.");
      if (!room.result) return res.status(409).send("This room's game has not ended.");
      return res.json({
        winner: room.result.winner,
        reason: room.result.reason,
        endedAt: room.result.endedAt,
        playAgain: offersPlayAgain(roomCode, room),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post("/:roomCode/join", requireApiSession, (req, res, next) => {
    const { roomCode } = req.params;
    const username = req.session.username;

    rooms
      .join(roomCode, username)
      .then((outcome) => {
        if (outcome === "missing") {
          logger.warn(`Attempt to join invalid room code: ${roomCode}`);
          return res.status(404).send("Invalid room code");
        }
        if (outcome === "full") {
          logger.warn(`Attempt to join full room: ${roomCode}`);
          return res.status(403).send("Room is full");
        }
        logger.info(`Player ${username} ${outcome === "seated" ? "already in" : "joined"} room: ${roomCode}`);
        return res
          .status(200)
          .send(outcome === "seated" ? `Player ${username} already in room: ${roomCode}` : `Player ${username} joined room: ${roomCode}`);
      })
      .catch(next);
  });

  /**
   * Continue a finished bot room in a fresh one against the same bot. Answers
   * the new room's code; asking again answers the same code.
   */
  router.post("/:roomCode/play-again", requireApiSession, (req, res, next) => {
    const { roomCode } = req.params;
    rooms
      .get(roomCode)
      .then((room) => {
        // The fresh room plays the same bot, which this server must still have.
        if (room?.bot && !(botPlaystyles.has(room.bot.bot) && botDeckMethods.has(room.bot.deckMethod))) {
          return { status: "retired" };
        }
        return rooms.playAgain(roomCode, req.session.username);
      })
      .then(({ status, roomCode: nextRoom }) => {
        if (status === "opened") {
          logger.info(`Room ${roomCode} continued in room: ${nextRoom}`);
          return res.send(nextRoom);
        }
        const [code, message] = {
          missing: [404, "Invalid room code"],
          forbidden: [403, "You are not a player in this room."],
          unfinished: [409, "This room's game is still being closed. Reload the page and try again."],
          unavailable: [409, "Only a bot room can be played again."],
          retired: [409, "This bot is no longer available."],
        }[status];
        return res.status(code).send(message);
      })
      .catch(next);
  });

  return router;
}
