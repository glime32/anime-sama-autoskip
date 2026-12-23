// Écoute les épisodes d'une saison à l'avance (variante 360p) et en tire une empreinte : son et images.
// Puis compare chaque épisode à ses voisins. Tourne à part, sans jamais toucher au lecteur.
import '../timestamps/fingerprint.js';
import { analyzeEpisode, findOpeningByTheme, IMG_FPS, IMG_SIZE } from '../timestamps/episode-analysis.js';
import { coversEpisode, fetchThemeList, printsOf } from '../timestamps/themes.js';
import { createDemuxer } from './demux.js';
import { openPlaylist, readBytes } from './source.js';
import { clear, get, put, savePrint } from './store.js';

const { FP_RATE, FP_SIZE, FP_HOP, FP_FPS, fingerprint } = globalThis.asFingerprint;
const MAX_BANDWIDTH = 1800000;
const PARALLEL = 3;
const AUDIO_BLOCK_SEC = 40;

const memory = new Map();
const keyOf = (season, episode) => `${season}:e${episode}`;
const report = (type, detail = {}) => postMessage({ type, ...detail });

// --- ce que seule une page sait faire : décoder et rééchantillonner du son

let asked = 0;
const answers = new Map();
function decodeAudio(bytes) {
  return new Promise((done, fail) => {
    const id = ++asked;
    answers.set(id, { done, fail });
    postMessage({ type: 'decode', id, bytes, rate: FP_RATE }, [bytes.buffer]);
  });
}

// --- pause quand le lecteur manque de réserve

let held = false;
let release = [];
function hold(on) {
  held = on;
  if (!on) release.splice(0).forEach((f) => f());
}
async function gate(signal) {
  while (held) await new Promise((r) => release.push(r));
  signal.throwIfAborted();
}

// --- images : luminance moyenne sur 16×9 cases, la dernière image de chaque demi-seconde

function pictureTaker(images, origin) {
  let last = null;
  let index = -1;
  let plane = null;
  let work = Promise.resolve();
  const take = async (frame, at) => {
    try {
      const w = frame.codedWidth;
      const vw = frame.visibleRect?.width || w;
      const vh = frame.visibleRect?.height || frame.codedHeight;
      const size = frame.allocationSize();
      if (!plane || plane.length < size) plane = new Uint8Array(size);
      const [luma] = await frame.copyTo(plane);
      const o = at * IMG_SIZE;
      for (let y = 0; y < 9; y++) {
        const y0 = Math.floor((y * vh) / 9);
        const y1 = Math.floor(((y + 1) * vh) / 9);
        for (let x = 0; x < 16; x++) {
          const x0 = Math.floor((x * vw) / 16);
          const x1 = Math.floor(((x + 1) * vw) / 16);
          let sum = 0;
          let n = 0;
          for (let r = y0; r < y1; r += 2) {
            const line = luma.offset + r * luma.stride;
            for (let c = x0; c < x1; c += 2) { sum += plane[line + c]; n++; }
          }
          images[o + y * 16 + x] = Math.round(sum / n);
        }
      }
    } finally {
      frame.close();
    }
  };
  const finish = () => {
    if (!last) return;
    const [frame, at] = [last, index];
    last = null;
    if (at >= 0 && (at + 1) * IMG_SIZE <= images.length) work = work.then(() => take(frame, at)).catch(() => {});
    else frame.close();
  };
  return {
    push(frame) {
      const at = Math.round((frame.timestamp / 1e6 - origin.value) * IMG_FPS);
      if (at !== index) finish();
      else last?.close();
      last = frame;
      index = at;
    },
    async end() { finish(); await work; }
  };
}

function videoReader(images, origin) {
  const taker = pictureTaker(images, origin);
  let decoder = null;
  let broken = false;
  let waitingKey = true;
  const start = (codec) => {
    decoder = new VideoDecoder({
      output: (f) => taker.push(f),
      error: (e) => {
        broken = true;
        report('blind', { codec, error: String(e?.message || e) });
      }
    });
    decoder.configure({ codec, optimizeForLatency: false });
    waitingKey = true;
  };
  return {
    async feed(units) {
      for (const u of units) {
        if (broken || decoder?.state === 'closed') return;
        if (!decoder) {
          if (!u.codec) continue;
          start(u.codec);
        }
        if (waitingKey && !u.key) continue;
        waitingKey = false;
        // Les images dont aucune autre ne dépend sont passées : il en faut deux par seconde, pas vingt-quatre
        if (!u.reference && !u.key) continue;
        while (decoder.decodeQueueSize > 40 && !broken) await new Promise((r) => setTimeout(r, 4));
        if (broken || decoder.state === 'closed') return;
        decoder.decode(new EncodedVideoChunk({ type: u.key ? 'key' : 'delta', timestamp: Math.round(u.pts * 1e6), data: u.data }));
      }
    },
    async end() {
      if (decoder && !broken) await decoder.flush().catch(() => {});
      await taker.end();
      if (decoder && decoder.state !== 'closed') decoder.close();
      return !broken && decoder !== null;
    }
  };
}

