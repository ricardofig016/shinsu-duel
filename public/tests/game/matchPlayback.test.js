import { MatchPlayback } from '../../game/matchPlayback.js';
import { matchCaption } from '../../game/matchCaptions.js';
import { MATCH_TIMING, matchTiming } from '../../game/matchTiming.js';

const state = (revision, round = revision) => ({ gameId: 'match', revision, round, you: { username: 'Alice' } });
const step = (id, beat, round) => ({ id, beat, type: 'round.started', data: {}, patch: { round } });
const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const shown = [];
  const beats = [];
  let release;
  let requests = 0;
  const playback = new MatchPlayback({
    render: async (view) => shown.push(view.round),
    present: async (steps, { signal }) => {
      beats.push(steps.map(({ id }) => id));
      await new Promise((resolve) => {
        release = resolve;
        signal.addEventListener('abort', resolve, { once: true });
      });
    },
    requestBaseline: () => requests++,
  });
  playback.connect();
  playback.baseline(state(1));
  return { playback, shown, beats, release: () => release(), requests: () => requests };
}

test('incoming batches wait without interrupting or discarding any beat', async () => {
  const { playback, shown, beats, release } = setup();
  await flush();
  playback.update({ ...state(2, 20), fromRevision: 1, steps: [step(1, 1, 2), step(2, 1, 3), step(3, 2, 4)] });
  await flush();
  playback.update({ ...state(3, 30), fromRevision: 2, steps: [step(1, 1, 5)] });
  expect(playback.submit(() => { throw new Error('stale input'); })).toBe(false);
  expect(shown).toEqual([1, 3]);
  expect(beats).toEqual([[1, 2]]);
  release(); await flush();
  expect(shown).toEqual([1, 3, 4]);
  release(); await flush();
  expect(shown).toEqual([1, 3, 4, 20, 5]);
  release(); await flush();
  expect(shown).toEqual([1, 3, 4, 20, 5, 30]);
  expect(playback.submit((version) => expect(version).toEqual({ gameId: 'match', revision: 3 }))).toBe(true);
  expect(playback.ready).toBe(false);
  playback.reject();
  expect(playback.ready).toBe(true);
});

test('a gap requests a fresh view and cancels in-progress presentation', async () => {
  const { playback, shown, requests } = setup();
  await flush();
  playback.update({ ...state(2), fromRevision: 1, steps: [step(1, 1, 2)] });
  await flush();
  playback.update({ ...state(4), fromRevision: 3, steps: [] });
  expect(requests()).toBe(2);
  playback.baseline(state(4));
  await flush();
  expect(shown).toEqual([1, 2, 4]);
  expect(playback.ready).toBe(true);
});

test('a stale refusal unlocks waiting without cancelling the valid newer update', async () => {
  const { playback, shown, release } = setup();
  await flush();
  expect(playback.submit(() => {})).toBe(true);
  playback.update({ ...state(2, 20), fromRevision: 1, steps: [step(1, 1, 2)] });
  await flush();
  playback.stale();
  release(); await flush();
  expect(shown).toEqual([1, 2, 20]);
  expect(playback.ready).toBe(true);
});

test('the terminal batch survives the server closing its connection', async () => {
  const { playback, shown, release } = setup();
  await flush();
  playback.update({ ...state(2, 20), gameOver: { winner: 'Alice' }, fromRevision: 1, steps: [step(1, 1, 2)] });
  await flush();
  playback.disconnect();
  release(); await flush();
  expect(shown).toEqual([1, 2, 20]);
  expect(playback.ready).toBe(false);
});

test('timing can vary by perspective, speed, and presentation key', () => {
  const entry = { type: 'unit.deployed', data: { owner: 'Alice' } };
  const settings = { enabled: true, speed: 2 };
  expect(matchTiming(entry, 'Alice', settings)).toBe(90);
  expect(matchTiming(entry, 'Bob', settings)).toBe(250);
  expect(matchTiming(entry, 'Bob', { ...settings, enabled: false })).toBe(0);
  expect(matchTiming({ ...entry, presentation: 'ultimate' }, 'Alice', settings,
    { presets: {}, steps: {}, presentations: { ultimate: { duration: 5000 } } })).toBe(2500);
});

test('every step without its own cue gets the placeholder timing', () => {
  const settings = { enabled: true, speed: 2 };
  const step = { type: 'card.drawn', data: { owner: 'Alice' } };
  expect(matchTiming(step, 'Alice', settings)).toBe(MATCH_TIMING.presets.placeholder / 2);
  expect(matchTiming(step, 'Alice', { ...settings, enabled: false })).toBe(0);
  expect(matchTiming(step, 'Alice', settings, { presets: {}, steps: {}, presentations: {} })).toBe(0);
});

test('captions describe known steps and name every other step', () => {
  expect(matchCaption({ type: 'unit.deployed', data: { owner: 'Bob', unit: { card: { name: 'Bam' } } } }, 'Alice'))
    .toBe('Bob played Bam from hand');
  expect(matchCaption({ type: 'card.drawn', data: { owner: 'Bob' } }, 'Alice')).toBe('card.drawn');
});

test('a failed baseline render asks for another baseline', async () => {
  let requests = 0;
  const playback = new MatchPlayback({
    render: async () => { throw new Error('render failed'); },
    present: async () => {},
    requestBaseline: () => requests++,
  });
  playback.connect();
  playback.baseline(state(1));
  await flush();
  expect(requests).toBe(2);
  expect(playback.ready).toBe(false);
});

test('a match fault clears queued playback and keeps input locked', async () => {
  const { playback, shown, release } = setup();
  await flush();
  playback.update({ ...state(2, 20), fromRevision: 1, steps: [step(1, 1, 2)] });
  await flush();
  playback.fault();
  release(); await flush();
  expect(shown).toEqual([1, 2]);
  expect(playback.ready).toBe(false);
});
