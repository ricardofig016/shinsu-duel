import EventFirehose from "./eventFirehose.js";
import BotSeats from "./BotSeats.js";
import SeatPresence, { DEFAULT_PRESENCE_GRACE_MS } from "./SeatPresence.js";
import DevConsoleGateway from "./DevConsoleGateway.js";
import { resolveSessionStart } from "./sessionStart.js";
import {
  WAITING_ROOM_MESSAGE,
  NOT_A_PARTICIPANT_MESSAGE,
  ALREADY_STARTED_MESSAGE,
  isNonEmptyString,
  isPlainObject,
  guardSeat,
} from "./inboundGuards.js";
import {
  EVENTS,
  TRANSPORT_EVENTS,
  ERROR_CODES,
  buildStateView,
  buildError,
  buildGameOverResult,
  buildWaitingPayload,
  buildDeckStatus,
  buildDeckReveal,
} from "./protocol.js";
import { isDevRoomCode } from "../devRooms.js";
import { validateDeckCards } from "../../decks/deckValidation.js";
import { offersPlayAgain } from "../../rooms/roomStore.js";

const GAME_NAMESPACE = "/game";

/**
 * Binds the Socket.IO transport to the session layer.
 *
 * Every connection is validated against the room registry (the express-session
 * username must have an account and be a participant of the room it connects
 * to), then attached to its player's seat. Seats hold many connections, so one
 * player can play from several tabs. Connecting both seats opens the pre-game
 * deck-selection phase:
 * each seat picks a deck from its own collection through `submitDeckSelect`,
 * and the game is created — with those decks — once both seats hold a valid
 * selection. The session — game and revision included — outlives every
 * disconnect, so a rejoining player resumes the exact state, open decision
 * included.
 *
 * Inbound `game-deck-select`, `game-action`, and `game-decision` messages
 * funnel through `submitDeckSelect` / `submitAction` / `submitDecision`,
 * which validate the payload shape and stamp the authenticated identity
 * before anything reaches the deck library or the engine. A bot controller
 * occupies a seat through the same connection interface and calls the same
 * entry points, without a socket.
 *
 * Dev rooms (see `isDevRoomCode`) additionally accept the console paths —
 * `debug-action`, `debug-query`, `debug-firehose`, and `debug-restart` — all
 * validated and gated by `DevConsoleGateway` and refused everywhere else. The
 * restart they can request replaces the session, which this gateway owns.
 *
 * The room's bot seat (`BotSeats`), the pre-game presence windows
 * (`SeatPresence`), and the start plan (`resolveSessionStart`) each live in
 * their own module; the gateway owns the session lifecycle that ties them
 * together.
 */
export default class SocketGateway {
  #registry;
  #rooms;
  #createGame;
  #deckLibrary;
  #catalog;
  #isAccountActive;
  #logger;
  #botSeats;
  #presence;
  #devConsole;
  /**
   * roomCode → the net-layer subscriptions attached to its started game (the
   * event bridge, and in a dev room the event firehose with the streamer that
   * produced it, so a connection joining later can be caught up). Their
   * unsubscribes let a dropped session leave nothing behind on the game it
   * abandons.
   */
  #subscriptions = new Map();

  /**
   * roomCode → the session whose start resolution is in flight, so one start
   * runs per room. Keyed by room code rather than by session object: a dev-room
   * restart replaces the session, and the replacement must be able to start.
   */
  #starting = new Map();

  /** Rooms whose result is being recorded, so a room is finished once. */
  #finishing = new Set();

  /** roomCode → connections parked while the room's second player has not joined */
  #waitingRoom = new Map();