function soundReader(words, origin) {
  let parts = [];
  let from = null;
  let held2 = new Float32Array(0);
  let next = 0;
  const flush = async () => {
    if (!parts.length) return;
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { bytes.set(p, at); at += p.length; }
    const begin = from - origin.value;
    parts = [];
    const pcm = await decodeAudio(bytes);
    // Fin du bloc précédent, pour ne pas laisser de trou à la jointure
    const joined = near(begin, next, 0.25) ? held2 : new Float32Array(0);
    const all = new Float32Array(joined.length + pcm.length);
    all.set(joined);
    all.set(pcm, joined.length);
    const first = Math.round((begin - joined.length / FP_RATE) * FP_FPS);
    fingerprint(all).forEach((w, i) => { if (w && first + i >= 0 && first + i < words.length) words[first + i] = w; });
    held2 = all.slice(-(FP_SIZE + FP_HOP));
    next = begin + pcm.length / FP_RATE;
  };
  return {
    async feed(audio, pts) {
      if (!audio.length || pts === null) return;
      if (!parts.length) from = pts;
      parts.push(audio);
      if (pts - from > AUDIO_BLOCK_SEC) await flush();
    },
    end: flush
  };
}

const near = (a, b, tol) => Math.abs(a - b) <= tol;

// --- un épisode

async function printOf(season, episode) {
  const key = keyOf(season, episode);
  if (!memory.has(key)) {
    const p = await get('prints', key);
    if (p) memory.set(key, p);
  }
  return memory.get(key) || null;
}

async function listen({ season, episode, sources, early }, signal) {
  const ready = await printOf(season, episode);
  if (ready) return ready;
  for (const source of sources) {
    const playlist = await openPlaylist(source.url, { signal }).catch(() => null);
    if (!playlist || playlist.bandwidth > MAX_BANDWIDTH) continue;
    const words = new Uint32Array(Math.ceil((playlist.duration + 5) * FP_FPS));
    const images = new Uint8Array(Math.ceil((playlist.duration + 5) * IMG_FPS) * IMG_SIZE);
    const origin = { value: null };
    const sound = soundReader(words, origin);
    const video = videoReader(images, origin);
    const demuxer = createDemuxer();
    const waiting = [];
    const queue = playlist.segments.slice();
    let end = 0;
    let told = false;
    let bytes = 0;
    const started = performance.now();
    while (queue.length || waiting.length) {
      await gate(signal);
      while (waiting.length < PARALLEL && queue.length) {
        const s = queue.shift();
        const p = readBytes(s.url, { signal }).then((data) => ({ s, data }));
        p.catch(() => {});
        waiting.push(p);
      }
      const { s, data } = await waiting.shift();
      bytes += data.byteLength;
      const d = demuxer.push(data);
      if (origin.value === null) origin.value = Math.min(d.audioPts ?? Infinity, d.videoPts ?? Infinity);
      await sound.feed(d.audio, d.audioPts);
      await video.feed(d.video);
      end = s.start + s.duration;
      if (early && !told && end > 200) {
        told = true;
        await sound.end();
        await early({ episode, duration: playlist.duration, words: words.slice(0, Math.floor(end * FP_FPS)), images: null });
      }
    }
    await sound.end();
    await video.feed(demuxer.flush());
    const seen = await video.end();
    const print = {
      key: keyOf(season, episode), season, episode, words,
      images: seen ? images : null, duration: playlist.duration, source: source.name
    };
    await savePrint(print);
    memory.set(print.key, print);
    report('heard', { season, episode, seconds: Math.round((performance.now() - started) / 1000), megabytes: Math.round(bytes / 1e6), source: source.name, images: seen });
    return print;
  }
  report('deaf', { season, episode });
  return null;
}

// --- génériques officiels

