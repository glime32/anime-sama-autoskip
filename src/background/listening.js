// Fait écouter les épisodes à l'avance par une page cachée, garde les résultats, et prévient les onglets.
import '../timestamps/fingerprint.js';
import { clear as clearStore, get as getStored } from '../listen/store.js';

const { FP_FPS, findCommon } = globalThis.asFingerprint;
const PAGE = 'src/listen/page.html';
const FOUND = 'as_found_v1:';
const SHIFTS = 'as_shifts_v1';
const MAX_SEASONS = 40;

let changed = async () => {};
export function whenDecided(callback) { changed = callback; }

// --- résultats

export async function foundFor(listenKey, episode) {
  const key = FOUND + listenKey;
  return (await chrome.storage.local.get(key))[key]?.[episode] || null;
}

async function saveFound({ season, episode, found, duration, neighbours, themes, early = false }) {
  const key = FOUND + season;
  const all = (await chrome.storage.local.get(key))[key] || {};
  if (early && all[episode] && !all[episode].early) return;
  all[episode] = { found, duration, neighbours, themes, early, at: Date.now() };
  await chrome.storage.local.set({ [key]: all });
  const { as_seasons = [] } = await chrome.storage.local.get('as_seasons');
  if (as_seasons[0] !== key) {
    const seasons = [key, ...as_seasons.filter((k) => k !== key)];
    const old = seasons.splice(MAX_SEASONS);
    if (old.length) await chrome.storage.local.remove(old);
    await chrome.storage.local.set({ as_seasons: seasons });
  }
  await changed(season, episode);
}

export async function clearListening() {
  const { as_seasons = [] } = await chrome.storage.local.get('as_seasons');
  await chrome.storage.local.remove(['as_seasons', SHIFTS, ...as_seasons]);
  await clearStore();
}

// --- page cachée

let ready = null;
let next = null;

async function openPage() {
  const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (open.length) return;
  const loaded = new Promise((r) => { ready = r; });
  await chrome.offscreen.createDocument({
    url: PAGE, reasons: ['WORKERS'],
    justification: 'Compare le son et les images des épisodes pour trouver openings, eyecatchs, résumés et endings.'
  }).catch(() => ready?.());
  await Promise.race([loaded, new Promise((r) => setTimeout(r, 4000))]);
}

const toPage = (detail) => chrome.runtime.sendMessage({ type: 'AS_LISTEN', detail }).catch(() => {});

let planning = false;
export async function startPlan(plan) {
  planning = true;
  await openPage();
  await toPage({ type: 'plan', plan });
}

export async function startThemes(request) {
  await openPage();
  await toPage(request);
}

// La saison suivante attend que les épisodes en cours soient prêts
export function queuePlan(plan) { next = plan; }

export async function holdListening(on) {
  const open = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (open.length) await toPage({ type: 'hold', on });
}

export async function onListened(detail) {
  if (detail.type === 'ready') ready?.();
  else if (detail.type === 'found') await saveFound(detail);
  else if (detail.type === 'themes') {
    if (!planning) await toPage({ type: 'rest' });
    if (detail.slugs.length) for (const d of [0, 1]) await changed(detail.listenKey, detail.episode + d);
  } else if (detail.type === 'idle') {
    planning = false;
    if (next) {
      const plan = next;
      next = null;
      await startPlan(plan);
    } else await toPage({ type: 'rest' });
  }
}

// --- calage : les horaires viennent d'un autre lecteur, on vérifie sur le son du vrai

const shiftKey = (listenKey, episode, duration) => `${listenKey}:e${episode}:${Math.round(duration)}`;

export async function shiftFor(listenKey, episode, duration) {
  const { [SHIFTS]: all = {} } = await chrome.storage.local.get(SHIFTS);
  return all[shiftKey(listenKey, episode, duration)];
}

// Renvoie true quand un nouveau décalage vient d'être mesuré
export async function measureShift(listenKey, { episode, duration, startSec, words }) {
  const key = shiftKey(listenKey, episode, duration);
  const { [SHIFTS]: all = {} } = await chrome.storage.local.get(SHIFTS);
  if (key in all) return false;
  const print = await getStored('prints', `${listenKey}:e${episode}`);
  if (!print) return false;
  const [run] = findCommon(Uint32Array.from(words), print.words, {
    minSec: 5, maxBer: 0.25,
    bFrom: Math.max(0, Math.round((startSec - 60) * FP_FPS)),
    bTo: Math.min(print.words.length, Math.round((startSec + 80) * FP_FPS))
  });
  if (!run) return false;
  const shift = startSec + (run.a - run.b) / FP_FPS;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete all[k];
  all[key] = Math.abs(shift) < 0.3 ? 0 : Math.round(shift * 100) / 100;
  await chrome.storage.local.set({ [SHIFTS]: all });
  return all[key] !== 0;
}

export function shiftTimestamps(ts, d) {
  if (!d) return ts;
  const move = (s) => s && { ...s, start: Math.max(0, s.start + d), end: s.end == null ? s.end : s.end + d, ...(s.recapEnd ? { recapEnd: s.recapEnd + d } : {}) };
  return {
    ...ts, recap: move(ts.recap), opening: move(ts.opening), postOpRecap: move(ts.postOpRecap), ending: move(ts.ending),
    postCredits: move(ts.postCredits), preview: move(ts.preview), intermissions: ts.intermissions.map(move), meta: { ...ts.meta, shift: d }
  };
}
