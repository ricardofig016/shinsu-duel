/**
 * Owns the bot seat of every bot room: roomCode → `{ seat, args }`, the seat
 * assembled for the room's current session and the arguments that assembled
 * it. The seat persists across reconnects; a dev-room restart stops it and
 * assembles a fresh one from the same arguments, so the replacement game
 * starts from a fresh controller and the room seed's own bot rng.
 */
export default class BotSeats {
  #createBotSeat;
  #registry;
  #submitter;
  #seats = new Map();

  /**
   * @param {object} args
   * @param {Function|null} args.createBotSeat the bot seat factory, or null on a server without bots
   * @param {object} args.registry the session registry handed to every seat
   * @param {object} args.submitter the validated player paths every seat's controller submits through
   */
  constructor({ createBotSeat, registry, submitter }) {
    if (createBotSeat !== null && typeof createBotSeat !== "function") {
      throw new TypeError("createBotSeat must be a function or null.");
    }
    this.#createBotSeat = createBotSeat;
    this.#registry = registry;
    this.#submitter = submitter;
  }

  /** Whether this server can seat a bot at all. */
  get available() {
    return this.#createBotSeat !== null;
  }

  /**
   * The room's bot seat, assembled on the first call and reused until a
   * restart replaces it or the room releases it. Assembling validates the
   * room's bot spec and throws on a record this server cannot honor.
   *
   * @param {string} roomCode the room code
   * @param {object} room the room record
   * @param {string} opponentName the human seat the bot plays against
   */
  seatFor(roomCode, room, opponentName) {
    const existing = this.get(roomCode);
    if (existing) return existing;
    if (!this.available) throw new Error("Bot opponents are not available on this server.");
    const args = {
      roomCode,
      spec: room.bot,
      seed: room.seed,
      opponentName,
      registry: this.#registry,
      submitter: this.#submitter,
    };
    const seat = this.#createBotSeat(args);
    this.#seats.set(roomCode, { seat, args });
    return seat;
  }

  /** The room's current bot seat, or null for a room without one. */
  get(roomCode) {
    return this.#seats.get(roomCode)?.seat ?? null;
  }

  /**
   * Replace a room's bot seat with a freshly assembled one, stopping the old
   * controller so nothing it scheduled reaches the replacement session.
   * Returns the fresh seat, or null for a room without a bot. Throws, leaving
   * the old seat in place, when the seat cannot be assembled.
   */
  reassemble(roomCode) {
    const entry = this.#seats.get(roomCode);
    if (!entry) return null;
    const seat = this.#createBotSeat(entry.args);
    entry.seat.controller.stop();
    this.#seats.set(roomCode, { seat, args: entry.args });
    return seat;
  }

  /**
   * Forget a room's bot seat and stop its controller. Returns the released
   * seat, or null for a room without one.
   */
  release(roomCode) {
    const seat = this.get(roomCode);
    this.#seats.delete(roomCode);
    seat?.controller.stop();
    return seat;
  }
}
