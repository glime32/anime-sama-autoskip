import './fingerprint.js';

const { FP_FPS, findCommon } = globalThis.asFingerprint;

const KEEP_PER_SEASON = 5;
const MAX_EPISODES = 40;
const INDEX_KEY = 'as_fp_index_v1';
const LOOKBACK_SEC = 14;

const ZONES = {
  op: [0, 0.65],
  intermission: [0.18, 0.85],
  ed: [0.6, 1],
  preview: [0.8, 1]
};

const round2 = (n) => Math.round(n * 100) / 100;
const frames = (sec) => Math.max(0, Math.round(sec * FP_FPS));
const inZone = (kind, start, duration) => {
  const [lo, hi] = ZONES[kind];
  return start >= duration * lo - 1 && start <= duration * hi;
};
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

// Cherche dans [from, to] de l'épisode les passages déjà repérés dans les épisodes voisins.
export function locateKnown(words, from, to, refs, duration) {
  const a0 = frames(from);
  const window = words.subarray(a0, frames(to));
  const best = {};
  for (const ref of refs) {
    for (const seg of ref.segs) {
      const b0 = frames(seg.start);
      const theme = ref.words.subarray(b0, frames(seg.end));
      const minSec = Math.min(6, Math.max(3, (seg.end - seg.start) * 0.4));
      for (const run of findCommon(window, theme, { minSec })) {
        const start = (a0 + run.a - run.b) / FP_FPS;
        if (!inZone(seg.kind, start, duration)) continue;
        const score = (0.5 - run.ber) * run.len;
        if (score <= (best[seg.kind]?.score || 0)) continue;
        best[seg.kind] = {
          kind: seg.kind,
          start: round2(Math.max(0, start)),
          end: round2(Math.min(duration, start + seg.end - seg.start)),
          score
        };
      }
    }
  }
  return Object.values(best).map(({ score, ...seg }) => seg);
}

// Musique officielle : le même enregistrement, sans voix ni bruitages, donc très peu d'écart. La même musique jouée
// sous une scène en a trop. C'est l'endroit qui dit si c'est l'opening ou l'ending : un premier épisode finit
// souvent sur la musique de l'opening.
// slack : la recherche rapide regarde un calage sur deux, et une trame à côté coûte presque 0,1
const OFFICIAL = { minSec: 8, maxBer: 0.27, slack: 0.08 };
// Où une musique peut servir de générique. Une musique d'opening en fin d'épisode n'est l'ending que s'il n'y en a pas
// d'autre et tout à la fin : plus tôt, c'est une scène forte jouée dessus.
function placeOf(kind, start, duration, kinds) {
  const at = start / duration;
  if (at <= 0.5) return kind === 'op' || !kinds.has('op') ? 'op' : null;
  if (kind === 'ed') return at >= 0.6 ? 'ed' : null;
  return at >= 0.8 && !kinds.has('ed') ? 'ed' : null;
}
export function locateOfficial(words, from, to, themes, duration, search = OFFICIAL) {
  const a0 = frames(from);
  const window = words.subarray(a0, frames(to));
  const best = {};
  const kinds = new Set(themes.map((t) => t.kind));
  for (const theme of themes) {
    // Rien à chercher là où cette musique ne peut pas être un générique
    if (!placeOf(theme.kind, Math.max(0, from - theme.duration), duration, kinds) && !placeOf(theme.kind, to, duration, kinds)) continue;
    const { pad = 0 } = theme;
    for (const run of findCommon(window, theme.words, search)) {
      const start = (a0 + run.a - run.b) / FP_FPS + pad;
      const kind = placeOf(theme.kind, start, duration, kinds);
      const score = (0.5 - run.ber) * run.len;
      if (!kind || score <= (best[kind]?.score || 0)) continue;
      best[kind] = {
        kind, start: round2(Math.max(0, start)), end: round2(Math.min(duration, start + theme.duration - 2 * pad)),
        official: theme.slug || true, ber: round2(run.ber), heard: round2(run.len / FP_FPS), fast: Boolean(theme.fast), score
      };
    }
  }
  return Object.values(best).map(({ score, ...seg }) => seg);
}