  constructor({
    registry,
    rooms,
    createGame,
    deckLibrary,
    catalog,
    isAccountActive,
    createBotSeat = null,
    logger = null,
    presenceGraceMs = DEFAULT_PRESENCE_GRACE_MS,
  }) {
    if (!registry || typeof registry.ensureSession !== "function" || typeof registry.get !== "function") {
      throw new TypeError("SocketGateway needs a registry exposing ensureSession and get.");
    }
    if (!rooms || typeof rooms.get !== "function" || typeof rooms.recordResult !== "function") {
      throw new TypeError("SocketGateway needs a room store exposing get and recordResult.");
    }
    if (typeof createGame !== "function") throw new TypeError("createGame must be a function.");
    if (!deckLibrary || typeof deckLibrary.getOwnedDeck !== "function") {
      throw new TypeError("SocketGateway needs a deck library exposing getOwnedDeck.");
    }
    if (!isPlainObject(catalog)) throw new TypeError("SocketGateway needs a compiled card catalog.");
    if (typeof isAccountActive !== "function") {
      throw new TypeError("SocketGateway needs an isAccountActive predicate.");
    }
    const botSeats = new BotSeats({ createBotSeat, registry, submitter: this });
    if (logger !== null && typeof logger !== "object") throw new TypeError("logger must be an object or null.");
    const presence = new SeatPresence({ graceMs: presenceGraceMs });

    this.#registry = registry;
    this.#rooms = rooms;
    this.#createGame = createGame;
    this.#deckLibrary = deckLibrary;
    this.#catalog = catalog;
    this.#isAccountActive = isAccountActive;
    this.#logger = logger;
    this.#botSeats = botSeats;
    this.#presence = presence;
    this.#devConsole = new DevConsoleGateway({
      broadcastState: (session, game) => this.#broadcastState(session, game),
      answerInputError: (session, connection, error) => this.#answerInputError(session, connection, error),
      answerGameOver: (session, connection) => this.#answerGameOver(session, connection),
      restartSession: (session, connection) => this.#restartSession(session, connection),
    });
  }

  attach(io) {
    io.of(GAME_NAMESPACE).on(TRANSPORT_EVENTS.CONNECT, (socket) => {
      void this.#onConnection(socket);
    });
  }

  async #onConnection(socket) {
    const roomCode = socket.handshake?.query?.roomCode;
    const username = socket.request?.session?.username;
    const connection = {
      send: (event, payload) => socket.emit(event, payload),
      close: () => socket.disconnect(true),
    };

    try {
      if (!isNonEmptyString(roomCode)) {
        connection.send(EVENTS.GAME_ERROR, buildError("A game connection needs a room code."));
        connection.close();
        return;
      }
      if (!isNonEmptyString(username) || !(await this.#isAccountActive(username))) {
        connection.send(
          EVENTS.GAME_ERROR,
          buildError("A game connection needs an account that still exists.", ERROR_CODES.UNAUTHENTICATED)
        );
        connection.close();
        return;
      }

      const room = await this.#rooms.get(roomCode);
      if (!isPlainObject(room) || !Array.isArray(room.players) || !room.players.includes(username)) {
        connection.send(EVENTS.GAME_ERROR, buildError(NOT_A_PARTICIPANT_MESSAGE));
        connection.close();
        return;
      }

      if (room.result) {
        // A finished room only ever answers with its result: it never starts
        // another game, whatever the registry holds.
        connection.send(
          EVENTS.GAME_OVER,
          buildGameOverResult(room.result, {
            playAgain: offersPlayAgain(roomCode, room),
          })
        );
        connection.close();
        return;
      }

      this.#registerInboundHandlers(socket, roomCode, username, connection);

      let botSeat = null;
      if (room.opponent === "bot") {
        if (!this.#botSeats.available) {
          connection.send(EVENTS.GAME_ERROR, buildError("Bot opponents are not available on this server."));
          connection.close();
          return;
        }
        if (room.players.length !== 1) {
          connection.send(EVENTS.GAME_ERROR, buildError("A bot room holds exactly one player."));
          connection.close();
          return;
        }
        try {
          botSeat = this.#botSeats.seatFor(roomCode, room, username);
        } catch (error) {
          this.#log("warn", `SocketGateway: bot seat for room ${roomCode} failed to assemble`, { error: error.message });
          connection.send(EVENTS.GAME_ERROR, buildError("This room's bot configuration is invalid."));
          connection.close();
          return;
        }
      }

      if (!botSeat && room.players.length !== 2) {
        // The room's second player has not joined yet, so no session can
        // exist. Park the connection; it joins the session when the room is
        // completed by a later connection.
        this.#waitingEntries(roomCode).push({ username, connection });
        connection.send(EVENTS.GAME_WAITING, buildWaitingPayload());
        return;
      }

      const session = this.#registry.ensureSession({
        roomCode,
        usernames: botSeat ? [username, botSeat.seatName] : room.players,
        seed: room.seed,
        createGame: this.#createGame,
      });
      if (!session.hasSeat(username)) {
        connection.send(EVENTS.GAME_ERROR, buildError(NOT_A_PARTICIPANT_MESSAGE));
        connection.close();
        return;
      }

      this.#absorbWaiting(session);
      this.#attachConnection(session, username, connection);
      if (botSeat) {
        // Idempotent: the controller connection persists across reconnects;
        // a dev-room restart attaches the seat it reassembles itself.
        session.attach(botSeat.seatName, botSeat.controller.connection);
      }

      if (!session.isStarted) {
        if (session.isFull()) this.#tryStartGame(session);
        else connection.send(EVENTS.GAME_DECK_STATUS, this.#deckStatusPayload(session, username));
      } else {
        this.#sendStateView(session, username, connection);
        // The stream belongs to the game rather than to this connection, so a
        // dev-room console that attaches mid-game is caught up with the events
        // the game already produced, after its state view and before the live
        // lines that follow.
        this.#subscriptions.get(session.roomCode)?.streamer?.catchUp(connection);
      }
    } catch (error) {
      this.#log("error", `SocketGateway: connection to room ${roomCode} failed`, { error: error.message });
      connection.send(EVENTS.GAME_ERROR, buildError("The game connection failed."));
      connection.close();
    }
  }

  /**
   * Validated inbound path for the pre-game deck selection. Selectability is
   * enforced here: a normal room accepts only decks the live validation
   * calls legal, a dev room (`isDevRoomCode`) accepts anything buildable.
   * The accepted pick is stored on the session and broadcast to both seats
   * as the per-seat selection progress.
   */
  submitDeckSelect({ session, username, connection, payload }) {
    if (!isPlainObject(payload) || !isNonEmptyString(payload.deckId)) {
      connection.send(EVENTS.GAME_ERROR, buildError("Malformed deck selection payload."));
      return;
    }
    if (!guardSeat(session, username, connection)) return;
    if (session.isStarted) {
      connection.send(EVENTS.GAME_ERROR, buildError(ALREADY_STARTED_MESSAGE));
      return;
    }

    void this.#selectDeck({ session, username, connection, deckId: payload.deckId });
  }

  /**
   * Async body of `submitDeckSelect`: the deck lookup reads the library's
   * storage, so it is awaited here while the entry point stays synchronous.
   */
  async #selectDeck({ session, username, connection, deckId }) {
    const deck = await this.#deckLibrary.getOwnedDeck(deckId, username);
    if (!deck) {
      connection.send(EVENTS.GAME_ERROR, buildError("Deck not found."));
      return;
    }

    const validation = validateDeckCards(deck.cards, this.#catalog);
    if (!validation.buildable) {
      connection.send(EVENTS.GAME_ERROR, buildError(`Deck contains unknown cards: ${validation.problems.join(" ")}`));
      return;
    }
    const dev = isDevRoomCode(session.roomCode);
    if (!validation.legal && !dev) {
      connection.send(EVENTS.GAME_ERROR, buildError(`This deck is not legal: ${validation.problems.join(" ")}`));
      return;
    }

    session.setDeckPick(username, {
      deckId: deck.id,
      name: deck.name,
      cards: deck.cards,
      illegal: !validation.legal,
    });
    if (session.isFull()) this.#tryStartGame(session);
    else this.#broadcastDeckStatus(session);
  }

  /**
   * Validated inbound path for player actions. The connection is the reply
   * channel: rejections go back to the sender only, accepted state changes
   * are broadcast to every seat.
   */
  submitAction({ session, username, connection, action }) {
    if (!isPlainObject(action) || !isNonEmptyString(action.type) || !isPlainObject(action.data)) {
      connection.send(EVENTS.GAME_ERROR, buildError("Malformed action payload."));
      return;
    }
    if (!guardSeat(session, username, connection)) return;
    if (!session.isStarted) {
      connection.send(EVENTS.GAME_ERROR, buildError(WAITING_ROOM_MESSAGE));
      return;
    }

    const game = session.game;
    if (session.fault) { this.#answerFault(connection); return; }
    if (game.gameOver) {
      this.#answerGameOver(session, connection);
      return;
    }

    if (!this.#acceptVersion(session, username, connection, action)) return;

    // Identity is authoritative: the connection's player, never the payload's.
    action.data.username = username;
    action.data.source = "player";

    try {
      session.applyAction(action);
    } catch (error) {
      this.#answerInputError(session, connection, error);
      return;
    }

    this.#broadcastState(session, game);
  }

  /**
   * Validated inbound path for pending-decision resolutions. Same contract
   * as `submitAction`; the decision is rebuilt from validated fields so no
   * foreign payload reaches the engine.
   */
  submitDecision({ session, username, connection, decision }) {
    if (!isPlainObject(decision) || !isNonEmptyString(decision.decisionId) || !Array.isArray(decision.choices)) {
      connection.send(EVENTS.GAME_ERROR, buildError("Malformed decision payload."));
      return;
    }
    if (!guardSeat(session, username, connection)) return;
    if (!session.isStarted) {
      connection.send(EVENTS.GAME_ERROR, buildError(WAITING_ROOM_MESSAGE));
      return;
    }

    const game = session.game;
    if (session.fault) { this.#answerFault(connection); return; }
    if (game.gameOver) {
      this.#answerGameOver(session, connection);
      return;
    }

    if (!this.#acceptVersion(session, username, connection, decision)) return;
    try {
      session.applyDecision({ decisionId: decision.decisionId, choices: decision.choices, username });
    } catch (error) {
      this.#answerInputError(session, connection, error);
      return;
    }

    this.#broadcastState(session, game);
  }

  /**
   * Restart a dev room: drop the session and hand every connection to a fresh
   * one, which puts both seats back in the pre-game deck-selection phase. A
   * restart is deliberately not an engine action — it replaces the game rather
   * than mutating it — so the dropped session's replay artifact ends where it
   * ended and the new game records its own. A bot room's seat is replaced by a
   * freshly assembled one, assembled before the session is dropped so a seat
   * that fails to assemble leaves the room as it was. The dev console gates
   * the request before it reaches here.
   */
  #restartSession(session, connection) {
    const { roomCode, usernames, seed } = session;
    const previousBot = this.#botSeats.get(roomCode);
    const seats = session.connections();

    let bot;
    try {
      bot = this.#botSeats.reassemble(roomCode);
    } catch (error) {
      this.#log("error", `SocketGateway: bot seat for room ${roomCode} failed to reassemble`, { error: error.message });
      connection.send(EVENTS.GAME_ERROR, buildError("The restart failed: this room's bot could not be reassembled."));
      return;
    }
    this.#dropSession(session);

    const restarted = this.#registry.ensureSession({
      roomCode,
      usernames,
      seed,
      createGame: this.#createGame,
    });
    for (const { username: seat, connection: attached } of seats) {
      if (previousBot && seat === previousBot.seatName) continue;
      this.#attachConnection(restarted, seat, attached);
    }
    if (bot) restarted.attach(bot.seatName, bot.controller.connection);

    this.#broadcastDeckStatus(restarted);
  }

  #registerInboundHandlers(socket, roomCode, username, connection) {
    socket.on(EVENTS.GAME_DECK_SELECT, (payload) =>
      this.submitDeckSelect({ session: this.#registry.get(roomCode), username, connection, payload })
    );
    socket.on(EVENTS.GAME_ACTION, (action) =>
      this.submitAction({ session: this.#registry.get(roomCode), username, connection, action })
    );
    socket.on(EVENTS.GAME_DECISION, (decision) =>
      this.submitDecision({ session: this.#registry.get(roomCode), username, connection, decision })
    );
    socket.on(EVENTS.GAME_STATE_REQUEST, () =>
      this.#sendStateView(this.#registry.get(roomCode), username, connection)
    );
    socket.on(EVENTS.GAME_DEBUG_ACTION, (action) =>
      this.#devConsole.submitDebugAction({ session: this.#registry.get(roomCode), username, connection, action })
    );
    socket.on(EVENTS.GAME_DEBUG_QUERY, (query) =>
      this.#devConsole.submitDebugQuery({ session: this.#registry.get(roomCode), username, connection, query })
    );
    socket.on(EVENTS.GAME_DEBUG_FIREHOSE, (payload) =>
      this.#devConsole.submitDebugFirehose({ session: this.#registry.get(roomCode), username, connection, payload })
    );
    socket.on(EVENTS.GAME_DEBUG_RESTART, () =>
      this.#devConsole.submitDebugRestart({ session: this.#registry.get(roomCode), username, connection })
    );
    socket.on(TRANSPORT_EVENTS.DISCONNECT, () => {
      const session = this.#registry.get(roomCode);
      session?.detach(username, connection);
      if (session && session.connectionCount(username) === 0) this.#markSeatGone(session, username);
      const parked = this.#waitingRoom.get(roomCode);
      if (parked) this.#waitingRoom.set(roomCode, parked.filter((entry) => entry.connection !== connection));
    });
  }

  #answerFault(connection) {
    connection.send(EVENTS.GAME_ERROR, buildError("This match stopped because of an internal error.", ERROR_CODES.MATCH_FAULTED));
  }

  #answerInputError(session, connection, error) {
    if (!session.fault) {
      connection.send(EVENTS.GAME_ERROR, buildError(error.message));
      return;
    }
    this.#log("error", "Match resolution failed", { roomCode: session.roomCode, error: error.stack });
    for (const { connection: attached } of session.connections()) this.#answerFault(attached);
  }

  #acceptVersion(session, username, connection, move) {
    if (move.gameId === session.gameId && move.revision === session.revision) return true;
    connection.send(EVENTS.GAME_ERROR, buildError("The board changed. Try again on the current board.", ERROR_CODES.STALE_MOVE));
    this.#sendStateView(session, username, connection);
    return false;
  }

  #stateView(session, username) {
    const game = session.game;
    return {
      ...buildStateView({ game, revision: session.revision, username }),
      gameId: session.gameId,
      ...(game.gameOver ? { gameOver: this.#gameOverPayload(session) } : {}),
    };
  }

  #sendStateView(session, username, connection) {
    if (!session) {
      connection.send(EVENTS.GAME_WAITING, buildWaitingPayload());
      return;
    }
    if (!session.isStarted) {
      connection.send(EVENTS.GAME_DECK_STATUS, this.#deckStatusPayload(session, username));
      return;
    }

    if (session.fault) { this.#answerFault(connection); return; }
    const game = session.game;
    connection.send(EVENTS.GAME_INIT, this.#stateView(session, username));
    if (game.gameOver) this.#answerGameOver(session, connection);
  }

  /**
   * The selection progress payload for one viewer. It carries every seat's
   * progress, but the protocol builder is what keeps the other seat's deck
   * identity out of it (see `buildDeckStatus`).
   */
  #deckStatusPayload(session, viewer) {
    const botSeat = this.#botSeats.get(session.roomCode);
    return buildDeckStatus({
      dev: isDevRoomCode(session.roomCode),
      viewer,
      seats: session.usernames.map((username) => {
        const pick = session.getDeckPick(username);
        const isBot = botSeat !== null && username === botSeat.seatName;
        return {
          username,
          deckChosen: pick !== null,
          connected: this.#presence.isPresent(session, username),
          bot: isBot,
          deckId: pick?.deckId ?? null,
          deckName: pick?.name ?? null,
          illegal: pick?.illegal ?? false,
        };
      }),
    });
  }

  #broadcastDeckStatus(session) {
    session.broadcast(EVENTS.GAME_DECK_STATUS, (username) => this.#deckStatusPayload(session, username));
  }

  /**
   * Start a departing seat's grace window. When it expires without a
   * connection, the selection progress is broadcast again and the seat reads
   * as gone.
   */
  #markSeatGone(session, username) {
    if (session.isStarted) return;
    const { roomCode } = session;
    this.#presence.markGone(roomCode, username, () => {
      const current = this.#registry.get(roomCode);
      if (!current || current.isStarted || current.connectionCount(username) > 0) return;
      this.#broadcastDeckStatus(current);
    });
  }

  /** Attach a connection to its seat and cancel that seat's absence window. */
  #attachConnection(session, username, connection) {
    this.#presence.markPresent(session.roomCode, username);
    session.attach(username, connection);
  }

  /**
   * Attempt to create the game: both seats must hold a selection that is
   * still valid at start time. A seat whose deck was deleted, became
   * unbuildable, or (in a normal room) became illegal between pick and start
   * has its pick cleared and the room stays in the selection phase.
   *
   * Two picks landing together, and a pick racing the second connection, can
   * both ask to start the same session. Starting resolves picks
   * asynchronously, so the started flag is not yet visible when the second
   * caller enters: the in-flight guard keeps one resolution per room.
   */
  #tryStartGame(session) {
    if (this.#starting.has(session.roomCode) || session.isStarted) return;
    this.#starting.set(session.roomCode, session);
    void this.#tryStartGameAsync(session);
  }

  /**
   * Async body of `#tryStartGame`: pick validation reads the deck library.
   * Two picks resolving close together both enter here, so every exit
   * re-checks the session: a started session is never re-started, and a
   * started session never receives a deck-status broadcast.
   */
  async #tryStartGameAsync(session) {
    try {
      const start = await resolveSessionStart({
        session,
        catalog: this.#catalog,
        deckLibrary: this.#deckLibrary,
        botSeat: this.#botSeats.get(session.roomCode),
        warn: (message, meta) => this.#log("warn", message, meta),
      });
      // The registry may have replaced this session while its picks were being
      // resolved: a dev-room restart cancels the room's start and moves the
      // connections to a fresh session, so the dropped one must neither create
      // a game, nor claim the room's subscriptions, nor broadcast to sockets it
      // no longer owns.
      if (!this.#isCurrentSession(session)) return;
      if (!start) {
        if (!session.isStarted) this.#broadcastDeckStatus(session);
        return;
      }
      this.#startGame(session, start);
    } finally {
      // Only the session that registered the guard clears it: a restart may
      // already have handed the room to a successor that is resolving its own
      // start under the same room code.
      if (this.#starting.get(session.roomCode) === session) this.#starting.delete(session.roomCode);
    }
  }

  /** Whether the session is still the registry's session for its room. */
  #isCurrentSession(session) {
    return this.#registry.get(session.roomCode) === session;
  }

  #broadcastState(session, game) {
    const batch = session.batch;
    if (batch?.degraded) this.#log("warn", "Match playback capture degraded", { roomCode: session.roomCode, revision: session.revision, error: batch.error?.message });
    const result = game.gameOver ? this.#gameOverPayload(session) : null;
    session.broadcast(EVENTS.GAME_UPDATE, (username) => ({
      ...this.#stateView(session, username),
      fromRevision: session.revision - 1,
      steps: batch?.steps.get(username) ?? [],
    }));
    if (result) session.broadcast(EVENTS.GAME_OVER, () => result);
    if (game.gameOver) void this.#finishRoom(session);
  }

  /**
   * Answer one connection with the ended game's result. A session still
   * answering is a room whose result has not been recorded yet (the write
   * failed), so every answer retries closing it.
   */
  #answerGameOver(session, connection) {
    connection.send(EVENTS.GAME_OVER, this.#gameOverPayload(session));
    void this.#finishRoom(session);
  }

  /** The result of a session's ended game, as its seats receive it. */
  #gameOverPayload(session) {
    return buildGameOverResult(session.game.gameOver, {
      playAgain: offersPlayAgain(session.roomCode, {
        opponent: this.#botSeats.get(session.roomCode) !== null ? "bot" : "friend",
      }),
    });
  }

  /**
   * Close a room whose game ended: record the result on the room record, then
   * free the session. The record is what answers the room from then on, so a
   * reconnect, a page load, or a server restart all find the result instead of
   * a room that could start again.
   *
   * Runs after the ending broadcast, so every attached connection already holds
   * the result and the final state; their sockets are closed rather than left
   * to send moves to a game that no longer exists. A dev room keeps its session
   * and is never recorded: it is reused, and the console's restart replays it.
   * A failed write leaves the session in place, which still answers every seat
   * with the result and retries the close on each answer.
   */
  async #finishRoom(session) {
    const { roomCode } = session;
    if (isDevRoomCode(roomCode) || this.#finishing.has(roomCode)) return;
    this.#finishing.add(roomCode);
    try {
      await this.#rooms.recordResult(roomCode, buildGameOverResult(session.game.gameOver));
    } catch (error) {
      this.#log("error", `SocketGateway: recording the result of room ${roomCode} failed`, { error: error.message });
      return;
    } finally {
      this.#finishing.delete(roomCode);
    }
    if (!this.#isCurrentSession(session)) return;

    const bot = this.#botSeats.release(roomCode);
    for (const { username, connection } of this.#dropSession(session)) {
      if (bot && username === bot.seatName) continue;
      connection.close?.();
    }
  }

  #startGame(session, { decks, enforceDeckRules, reveal }) {
    // A session the registry no longer serves is abandoned: its connections
    // belong to its replacement, so creating a game on it would broadcast a
    // state view into a room that has moved on.
    if (session.isStarted || !this.#isCurrentSession(session)) return;
    try {
      const game = session.ensureGame({ decks, enforceDeckRules });
      session.clearDeckPicks();
      this.#presence.clear(session.roomCode);
      this.#subscribeSession(session);
      // Both picks are locked at this point, so the decks stop being secret:
      // the versus reveal goes out before the board it introduces.
      session.broadcast(EVENTS.GAME_DECK_REVEAL, () => buildDeckReveal({ seats: reveal }));
      session.broadcast(EVENTS.GAME_INIT, (username) =>
        this.#stateView(session, username)
      );
    } catch (error) {
      this.#log("error", `SocketGateway: game creation for room ${session.roomCode} failed`, { error: error.message });
      session.broadcast(EVENTS.GAME_ERROR, () => buildError(error.message));
    }
  }

  /**
   * Attach the net layer's observers to a session's freshly created game: the
   * event bridge always, and in a dev room the event firehose too. Their
   * unsubscribes are kept so a dropped session leaves nothing subscribed to
   * the game it abandons, and the streamer itself is kept so a connection that
   * joins the running game can be caught up with the stream it missed.
   */
  #subscribeSession(session) {
    if (this.#subscriptions.has(session.roomCode)) return;

    const streamer = isDevRoomCode(session.roomCode) ? new EventFirehose({ session }) : null;
    this.#subscriptions.set(session.roomCode, {
      firehose: streamer?.subscribe() ?? null,
      streamer,
    });
  }

  /**
   * Drop a room's session: detach the net layer's subscriptions from the game
   * it is leaving behind, cancel a start still resolving for it, take its
   * connections away, and remove it from the registry. The next
   * `ensureSession` for the room builds a fresh one. Returns the connections it
   * took away.
   */
  #dropSession(session) {
    const { roomCode } = session;

    const subscriptions = this.#subscriptions.get(roomCode);
    if (subscriptions) {
      subscriptions.firehose?.();
      this.#subscriptions.delete(roomCode);
    }

    // A start awaiting the deck library for the dropped session is cancelled:
    // it may not create a game on it, and the room's replacement must be free
    // to resolve its own picks.
    if (this.#starting.get(roomCode) === session) this.#starting.delete(roomCode);

    this.#presence.clear(roomCode);

    // An abandoned session keeps no connections: without this it could still
    // broadcast into live sockets.
    const connections = session.connections();
    for (const { username, connection } of connections) {
      session.detach(username, connection);
    }

    this.#registry.remove(roomCode);
    return connections;
  }

  /** Move parked connections into the freshly created session. */
  #absorbWaiting(session) {
    const parked = this.#waitingRoom.get(session.roomCode);
    if (!parked) return;
    this.#waitingRoom.delete(session.roomCode);

    for (const { username, connection } of parked) {
      if (session.hasSeat(username)) this.#attachConnection(session, username, connection);
    }
  }

  #waitingEntries(roomCode) {
    if (!this.#waitingRoom.has(roomCode)) this.#waitingRoom.set(roomCode, []);
    return this.#waitingRoom.get(roomCode);
  }

  #log(level, message, meta) {
    if (this.#logger && typeof this.#logger[level] === "function") {
      this.#logger[level](message, meta);
    }
  }
}
