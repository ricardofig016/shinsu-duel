import { applyBoardPatch, validMatchStep } from './matchSteps.js';

export class MatchPlayback {
  #queue = [];
  #active = false;
  #latest = null;
  #shown = null;
  #connected = false;
  #needsBaseline = true;
  #waiting = false;
  #faulted = false;
  #cancel = new AbortController();
  #hooks;

  constructor(hooks) { this.#hooks = hooks; }

  get hasTerminalUpdate() { return Boolean(this.#latest?.gameOver); }

  get ready() {
    return this.#connected && !this.#needsBaseline && !this.#faulted && !this.#waiting &&
      !this.#active && this.#shown !== null && this.#shown === this.#latest && !this.#latest.gameOver;
  }

  connect() { this.#connected = true; this.#hooks.requestBaseline(); }

  disconnect() {
    this.#connected = false;
    if (!this.#latest?.gameOver) this.#reset();
    this.#changed();
  }

  #reset() {
    this.#needsBaseline = true;
    this.#waiting = false;
    this.#queue.length = 0;
    this.#cancel.abort();
    this.#cancel = new AbortController();
  }

  baseline(state) {
    if (this.#faulted || !state?.gameId || !Number.isSafeInteger(state.revision)) return;
    if (this.#latest?.gameId === state.gameId && (state.revision < this.#latest.revision ||
      (!this.#needsBaseline && state.revision === this.#latest.revision))) return;
    this.#reset();
    this.#needsBaseline = false;
    this.#enqueue(state, []);
  }

  update(payload) {
    const { steps, fromRevision, ...state } = payload ?? {};
    if (this.#needsBaseline || this.#faulted) return;
    if (state.gameId === this.#latest.gameId && state.revision <= this.#latest.revision) return;
    if (state.gameId !== this.#latest.gameId || fromRevision !== this.#latest.revision || state.revision !== fromRevision + 1 ||
      !Array.isArray(steps) || !steps.every((step, index) => validMatchStep(step, index, steps[index - 1]?.beat ?? 0))) {
      this.#reset();
      this.#changed();
      this.#hooks.requestBaseline();
      return;
    }
    this.#enqueue(state, steps);
  }

  submit(send) {
    if (!this.ready) return false;
    this.#waiting = true;
    this.#changed();
    try { send({ gameId: this.#shown.gameId, revision: this.#shown.revision }); }
    catch (error) { this.reject(); this.#hooks.onError?.(error); return false; }
    return true;
  }

  stale() { this.#waiting = false; this.#changed(); }

  reject() { this.#waiting = false; this.#changed(); }
  fault() { this.#faulted = true; this.#reset(); this.#changed(); }

  #changed() { this.#hooks.onReady?.(this.ready, this.#shown); }

  #enqueue(state, steps) {
    this.#latest = state;
    this.#waiting = false;
    this.#queue.push({ state, steps, signal: this.#cancel.signal });
    void this.#drain();
  }

  async #drain() {
    if (this.#active) return;
    this.#active = true;
    this.#changed();
    try {
      while (this.#queue.length) {
        const { state, steps, signal } = this.#queue.shift();
        let shown = this.#shown;
        try {
          for (let index = 0; index < steps.length && !signal.aborted;) {
            const beat = [];
            const number = steps[index].beat;
            const before = shown;
            do {
              const step = steps[index++];
              shown = applyBoardPatch(shown, step.patch);
              beat.push(step);
            } while (steps[index]?.beat === number);
            if (before !== shown) await this.#hooks.render(shown);
            if (!signal.aborted) await this.#hooks.present(beat, { before, after: shown, signal });
          }
        } catch (error) { this.#hooks.onError?.(error); }
        if (signal.aborted) continue;
        try {
          await this.#hooks.render(state);
          if (!signal.aborted) {
            this.#shown = state;
            this.#hooks.onCommit?.(state);
          }
        } catch (error) {
          this.#reset();
          this.#hooks.onError?.(error);
          this.#hooks.requestBaseline();
        }
      }
    } finally {
      this.#active = false;
      this.#changed();
    }
  }
}
