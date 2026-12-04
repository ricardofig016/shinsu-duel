import { matchCaption } from '/game/matchCaptions.js';
import { matchTiming } from '/game/matchTiming.js';

const preferenceKey = 'shinsu.matchPlayback';
const speeds = [0.5, 1, 2, 4];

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

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function createMatchPresentation(showPeekReveal) {
  const visuals = document.querySelector('#match-visuals');
  const captionList = document.querySelector('#match-captions');
  const cuesButton = document.querySelector('#match-cues');
  const captionsButton = document.querySelector('#match-caption-toggle');
  const speed = document.querySelector('#match-speed');
  const peekButton = document.querySelector('#match-peek');
  const settings = { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, captions: false, speed: 1 };
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey));
    if (typeof saved?.enabled === 'boolean') settings.enabled = saved.enabled;
    if (typeof saved?.captions === 'boolean') settings.captions = saved.captions;
    if (speeds.includes(saved?.speed)) settings.speed = saved.speed;
  } catch { /* Playback is usable without storage. */ }
  let lastPeek = null;
  let activeBeat = null;
  function sync() {
    cuesButton.textContent = settings.enabled ? 'Cues on' : 'Cues off';
    cuesButton.setAttribute('aria-pressed', String(settings.enabled));
    captionsButton.textContent = settings.captions ? 'Captions on' : 'Captions off';
    captionsButton.setAttribute('aria-pressed', String(settings.captions));
    captionList.hidden = !settings.captions;
    speed.textContent = `${settings.speed}×`;
  }
  function save() {
    sync();
    try { localStorage.setItem(preferenceKey, JSON.stringify(settings)); } catch { /* Optional preference. */ }
  }
  sync();
  cuesButton.addEventListener('click', () => {
    settings.enabled = !settings.enabled;
    if (!settings.enabled) activeBeat?.abort();
    save();
  });
  captionsButton.addEventListener('click', () => {
    settings.captions = !settings.captions;
    save();
  });
  speed.addEventListener('click', () => {
    settings.speed = speeds[(speeds.indexOf(settings.speed) + 1) % speeds.length];
    save();
  });
  peekButton.addEventListener('click', () => { if (lastPeek) showPeekReveal(lastPeek); });

  async function playCue(step, viewer, duration, signal) {
    const visual = element('div', 'match-placeholder-cue');
    visual.style.animationDuration = `${duration}ms`;
    const caption = settings.captions ? element('li', 'match-caption', matchCaption(step, viewer)) : null;
    visuals.append(visual);
    if (caption) captionList.append(caption);
    try { await wait(duration, signal); }
    finally { visual.remove(); caption?.remove(); }
  }

  return async (steps, { after, signal }) => {
    const viewer = after.you.username;
    const cues = [];
    for (const step of steps) {
      if (step.type === 'card.revealed') {
        lastPeek = step.data;
        peekButton.hidden = false;
        showPeekReveal(lastPeek);
      }
      const duration = matchTiming(step, viewer, settings);
      if (duration > 0) cues.push([step, duration]);
    }
    if (!cues.length) return;
    activeBeat = new AbortController();
    const beatSignal = AbortSignal.any([signal, activeBeat.signal]);
    try { await Promise.all(cues.map(([step, duration]) => playCue(step, viewer, duration, beatSignal))); }
    finally { activeBeat = null; }
  };
}
