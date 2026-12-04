import { matchTiming } from '/game/matchTiming.js';

const preferenceKey = 'shinsu.matchPlayback';
const speeds = [0.5, 1, 2, 4];
const nameOf = (data) => data.unit?.card?.name ?? data.target?.card?.name ?? 'Unit';
const cues = {
  'unit.deployed': (d, viewer) => d.owner === viewer ? `You deployed ${nameOf(d)}` : `${d.owner} played ${nameOf(d)} from hand`,
  'unit.summoned': (d) => `${nameOf(d)} was summoned`,
  'unit.damaged': (d, _v, cause) => `${(cause?.kind === 'condition' ? cause.key : cause?.unit?.card?.name ?? cause?.card?.name ?? 'Damage')}: ${nameOf(d)} −${d.amount} HP`,
  'unit.healed': (d) => `${nameOf(d)} +${d.amount} HP`,
  'unit.removed': (d) => `${nameOf(d)} left the board`,
  'unit.saved': (d) => `${nameOf(d)} survived with Undying`,
  'damage.prevented': (d) => `${nameOf(d)} blocked the hit`,
  'passive.triggered': (d) => `${nameOf(d)}: passive triggered`,
  'round.ending': (d) => `Round ${d.round} ending`,
  'turn.started': (d, viewer) => d.username === viewer ? 'Your turn' : `${d.username}'s turn`,
};

function wait(duration, signal) {
  return new Promise((resolve) => {
    if (signal.aborted || duration <= 0) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, duration);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export function createMatchPresentation(showPeekReveal) {
  const cue = document.querySelector('#match-cue');
  const toggle = document.querySelector('#match-cues');
  const speed = document.querySelector('#match-speed');
  const peekButton = document.querySelector('#match-peek');
  const settings = { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, speed: 1 };
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    if (typeof saved?.enabled === 'boolean') settings.enabled = saved.enabled;
    if (speeds.includes(saved?.speed)) settings.speed = saved.speed;
  } catch { /* Playback is usable without storage. */ }
  let lastPeek = null;
  let activeDwell = null;
  function sync() {
    toggle.textContent = settings.enabled ? 'Cues on' : 'Cues off';
    toggle.setAttribute('aria-pressed', String(settings.enabled));
    speed.textContent = `${settings.speed}×`;
  }
  function save() {
    sync();
    try { localStorage.setItem(preferenceKey, JSON.stringify(settings)); } catch { /* Optional preference. */ }
  }
  sync();
  toggle.addEventListener('click', () => {
    settings.enabled = !settings.enabled;
    if (!settings.enabled) activeDwell?.abort();
    save();
  });
  speed.addEventListener('click', () => {
    settings.speed = speeds[(speeds.indexOf(settings.speed) + 1) % speeds.length];
    save();
  });
  peekButton.addEventListener('click', () => { if (lastPeek) showPeekReveal(lastPeek); });
  return async (steps, { after, signal }) => {
    const viewer = after.you.username;
    const lines = [];
    let duration = 0;
    for (const step of steps) {
      if (step.type === 'card.revealed') {
        lastPeek = step.data;
        peekButton.hidden = false;
        showPeekReveal(lastPeek);
      }
      const ms = matchTiming(step, viewer, settings);
      if (ms > 0) {
        duration = Math.max(duration, ms);
        const line = cues[step.type]?.(step.data, viewer, step.cause);
        if (line) lines.push(line);
      }
    }
    if (!duration) return;
    if (lines.length) {
      cue.textContent = lines.join(' · ');
      cue.hidden = false;
    }
    activeDwell = new AbortController();
    try { await wait(duration, AbortSignal.any([signal, activeDwell.signal])); }
    finally { activeDwell = null; cue.hidden = true; }
  };
}