// Sans aucune base de données : ce qui revient à l'identique d'un épisode à l'autre.
// Un long passage suffit (générique) ; un court doit revenir dans deux autres épisodes.
const REPEATS = [
  { kind: 'op', zone: [0, 0.5], len: [60, 130], back: 140, votes: 1 },
  { kind: 'intermission', zone: [0.25, 0.75], len: [3, 16], back: 34, votes: 2 },
  { kind: 'ed', zone: [0.7, 1], len: [60, 130], back: 140, votes: 1 }
];

export function discoverRepeated(words, to, refs, duration, known) {
  const out = [];
  for (const { kind, zone, len, back, votes } of REPEATS) {
    if (known.some((k) => k.kind === kind)) continue;
    const from = Math.max(0, to - back);
    if (to < duration * zone[0] || from > duration * zone[1]) continue;
    const window = words.subarray(frames(from), frames(to));
    const b0 = frames(duration * zone[0]);
    const seen = [];
    refs.slice(0, 3).forEach((ref, r) => {
      const zoneWords = ref.words.subarray(b0, frames(duration * zone[1]));
      for (const run of findCommon(window, zoneWords, { minSec: len[0] })) {
        const start = from + run.a / FP_FPS;
        const end = start + run.len / FP_FPS;
        if (end - start > len[1] || end > to - 1.5 || (from > 0 && start < from + 0.5)) continue;
        if (known.some((k) => overlaps(k, { start, end }))) continue;
        seen.push({ r, start, end });
      }
    });
    const hit = seen.find((s) =>
      new Set(seen.filter((x) => Math.abs(x.start - s.start) < 1 && Math.abs(x.end - s.end) < 1).map((x) => x.r)).size >= votes
    );
    if (hit) out.push({ kind, start: round2(hit.start), end: round2(hit.end) });
  }
  return out;
}

// Début d'épisode qui rejoue la fin du précédent : renvoie la fin du résumé.
export function findStartRecap(words, to, prev) {
  if (!prev) return null;
  const ed = prev.segs.find((s) => s.kind === 'ed');
  const canonEnd = ed ? ed.start : prev.duration - 95;
  const b0 = frames(canonEnd - 90);
  const tail = prev.words.subarray(b0, frames(canonEnd));
  const run = findCommon(words.subarray(0, frames(Math.min(to, 130))), tail, { minSec: 8, maxBer: 0.25 })
    .find((r) => r.a / FP_FPS <= 45);
  if (!run) return null;
  const end = (run.a + tail.length - run.b) / FP_FPS;
  return end <= 130 ? round2(end) : null;
}

// Après l'eyecatch, la scène d'avant est parfois rejouée : renvoie la fin de cette reprise.
export function findReplay(words, seg, to) {
  const pre0 = frames(seg.start - 20);
  const pre = words.subarray(pre0, frames(seg.start));
  const post = words.subarray(frames(seg.end), frames(Math.min(to, seg.end + 24)));
  const run = findCommon(post, pre, { minSec: 3.5, maxBer: 0.25 }).find((r) => r.a / FP_FPS <= 4);
  if (!run) return null;
  return round2(seg.end + (run.a + pre.length - run.b) / FP_FPS);
}

function encode(words) {
  const bytes = new Uint8Array(words.buffer, words.byteOffset, words.byteLength);
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

function decode(text) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return new Uint32Array(bytes.buffer);
}

const memory = new Map();
const keyOf = (seasonKey, episode) => `fp:${seasonKey}:e${episode}`;

async function load(key) {
  if (memory.has(key)) return memory.get(key);
  const raw = (await chrome.storage.local.get(key))[key];
  const rec = raw ? { duration: raw.duration, segs: raw.segs, words: decode(raw.data) } : null;
  if (rec) memory.set(key, rec);
  return rec;
}

async function save(key, seasonKey, rec) {
  const index = (await chrome.storage.local.get(INDEX_KEY))[INDEX_KEY] || {};
  index[key] = { season: seasonKey, at: Date.now(), kinds: rec.segs.map((s) => s.kind) };
  const all = Object.keys(index).sort((a, b) => index[b].at - index[a].at);
  const season = all.filter((k) => index[k].season === seasonKey);
  const drop = [...season.slice(KEEP_PER_SEASON), ...all.slice(MAX_EPISODES)];
  for (const k of drop) {
    delete index[k];
    memory.delete(k);
  }
  if (drop.length) await chrome.storage.local.remove(drop);
  await chrome.storage.local.set({
    [INDEX_KEY]: index,
    [key]: { duration: rec.duration, segs: rec.segs, data: encode(rec.words) }
  });
}

