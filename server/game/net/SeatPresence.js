export const DEFAULT_PRESENCE_GRACE_MS = 3000;

/**
 * Owns the pre-game presence windows: roomCode → username → pending expiry
 * timer. A seat holding no connections still counts as present for
 * `graceMs`, because every step of the pre-game pages detaches and
 * re-attaches a socket, and reporting a departure the moment a socket closes
 * would report one on every step change.
 */
export default class SeatPresence {
  #graceMs;
  #timers = new Map();

  constructor({ graceMs = DEFAULT_PRESENCE_GRACE_MS } = {}) {
    if (typeof graceMs !== "number" || !Number.isFinite(graceMs) || graceMs < 0) {
      throw new TypeError("presenceGraceMs must be a non-negative number.");
    }
    this.#graceMs = graceMs;
  }

  /**
   * Whether a seat counts as present: it holds a connection, or it is inside
   * the grace window that absorbs a step change or a reload.
   */
  isPresent(session, username) {
    return session.connectionCount(username) > 0 || this.#timers.get(session.roomCode)?.has(username) === true;
  }

  /** Cancel a seat's pending absence: a connection came back. */
  markPresent(roomCode, username) {
    const timers = this.#timers.get(roomCode);
    const timer = timers?.get(username);
    if (timer === undefined) return;
    clearTimeout(timer);
    timers.delete(username);
  }

  /**
   * Start a seat's grace window; `onExpire` runs when it lapses without a
   * `markPresent` or a `clear`. A seat already inside its window keeps the
   * window it has.
   */
  markGone(roomCode, username, onExpire) {
    const timers = this.#timers.get(roomCode) ?? new Map();
    this.#timers.set(roomCode, timers);
    if (timers.has(username)) return;

    const timer = setTimeout(() => {
      timers.delete(username);
      onExpire();
    }, this.#graceMs);
    timer.unref?.();
    timers.set(username, timer);
  }

  /** Drop a room's presence windows; the room they describe is gone or started. */
  clear(roomCode) {
    const timers = this.#timers.get(roomCode);
    if (!timers) return;
    for (const timer of timers.values()) clearTimeout(timer);
    this.#timers.delete(roomCode);
  }
}
