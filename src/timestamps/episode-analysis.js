// Analyse d'un épisode entier à partir de son empreinte (son + images), comparée à celles des épisodes voisins.
// Un épisode : { episode, duration, words: Uint32Array, images: Uint8Array (16×9 gris, 2 par seconde) | null }.
import './fingerprint.js';

const { FP_FPS, findCommon } = globalThis.asFingerprint;

export const IMG_FPS = 2;
export const IMG_SIZE = 16 * 9;
const SAME_IMAGE = 0.975;
// Trames de son centrées 0,19 s après leur début
const CENTER = 0.19;

const frames = (sec) => Math.max(0, Math.round((sec - CENTER) * FP_FPS));
const seconds = (frame) => frame / FP_FPS + CENTER;
const round2 = (n) => Math.round(n * 100) / 100;
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const THEME = { min: 45, max: 200, ber: 0.27 };
// Recherche rapide des longs passages : un décalage d'une trame monte l'erreur, d'où la marge de la première passe
const LONG = { minSec: 20, windowSec: 10, stride: 8, maxBer: THEME.ber, slack: 0.07 };
const EYECATCH = { min: 2.5, max: 21, zone: [0.2, 0.85] };

// --- images

const normalized = new WeakMap();

// Images centrées et réduites ; une image presque unie (noir, blanc) ne prouve rien et reste nulle.
function pictures(ep) {
  if (!ep.images) return null;
  let p = normalized.get(ep.images);
  if (!p) {
    const n = Math.floor(ep.images.length / IMG_SIZE);
    p = { n, flat: new Uint8Array(n), data: new Float32Array(n * IMG_SIZE) };
    for (let i = 0; i < n; i++) {
      const o = i * IMG_SIZE;
      let mean = 0;
      for (let k = 0; k < IMG_SIZE; k++) mean += ep.images[o + k];
      mean /= IMG_SIZE;
      let norm = 0;
      for (let k = 0; k < IMG_SIZE; k++) {
        const v = ep.images[o + k] - mean;
        p.data[o + k] = v;
        norm += v * v;
      }
      norm = Math.sqrt(norm);
      if (norm < 6 * 12) p.flat[i] = 1;
      else for (let k = 0; k < IMG_SIZE; k++) p.data[o + k] /= norm;
    }
    normalized.set(ep.images, p);
  }
  return p;
}

function likeness(p, i, q, j) {
  const a = p.data;
  const b = q.data;
  const oa = i * IMG_SIZE;
  const ob = j * IMG_SIZE;
  let s = 0;
  for (let k = 0; k < IMG_SIZE; k++) s += a[oa + k] * b[ob + k];
  return s;
}

function imageAt(ep, sec) {
  const p = pictures(ep);
  const i = Math.round(sec * IMG_FPS);
  return p && i >= 0 && i < p.n ? i : -1;
}

// Même image au même moment dans les deux épisodes ? null si on ne peut pas dire : image unie des deux
// côtés, ou mouvement rapide (les deux copies ne sont pas prises au même dixième de seconde).
function sameImage(a, ta, b, tb) {
  const i = imageAt(a, ta);
  const j = imageAt(b, tb);
  if (i < 0 || j < 0) return null;
  const p = pictures(a);
  const q = pictures(b);
  if (p.flat[i] || q.flat[j]) return p.flat[i] && q.flat[j] ? null : false;
  let best = 0;
  for (const d of [0, -1, 1]) if (j + d >= 0 && j + d < q.n && !q.flat[j + d]) best = Math.max(best, likeness(p, i, q, j + d));
  return best >= SAME_IMAGE ? true : best >= 0.72 ? null : false;
}

// Prolonge les bords d'un passage tant que les images restent communes (cartons muets, fondus).
function widen(ep, seg, other, shift, reach = 4) {
  if (!ep.images || !other.images) return seg;
  let { start, end } = seg;
  for (let t = start - 0.5, blank = 0; t >= Math.max(0, seg.start - reach); t -= 0.5) {
    const same = sameImage(ep, t, other, t - shift);
    if (same === false) break;
    blank = same === null ? blank + 1 : 0;
    if (blank > 6) break;
    start = t;
  }
  for (let t = end, blank = 0; t <= Math.min(ep.duration, seg.end + reach); t += 0.5) {
    const same = sameImage(ep, t, other, t - shift);
    if (same === false) break;
    blank = same === null ? blank + 1 : 0;
    if (blank > 6) break;
    end = t + 0.5;
  }
  return { ...seg, start, end };
}