export async function seasonKinds(seasonKey) {
  const index = (await chrome.storage.local.get(INDEX_KEY))[INDEX_KEY] || {};
  return [...new Set(Object.values(index).filter((e) => e.season === seasonKey).flatMap((e) => e.kinds || []))];
}

export async function clearAudio() {
  const index = (await chrome.storage.local.get(INDEX_KEY))[INDEX_KEY] || {};
  memory.clear();
  await chrome.storage.local.remove([INDEX_KEY, ...Object.keys(index)]);
}

// Range un morceau d'empreinte de l'épisode et dit ce qu'on y reconnaît.
// trusted : passages sûrs venus des bases de données, qui servent de référence aux autres épisodes.
export async function noteAudio({ seasonKey, episode, startSec, words, duration, trusted = [], official = [] }) {
  const key = keyOf(seasonKey, episode);
  const size = frames(duration) + 32;
  let rec = await load(key);
  if (!rec || Math.abs(rec.duration - duration) > 2) {
    rec = { duration, segs: [], words: new Uint32Array(size) };
    memory.set(key, rec);
  }
  const at = frames(startSec);
  if (at >= rec.words.length) return { segs: [], recapEnd: null };
  const chunk = Uint32Array.from(words).subarray(0, rec.words.length - at);
  chunk.forEach((w, i) => { if (w) rec.words[at + i] = w; });

  const index = (await chrome.storage.local.get(INDEX_KEY))[INDEX_KEY] || {};
  const others = Object.keys(index)
    .filter((k) => index[k].season === seasonKey && k !== key)
    .sort((a, b) => index[b].at - index[a].at);
  const refs = (await Promise.all(others.map(load))).filter(Boolean);

  const to = (at + chunk.length) / FP_FPS;
  const from = Math.max(0, startSec - LOOKBACK_SEC);
  // Les musiques officielles arrivent parfois après les premiers morceaux : on reprend alors tout ce qui a été entendu
  // (40 s de recul : plus le morceau reconnu est long, plus on peut le croire)
  // Une vitesse reconnue vaut pour tout l'épisode, et un opening derrière nous n'est plus à chercher
  const op = rec.segs.find((s) => s.kind === 'op' && s.official);
  const useful = official.filter((t) => (rec.fast === undefined || Boolean(t.fast) === rec.fast) &&
    !(op && t.kind === 'op' && startSec > op.end && official.some((x) => x.kind === 'ed')));
  const sure = useful.length ? locateOfficial(rec.words, rec.withThemes ? Math.max(0, to - 40) : 0, rec.withThemes ? to : duration, useful, duration) : [];
  if (official.length) rec.withThemes = true;
  if (sure.length) rec.fast = sure[0].fast;
  const isSure = (kind) => sure.some((s) => s.kind === kind) || rec.segs.some((s) => s.kind === kind && s.official);
  const found = locateKnown(rec.words, from, to, refs, duration).filter((s) => !isSure(s.kind));
  const have = [...sure, ...trusted, ...found, ...rec.segs];
  found.push(...discoverRepeated(rec.words, to, refs, duration, have), ...sure);

  for (const seg of [...found, ...trusted.filter((t) => !isSure(t.kind))]) {
    const old = rec.segs.find((s) => s.kind === seg.kind);
    if (old && (old.official || !seg.official) && Math.abs(old.start - seg.start) < 0.5) continue;
    rec.segs = rec.segs.filter((s) => s !== old);
    rec.segs.push({ kind: seg.kind, start: seg.start, end: seg.end, ...(seg.official ? { official: true } : {}) });
  }

  const mid = rec.segs.find((s) => s.kind === 'intermission');
  if (mid && !mid.recapEnd && to > mid.end + 5) {
    const recapEnd = findReplay(rec.words, mid, to);
    if (recapEnd) mid.recapEnd = recapEnd;
  }
  await save(key, seasonKey, rec);

  const prev = episode > 1 ? await load(keyOf(seasonKey, episode - 1)) : null;
  return {
    segs: found,
    recapEnd: startSec < 130 ? findStartRecap(rec.words, to, prev) : null,
    replay: mid?.recapEnd ? { start: mid.start, recapEnd: mid.recapEnd } : null
  };
}