async function themesFor(malId, episode) {
  if (!malId) return [];
  const listKey = `mal:${malId}`;
  let saved = await get('themes', listKey);
  if (!saved || Date.now() - saved.at > 14 * 86400000) {
    const list = await fetchThemeList(malId);
    if (list) await put('themes', (saved = { url: listKey, list, at: Date.now() }));
  }
  const out = [];
  for (const t of (saved?.list || []).filter((x) => coversEpisode(x.episodes, episode))) {
    if (out.some((x) => x.url === t.url)) continue;
    let theme = await get('themes', t.url);
    if (!theme?.prints) {
      const bytes = await readBytes(t.url).catch(() => null);
      const pcm = bytes && (await decodeAudio(new Uint8Array(bytes)).catch(() => null));
      if (!pcm) continue;
      theme = { url: t.url, prints: printsOf(pcm, globalThis.asFingerprint) };
      await put('themes', theme);
    }
    for (const p of theme.prints) out.push({ kind: t.kind, slug: p.fast ? `${t.slug} ×1,04` : t.slug, url: t.url, ...p });
  }
  return out;
}

// Pour l'écoute en direct : seulement les musiques, aucun épisode
async function prepareThemes({ type, ...request }) {
  const slugs = [];
  let error = null;
  for (const e of request.episodes) {
    try { slugs.push(...(await themesFor(request.malId, e)).map((t) => t.slug)); } catch (x) { error = String(x?.message || x); }
  }
  report('themes', { ...request, slugs: [...new Set(slugs)], error });
}

// --- analyse

async function analyse(season, episode, malId) {
  const ep = await printOf(season, episode);
  if (!ep) return null;
  const neighbours = [];
  const known = {};
  for (const d of [-1, 1, -2, 2]) {
    const p = await printOf(season, episode + d);
    if (p) neighbours.push(p);
    const f = await get('found', keyOf(season, episode + d));
    if (f) known[episode + d] = f.found;
  }
  const themes = await themesFor(malId, episode);
  const { op, ed, eyecatch, replay, recaps, preview } = analyzeEpisode(ep, neighbours, { themes, known });
  const found = { op, ed, eyecatch, replay, recaps, preview };
  await put('found', { key: keyOf(season, episode), found });
  return { found, duration: ep.duration, neighbours: neighbours.map((n) => n.episode), themes: themes.map((t) => t.slug) };
}

// --- plan : l'épisode en cours d'abord, puis le suivant, le précédent, et encore un

let current = null;

async function follow(plan) {
  if (current && current.season === plan.season && current.episode === plan.episode) {
    current.sources = { ...current.sources, ...plan.sources };
    return;
  }
  current?.stop.abort();
  const me = { ...plan, stop: new AbortController() };
  current = me;
  const { season, episode, malId } = me;
  const { signal } = me.stop;
  const tell = async (n) => {
    const r = await analyse(season, n, malId);
    signal.throwIfAborted();
    if (r && n >= episode) report('found', { season, episode: n, ...r });
  };
  const hear = (n, early) => (me.sources[n]?.length ? listen({ season, episode: n, sources: me.sources[n], early }, signal) : null);
  try {
    await hear(episode, async (start) => {
      const themes = await themesFor(malId, episode);
      const op = findOpeningByTheme(start, themes);
      if (op) report('found', { season, episode, found: { op }, duration: start.duration, neighbours: [], themes: themes.map((t) => t.slug), early: true });
    });
    await tell(episode);
    if (await hear(episode + 1)) {
      await tell(episode + 1);
      await tell(episode);
    }
    if (await hear(episode - 1)) {
      await analyse(season, episode - 1, malId);
      await tell(episode);
    }
    if (await hear(episode + 2)) {
      await analyse(season, episode + 2, malId);
      await tell(episode + 1);
      await tell(episode);
    }
    for (const k of memory.keys()) if (![-2, -1, 0, 1, 2].some((d) => k === keyOf(season, episode + d))) memory.delete(k);
    report('idle', { season, episode });
  } catch (e) {
    if (!signal.aborted) report('idle', { season, episode, error: String(e?.message || e) });
  } finally {
    if (current === me) current = null;
  }
}

onmessage = ({ data }) => {
  if (data.type === 'decoded') {
    const a = answers.get(data.id);
    answers.delete(data.id);
    data.pcm ? a?.done(data.pcm) : a?.fail(new Error('son illisible'));
  } else if (data.type === 'plan') follow(data.plan);
  else if (data.type === 'themes') prepareThemes(data);
  else if (data.type === 'hold') hold(data.on);
  else if (data.type === 'clear') {
    current?.stop.abort();
    memory.clear();
    clear().then(() => report('cleared'));
  }
};