// --- son

const compared = new WeakMap();

// Les longs passages communs partout, les courts seulement au milieu. Chaque paire n'est comparée qu'une fois.
export function commonRuns(ep, other) {
  const back = compared.get(other)?.get(ep);
  if (back) return back.map((r) => ({ start: r.start - r.shift, end: r.end - r.shift, shift: -r.shift, ber: r.ber }));
  if (!compared.has(ep)) compared.set(ep, new WeakMap());
  const done = compared.get(ep);
  if (!done.has(other)) done.set(other, compare(ep, other));
  return done.get(other);
}

function compare(ep, other) {
  const [lo, hi] = EYECATCH.zone;
  const long = findCommon(ep.words, other.words, LONG);
  const short = findCommon(ep.words, other.words, {
    minSec: 2.5, maxBer: 0.33,
    aFrom: frames(ep.duration * lo), aTo: frames(ep.duration * hi),
    bFrom: frames(other.duration * lo), bTo: frames(other.duration * hi)
  });
  return [...long, ...short.filter((r) => r.len < 21 * FP_FPS)].map((run) => ({
    start: seconds(run.a), end: seconds(run.a + run.len), shift: (run.a - run.b) / FP_FPS, ber: run.ber
  }));
}

function clusters(votes, tol) {
  const groups = [];
  for (const v of votes) {
    const g = groups.find((x) => near(median(x.map((y) => y.key)), v.key, tol));
    if (g) g.push(v);
    else groups.push([v]);
  }
  return groups.sort((x, y) => y.length - x.length);
}

// Opening et ending : la musique officielle d'abord, sinon ce qui revient chez les voisins.
function findTheme(kind, ep, neighbours, runs, themes) {
  const [lo, hi] = kind === 'op' ? [0, 0.6] : [0.55, 1];
  const inZone = (s) => s.start >= ep.duration * lo - 1 && s.start <= ep.duration * hi;
  const votes = [];

  for (const theme of themes.filter((t) => t.kind === kind)) {
    const run = findCommon(ep.words, theme.words, { ...LONG, aFrom: frames(ep.duration * lo), aTo: frames(ep.duration * hi + 100) })
      .map((r) => ({ start: seconds(r.a), end: seconds(r.a + r.len), ber: r.ber }))
      .sort((x, y) => (y.end - y.start) - (x.end - x.start))[0];
    if (!run || run.ber > THEME.ber || !inZone(run) || run.end - run.start < Math.min(45, theme.duration * 0.5)) continue;
    votes.push({ ...run, by: 'theme' });
  }
  runs.forEach(({ episode, list }, i) => {
    for (const r of list) {
      const len = r.end - r.start;
      if (len >= THEME.min && len <= THEME.max && r.ber <= THEME.ber && inZone(r)) votes.push({ ...widen(ep, r, neighbours[i], r.shift, 40), by: `e${episode}` });
    }
  });
  if (votes.length === 0) return null;

  // Un voisin peut partager plus que le générique (une narration fixe avant lui) : parmi les avis qui
  // finissent ensemble, le début le plus tardif qui laisse une durée de générique est le bon.
  const core = clusters(votes.map((v) => ({ ...v, key: v.end })), 4)[0];
  const whole = core.filter((v) => v.end - v.start >= 75);
  const latest = Math.max(...(whole.length ? whole : core).map((v) => v.start));
  const starts = core.map((v) => v.start).filter((s) => near(s, latest, 8)).sort((x, y) => x - y);
  return {
    start: round2(starts[(starts.length - 1) >> 1]),
    end: round2(median(core.map((v) => v.end))),
    votes: new Set(core.map((v) => v.by)).size,
    ber: median(core.map((v) => v.ber)),
    theme: core.some((v) => v.by === 'theme')
  };
}

// Dès les premières minutes, sans attendre les voisins
export function findOpeningByTheme(ep, themes) {
  return findTheme('op', ep, [], [], themes);
}

// Eyecatch : passage court, au milieu, aux mêmes bords chez plusieurs voisins, son ET images.
// Une musique de fond réutilisée ne revient ni partout, ni avec les mêmes images.
function findEyecatch(ep, neighbours, runs, taken) {
  const votes = [];
  runs.forEach(({ episode, list }, i) => {
    for (const r of list) {
      if (r.end - r.start < EYECATCH.min || r.end - r.start > EYECATCH.max) continue;
      if (r.start < ep.duration * EYECATCH.zone[0] || r.end > ep.duration * EYECATCH.zone[1]) continue;
      if (taken.some((t) => r.start < t.end + 2 && t.start - 2 < r.end)) continue;
      if (ep.images && neighbours[i].images) {
        let same = 0;
        let seen = 0;
        for (let t = r.start; t < r.end; t += 0.5) {
          const s = sameImage(ep, t, neighbours[i], t - r.shift);
          if (s !== null) { seen++; same += s ? 1 : 0; }
        }
        if (seen && same / seen < 0.7) continue;
      }
      votes.push({ ...widen(ep, r, neighbours[i], r.shift, 9), by: `e${episode}` });
    }
  });
  const groups = [];
  for (const v of votes.sort((x, y) => (y.end - y.start) - (x.end - x.start))) {
    const g = groups.find((x) => v.start >= x.start - 0.9 && v.end <= x.end + 0.9);
    if (g) g.votes.push(v);
    else groups.push({ start: v.start, end: v.end, votes: [v] });
  }
  return groups
    .filter((g) => g.end - g.start <= EYECATCH.max)
    .map((g) => {
      const full = g.votes.filter((v) => v.end - v.start >= (g.end - g.start) * 0.8);
      return {
        start: round2(median(full.map((v) => v.start))),
        end: round2(median(full.map((v) => v.end))),
        votes: new Set(g.votes.map((v) => v.by)).size,
        ber: median(g.votes.map((v) => v.ber))
      };
    })
    .sort((x, y) => y.votes - x.votes || x.ber - y.ber)[0] || null;
}

// --- déjà vu

// Passage fait d'images déjà montrées dans les épisodes de référence, entre « from » et « limit » : un résumé.
// Chaque image reconnue compte, chaque image neuve décompte ; on garde le meilleur intervalle.
// anchored : l'intervalle doit commencer près de « from » (après l'opening ou l'eyecatch).
export function seenSpan(ep, refs, from, limit, { anchored = false, minSeen = 8 } = {}) {
  const p = pictures(ep);
  if (!p) return null;
  const others = refs.map((r) => ({ q: pictures(r.ep), skip: r.skip || [], from: r.from || 0, to: r.to || r.ep.duration })).filter((o) => o.q);
  const isKnown = (i) => others.some(({ q, skip, from: a, to }) => {
    for (let j = Math.floor(a * IMG_FPS); j < Math.min(q.n, to * IMG_FPS); j++) {
      if (!q.flat[j] && likeness(p, i, q, j) >= SAME_IMAGE && !skip.some((s) => j / IMG_FPS >= s.start - 0.5 && j / IMG_FPS <= s.end + 0.5)) return true;
    }
    return false;
  });
  let best = null;
  let run = null;
  for (let i = Math.round(from * IMG_FPS); i < Math.min(p.n, limit * IMG_FPS); i++) {
    if (p.flat[i]) continue;
    if (isKnown(i)) {
      if (!run) run = { start: i / IMG_FPS, score: 0, seen: 0 };
      run.score++;
      run.seen++;
      if (!best || run.score > best.score) best = { start: run.start, end: (i + 1) / IMG_FPS, score: run.score, seen: run.seen / IMG_FPS };
    } else if (run) {
      run.score -= 0.6;
      if (run.score < 0) run = null;
    }
    if (anchored && !run && i / IMG_FPS - from > 12) break;
    if (best && run && best.score - run.score > 12) {
      if (anchored) break;
      run = null;
    }
  }
  if (!best || best.seen < minSeen || best.seen < (best.end - best.start) * 0.4) return null;
  if (anchored && best.start - from > 12) return null;
  return { start: round2(best.start - from < 3.5 ? from : best.start), end: round2(best.end), seen: best.seen };
}

// --- épisode entier

export function analyzeEpisode(ep, neighbours, { themes = [], known = {} } = {}) {
  const runs = neighbours.map((n) => ({ episode: n.episode, list: commonRuns(ep, n) }));
  const op = findTheme('op', ep, neighbours, runs, themes);
  const ed = findTheme('ed', ep, neighbours, runs, themes);
  const eyecatch = findEyecatch(ep, neighbours, runs, [op, ed].filter(Boolean));

  const previous = neighbours.find((n) => n.episode === ep.episode - 1);
  const next = neighbours.find((n) => n.episode === ep.episode + 1);
  const recaps = {};
  if (previous) {
    const k = known[previous.episode] || {};
    const themesThere = [k.op, k.ed, k.eyecatch].filter(Boolean);
    const story = { ep: previous, skip: themesThere, to: k.ed ? k.ed.end - 0.5 : previous.duration - 35 };
    const extra = k.preview && k.ed && k.preview.start > k.ed.end + 5 ? [{ ep: previous, from: k.ed.end, to: k.preview.start }] : [];
    const refs = [story, ...extra];
    recaps.start = seenSpan(ep, refs, 0, op ? op.start : 240);
    if (op) recaps.afterOp = seenSpan(ep, refs, op.end, op.end + 240, { anchored: true });
  }
  // Après l'eyecatch, la scène d'avant est parfois rejouée
  const replay = eyecatch
    ? seenSpan(ep, [{ ep, from: Math.max(0, eyecatch.start - 60), to: eyecatch.start - 0.5 }], eyecatch.end, eyecatch.end + 60, { anchored: true, minSeen: 3 })
    : null;
  return { op, ed, eyecatch, replay, recaps, preview: findPreview(ep, neighbours, next, ed, known) };
}

// Fin d'épisode. L'aperçu montre des images que l'épisode suivant contient, ou commence par un carton commun
// aux voisins. Sans l'une de ces preuves, ce qui suit l'ending est peut-être une scène : on n'y touche pas.
function findPreview(ep, neighbours, next, ed, known) {
  const p = pictures(ep);
  const from = ed ? ed.end : ep.duration - 45;
  if (!p || ep.duration - from < 3) return null;
  const first = Math.round(from * IMG_FPS);

  const cards = [];
  for (const n of neighbours) {
    const q = pictures(n);
    if (!q) continue;
    const k = known[n.episode] || {};
    const tail = Math.round((k.ed ? k.ed.end : n.duration - 45) * IMG_FPS);
    let hit = -1;
    for (let i = first; i < p.n - 4 && hit < 0; i++) {
      for (let j = tail; j < q.n - 4 && hit < 0; j++) {
        let run = 0;
        while (run < 4 && !p.flat[i + run] && !q.flat[j + run] && likeness(p, i + run, q, j + run) >= SAME_IMAGE) run++;
        if (run === 4) hit = i;
      }
    }
    if (hit >= 0) cards.push({ key: hit / IMG_FPS });
  }
  const card = clusters(cards, 1.5)[0];
  const cardAt = card?.length >= Math.min(2, neighbours.length) ? median(card.map((v) => v.key)) : null;

  const q = next && pictures(next);
  if (q) {
    // Le début de l'épisode suivant rejoue souvent la scène d'après-générique : il ne prouve pas un aperçu
    const k = known[next.episode] || {};
    const story = Math.round(((k.op && k.op.end < 360 ? k.op.end : 180) + 30) * IMG_FPS);
    const seen = [];
    let total = 0;
    for (let i = first; i < p.n; i++) {
      if (p.flat[i]) continue;
      total++;
      for (let j = story; j < q.n; j++) {
        if (!q.flat[j] && likeness(p, i, q, j) >= SAME_IMAGE) { seen.push(i / IMG_FPS); break; }
      }
    }
    if (seen.length >= 6) {
      const at = seen.find((t) => seen.filter((x) => x >= t && x < t + 12).length >= 4);
      if (at !== undefined && seen.filter((t) => t >= at).length >= (ep.duration - at) * IMG_FPS * 0.2) {
        const start = at - from < 8 ? from : cardAt !== null && cardAt <= at ? cardAt : at;
        return { start: round2(start), end: round2(ep.duration), votes: 2, by: 'suivant' };
      }
    }
  }
  if (cardAt !== null) return { start: round2(cardAt), end: round2(ep.duration), votes: card.length, by: 'carton' };
  return null;
}
