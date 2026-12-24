// Analyse d'un épisode entier à partir de son empreinte (son + images), comparée à celles des épisodes voisins.
// Un épisode : { episode, duration, words: Uint32Array, images: Uint8Array (16×9 gris, 2 par seconde) | null }.
import './fingerprint.js';
import { locateOfficial } from './audio-segments.js';

const { FP_FPS, findCommon, popcount } = globalThis.asFingerprint;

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
export const EYECATCH = { min: 3, max: 21, zone: [0.28, 0.75] };
// Un carton copié d'un épisode à l'autre donne 0,99 et plus ; deux plans du même décor, rarement
const SAME_CARD = 0.985;
// Écart du son sur la meilleure seconde et demie : 0,07 à 0,24 sur 60 vrais cartons, 0,34 et plus sur les scènes réutilisées
const SAME_JINGLE = 0.29;

// --- images

const normalized = new WeakMap();

// Images centrées et réduites ; une image presque unie (noir, blanc) ne prouve rien et reste nulle.
function pictures(ep) {
  if (!ep.images) return null;
  let p = normalized.get(ep.images);
  if (!p) {
    const n = Math.floor(ep.images.length / IMG_SIZE);
    p = { n, flat: new Uint8Array(n), data: new Float32Array(n * IMG_SIZE), mean: new Float32Array(n), norm: new Float32Array(n) };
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
      p.mean[i] = mean;
      p.norm[i] = norm;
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

// Chaque paire d'épisodes n'est comparée qu'une fois
function once(cache, compare) {
  return (ep, other) => {
    const back = cache.get(other)?.get(ep);
    if (back) return back.map((r) => ({ ...r, start: r.start - r.shift, end: r.end - r.shift, shift: -r.shift }));
    if (!cache.has(ep)) cache.set(ep, new WeakMap());
    const done = cache.get(ep);
    if (!done.has(other)) done.set(other, compare(ep, other));
    return done.get(other);
  };
}

export const commonRuns = once(new WeakMap(), (ep, other) => findCommon(ep.words, other.words, LONG).map((run) => ({
  start: seconds(run.a), end: seconds(run.a + run.len), shift: (run.a - run.b) / FP_FPS, ber: run.ber
})));

// Suites d'images copiées, au milieu des deux épisodes : le même carton, au même rythme. Les deux fichiers ne sont pas
// toujours pris au même dixième de seconde, d'où un demi-battement de tolérance et des trous pendant les animations.
export const sharedCards = once(new WeakMap(), (ep, other) => {
  const p = pictures(ep);
  const q = pictures(other);
  if (!p || !q) return [];
  const zone = (e, n) => EYECATCH.zone.map((z) => Math.min(n, Math.round(e.duration * z * IMG_FPS)));
  const [a0, a1] = zone(ep, p.n);
  const [b0, b1] = zone(other, q.n);
  const byShift = new Map();
  for (let i = a0; i < a1; i++) {
    if (p.flat[i]) continue;
    for (let j = b0; j < b1; j++) {
      if (q.flat[j] || Math.abs(p.mean[i] - q.mean[j]) > 8 || Math.abs(p.norm[i] - q.norm[j]) > 0.12 * p.norm[i]) continue;
      if (likeness(p, i, q, j) < SAME_CARD) continue;
      if (!byShift.has(i - j)) byShift.set(i - j, new Set());
      byShift.get(i - j).add(i);
    }
  }
  const runs = [];
  for (const [d, own] of byShift) {
    const hits = [...new Set([...own, ...(byShift.get(d + 1) || [])])].sort((x, y) => x - y);
    let from = 0;
    for (let k = 1; k <= hits.length; k++) {
      if (k < hits.length && hits[k] - hits[k - 1] <= 4 * IMG_FPS) continue;
      const seen = k - from;
      if (seen >= 4) runs.push({ start: hits[from] / IMG_FPS, end: (hits[k - 1] + 1) / IMG_FPS, shift: d / IMG_FPS, seen, exact: hits.slice(from, k).filter((i) => own.has(i)).length });
      from = k;
    }
  }
  const kept = [];
  for (const r of runs.sort((x, y) => y.seen - x.seen || y.exact - x.exact)) if (!kept.some((k) => r.start < k.end && k.start < r.end)) kept.push(r);
  return kept;
});

function clusters(votes, tol) {
  const groups = [];
  for (const v of votes) {
    const g = groups.find((x) => near(median(x.map((y) => y.key)), v.key, tol));
    if (g) g.push(v);
    else groups.push([v]);
  }
  return groups.sort((x, y) => y.length - x.length);
}

// Cet instant montre-t-il la même image que chez les voisins, au même moment de la musique ? null : on ne sait pas
const verdictOf = (ep, same) => (t) => {
  const votes = same.map((r) => sameImage(ep, t, r.other, t - r.shift));
  const yes = votes.filter((v) => v === true).length;
  const no = votes.filter((v) => v === false).length;
  return yes > no ? true : no > yes ? false : null;
};
// La musique de l'ending jouée par-dessus une scène (6x25 : l'épilogue, puis un autre générique) : rien à sauter d'office
function onStory(ep, start, end, same) {
  const verdict = verdictOf(ep, same);
  let [yes, no] = [0, 0];
  for (let t = start + 3; t < end - 3; t += 2) {
    const v = verdict(t);
    if (v === true) yes++;
    else if (v === false) no++;
  }
  return no >= 10 && yes < no * 0.25;
}

// Les images disent les vrais bords de l'ending. Il commence parfois sous la dernière scène : on attend la première image
// que les voisins montrent au même moment. Et la sienne reste parfois 2 s de plus que la musique (Dandadan).
function byPicture(ep, start, end, same) {
  if (same.length < 2) return { start, end };
  const verdict = verdictOf(ep, same);
  let last = end;
  while (last < end + 5 && verdict(last)) last = Math.round(last * IMG_FPS + 1) / IMG_FPS;
  let first = start;
  if (verdict(start + 0.5) === false) {
    for (let t = start + 1; t <= start + 20 && first === start; t += 0.5) if (verdict(t) && verdict(t + 0.5) && verdict(t + 1)) first = round2(t);
  }
  return { start: first, end: last };
}

// Part des images communes avec les voisins, au même moment de la musique. null : pas assez d'images pour le dire
function sharedPictures(ep, { start, end }, same) {
  const verdict = verdictOf(ep, same);
  let [yes, no] = [0, 0];
  for (let t = start + 2; t < end - 2; t++) {
    const v = verdict(t);
    if (v === true) yes++;
    else if (v === false) no++;
  }
  return yes + no >= 15 ? round2(yes / (yes + no)) : null;
}

// Sans musique officielle : ce qui revient chez les voisins.
function findTheme(kind, ep, neighbours, runs, official) {
  const sure = official.find((s) => s.kind === kind);
  if (sure) {
    const same = runs.flatMap(({ list }, i) => list.filter((r) => r.start < sure.end - 20 && r.end > sure.start + 20).map((r) => ({ ...r, other: neighbours[i] })));
    // Le disque est parfois 2 ou 3 s plus court que le générique, ou précédé d'un silence : deux voisins le disent
    const closer = (edge, far) => {
      const said = same.map((r) => r[edge]).filter((t) => t - sure[edge] > 1.5 && t - sure[edge] <= far);
      return said.length > 1 && Math.max(...said) - Math.min(...said) <= 1 ? round2(median(said)) : sure[edge];
    };
    const [start, end] = [closer('start', 6), closer('end', 5)];
    return { ...(kind === 'ed' ? byPicture(ep, start, end, same) : { start, end }), votes: 1, ber: sure.ber, theme: true, ...(kind === 'ed' && onStory(ep, start, end, same) ? { overStory: true } : {}) };
  }
  const [lo, hi] = kind === 'op' ? [0, 0.6] : [0.55, 1];
  const inZone = (s) => s.start >= ep.duration * lo - 1 && s.start <= ep.duration * hi;
  const votes = [];
  runs.forEach(({ episode, list }, i) => {
    for (const r of list) {
      const len = r.end - r.start;
      if (len >= THEME.min && len <= THEME.max && r.ber <= THEME.ber && inZone(r)) votes.push({ ...widen(ep, r, neighbours[i], r.shift, 40), by: `e${episode}`, other: neighbours[i] });
    }
  });
  if (votes.length === 0) return null;

  // Un voisin peut partager plus que le générique (une narration fixe avant lui) : parmi les avis qui
  // finissent ensemble, le début le plus tardif qui laisse une durée de générique est le bon.
  const core = clusters(votes.map((v) => ({ ...v, key: v.end })), 4)[0];
  const whole = core.filter((v) => v.end - v.start >= 75);
  const latest = Math.max(...(whole.length ? whole : core).map((v) => v.start));
  const starts = core.map((v) => v.start).filter((s) => near(s, latest, 8)).sort((x, y) => x - y);
  const [start, end] = [round2(starts[(starts.length - 1) >> 1]), round2(median(core.map((v) => v.end)))];
  const pictured = sharedPictures(ep, { start, end }, core);
  return {
    start,
    end,
    ...(pictured === null ? {} : { pictured }),
    votes: new Set(core.map((v) => v.by)).size,
    ber: median(core.map((v) => v.ber)),
    theme: false
  };
}

// Changement de plan franc entre cette demi-seconde et celle d'avant
function cutAt(ep, i) {
  const p = pictures(ep);
  if (!p || i <= 0 || i >= p.n) return false;
  if (p.flat[i] || p.flat[i - 1]) return p.flat[i] !== p.flat[i - 1] || Math.abs(p.mean[i] - p.mean[i - 1]) > 40;
  return likeness(p, i, p, i - 1) < 0.6;
}
// Le changement de plan le plus proche, à une demi-seconde près
const cutNear = (ep, sec, reach = 1) => {
  const at = Math.round(sec * IMG_FPS);
  for (let d = 0; d <= reach; d++) for (const i of [at - d, at + d]) if (cutAt(ep, i)) return i / IMG_FPS;
  return null;
};

// Une image qui ne bouge pas du tout, d'une coupe à l'autre
function still(ep, start, end) {
  const p = pictures(ep);
  const [a, b] = [start * IMG_FPS, end * IMG_FPS];
  if (!cutAt(ep, a) || !cutAt(ep, b)) return false;
  for (let i = a + 1; i < b; i++) if (p.flat[i] || likeness(p, i, p, i - 1) < 0.995) return false;
  return true;
}

// Le même petit air au même endroit ? Les images calent à une demi-seconde près, le son finit le calage.
// Renvoie jusqu'où l'air est commun, de chaque côté.
function sameJingle(ep, other, { start, end, shift }) {
  const width = Math.round(1.5 * FP_FPS);
  const from = Math.max(0, frames(start - 1));
  const to = Math.min(ep.words.length, frames(end + 1));
  const bits = (i, d) => (ep.words[i] && other.words[i - d] ? popcount(ep.words[i] ^ other.words[i - d]) : 16);
  let best = null;
  for (let d = Math.round((shift - 0.6) * FP_FPS); d <= Math.round((shift + 0.6) * FP_FPS); d++) {
    let sum = 0;
    for (let i = from; i < to; i++) {
      sum += bits(i, d) - (i - from >= width ? bits(i - width, d) : 0);
      if (i - from >= width - 1 && sum <= SAME_JINGLE * 32 * width && (!best || sum < best.sum)) best = { sum, d, at: i - width + 1 };
    }
  }
  if (!best) return null;
  // Au-delà, demi-seconde par demi-seconde : l'air a parfois deux moitiés, séparées par une seconde de silence
  const half = Math.round(FP_FPS / 2);
  const reach = (step) => {
    let at = step < 0 ? best.at : best.at + width;
    let edge = at;
    for (let miss = 0; miss < 4; at += step * half) {
      let sum = 0;
      for (let k = 1; k <= half; k++) sum += bits(at + step * k, best.d);
      if (sum > 0.3 * 32 * half) miss++;
      else { miss = 0; edge = at + step * half; }
    }
    return seconds(edge);
  };
  return { from: reach(-1), to: reach(1) };
}

// Ces images-là, chez le voisin, sont-elles dans son eyecatch déjà confirmé ? L'air change parfois en cours de saison,
// pas le carton (3x23).
const inCard = (card, { start, end, shift }) => Boolean(card?.votes >= 2 && start - shift >= card.start - 1 && end - shift <= card.end + 1);

// Eyecatch : un carton court, au milieu, que deux voisins au moins montrent avec le même air. Une scène rappelée a les
// mêmes images, mais pas le même son, ou pas chez deux voisins.
function findEyecatch(ep, neighbours, taken, known) {
  const votes = neighbours.flatMap((other) => sharedCards(ep, other)
    .filter((r) => r.end - r.start <= EYECATCH.max && !taken.some((t) => r.start < t.end + 2 && t.start - 2 < r.end))
    .map((r) => ({ ...r, other, jingle: sameJingle(ep, other, r), proven: inCard(known[other.episode]?.eyecatch, r) }))
    .filter((r) => r.jingle || r.proven));
  const groups = [];
  for (const v of votes.sort((x, y) => y.seen - x.seen)) {
    const g = groups.find((x) => (v.start >= x.start - 1 && v.end <= x.end + 1) || (v.start < x.end && x.start < v.end && (near(v.start, x.start, 1) || near(v.end, x.end, 1))));
    if (g) g.votes.push(v);
    else groups.push({ start: v.start, end: v.end, votes: [v] });
  }
  const found = groups.map(({ votes: list }) => {
    // Chaque voisin mène plus ou moins loin (une animation y est décalée), par les images ou par l'air ; on suit celui
    // qui mène à un changement de plan
    const wide = list.map((v) => widen(ep, v, v.other, v.shift, 9));
    const cuts = (key, side) => [...wide.map((w) => w[key]), ...list.flatMap((v) => (v.jingle ? [v.jingle[side]] : []))].map((t) => cutNear(ep, t)).filter((t) => t !== null);
    return {
      start: Math.min(...list.map((v) => v.start), ...cuts('start', 'from')),
      end: Math.max(...list.map((v) => v.end), ...cuts('end', 'to')),
      list,
      voters: new Set(list.map((v) => v.other.episode)),
      seen: list.reduce((n, v) => n + v.seen, 0)
    };
  }).filter((g) => g.end - g.start <= EYECATCH.max).sort((x, y) => y.voters.size - x.voters.size || y.seen - x.seen);
  const best = found[0];
  if (!best) return null;
  // Deux moitiés rangées dans un autre ordre chez les voisins : chacune est reconnue à part, elles se touchent
  for (const g of found.slice(1)) {
    const start = Math.min(best.start, g.start);
    const end = Math.max(best.end, g.end);
    if (g.start > best.end + 2 || best.start > g.end + 2 || end - start > EYECATCH.max || ![...g.voters].some((n) => best.voters.has(n))) continue;
    Object.assign(best, { start, end });
  }
  // Une moitié propre à l'épisode (son titre sur le carton). Elle n'est prise que si c'est une seule image fixe, entre
  // deux coupes, de la longueur exacte que les voisins annoncent : à une demi-seconde près, 4 à 7 s d'histoire y passaient.
  for (const { other, shift } of best.list) {
    const card = known[other.episode]?.eyecatch;
    if (!card || card.votes < 2) continue;
    const [from, to] = [Math.round((card.start + shift) * IMG_FPS) / IMG_FPS, Math.round((card.end + shift) * IMG_FPS) / IMG_FPS];
    if (to === best.end && from < best.start && still(ep, from, best.start)) best.start = from;
    else if (from === best.start && to > best.end && still(ep, best.end, to)) best.end = to;
  }
  if (best.end - best.start < EYECATCH.min) return null;
  // Certains animes redessinent leur carton à chaque épisode sans changer d'air (Haikyuu) : un voisin l'a montré, un
  // autre qui joue le même air au milieu de l'épisode suffit alors
  if (best.voters.size === 1) {
    for (const other of neighbours) {
      if (best.voters.has(other.episode)) continue;
      const [run] = findCommon(ep.words, other.words, {
        minSec: 3, maxBer: 0.2, aFrom: frames(best.start - 0.5), aTo: frames(best.end + 0.5),
        bFrom: frames(other.duration * EYECATCH.zone[0]), bTo: frames(other.duration * EYECATCH.zone[1])
      });
      if (run) best.voters.add(other.episode);
    }
  }
  const enough = best.list.some((v) => v.proven) ? 2 : 0;
  return { start: round2(best.start), end: round2(best.end), votes: Math.max(enough, best.voters.size), seen: best.seen };
}

// Le bord d'un carton à l'image près. jumps : { t, gap }, l'écart moyen de luminance entre deux images qui se suivent, près
// du bord. La scène d'à côté peut avoir ses propres coupes : la plus proche du carton est la bonne.
export const NEAR_CUT = 0.75;
export function sharpEdge(jumps, side) {
  const top = Math.max(0, ...jumps.map((j) => j.gap));
  const cuts = jumps.filter((j) => j.gap >= Math.max(12, top * 0.5));
  const cut = side === 'start' ? cuts.pop() : cuts[0];
  return cut ? Math.round(cut.t * 1000) / 1000 : null;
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
  // La musique officielle, avec les mêmes règles que l'oreille du lecteur, mais une recherche rapide : l'épisode est entier
  const official = locateOfficial(ep.words, 0, ep.duration, themes, ep.duration, LONG);
  const op = findTheme('op', ep, neighbours, runs, official);
  const ed = findTheme('ed', ep, neighbours, runs, official);
  const eyecatch = findEyecatch(ep, neighbours, [op, ed].filter(Boolean), known);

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
  return { op, ed, eyecatch, replay, recaps, preview: usualLength(findPreview(ep, neighbours, next, ed, known), ep, neighbours, next, ed, known) };
}

// Dans une saison, l'aperçu dure toujours pareil. Trouvé 10 s trop tard, il montre le début du prochain épisode (3x05) ;
// trop tôt, il coupe la dernière scène, que l'épisode suivant rejoue (3x18, et 36 s au 4x19). Deux voisins d'accord sur
// sa longueur l'emportent : toujours pour le retarder, mais pas pour l'avancer de plus de 20 s.
function usualLength(preview, ep, neighbours, next, ed, known) {
  const lengths = neighbours.flatMap((n) => (known[n.episode]?.preview ? [n.duration - known[n.episode].preview.start] : []));
  const usual = lengths.map((l) => lengths.filter((x) => near(x, l, 2.5))).sort((a, b) => b.length - a.length)[0] || [];
  if (usual.length < 2) return preview;
  const least = ed ? ed.end : 0;
  let start = Math.max(least, ep.duration - median(usual));
  // Rien trouvé, mais il reste après l'ending juste la place de l'aperçu (5x08)
  if (!preview) return ed && next && near(start, least, 1) ? { start: round2(least), end: round2(ep.duration), votes: 2, by: 'voisins' } : null;
  if (preview.start - start > 20) return preview;
  const close = near(start, preview.start, 2.5);
  if (close) start = Math.min(start, preview.start);
  // Chez les voisins, l'ending déborde parfois sur la carte « Prochain épisode » : elle se retrouve à la même distance de
  // la fin (4x19, 5x01)
  const card = (t) => neighbours.filter((n) => sameImage(ep, t, n, t + n.duration - ep.duration) === true).length > 1;
  const edge = start;
  for (let k = 0; k < 6 && start - 0.5 >= least && card(start - 0.5); k++) start -= 0.5;
  return close && start === edge ? preview : { ...preview, start: round2(start), by: 'voisins' };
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
    // Ni son propre ending, dont les dernières images reviennent à l'identique dans celui-ci
    const last = k.ed ? Math.round((k.ed.start - 2) * IMG_FPS) : Math.round(next.duration * 0.88 * IMG_FPS);
    const seen = [];
    let total = 0;
    for (let i = first; i < p.n; i++) {
      if (p.flat[i]) continue;
      total++;
      for (let j = story; j < Math.min(last, q.n); j++) {
        if (!q.flat[j] && likeness(p, i, q, j) >= SAME_IMAGE) { seen.push(i / IMG_FPS); break; }
      }
    }
    // On remonte depuis la fin : un aperçu est un montage, ses images reconnues se suivent de près. Une scène que
    // l'épisode suivant rejoue en a quelques-unes aussi, mais isolées, bien avant lui.
    let at = ep.duration;
    let linked = 0;
    for (const t of seen.reverse()) {
      if (at - t > (linked ? 8 : 12)) break;
      at = t;
      linked++;
    }
    if (linked >= 6 && linked >= (ep.duration - at) * IMG_FPS * 0.2) {
      const start = at - from < 8 ? from : cardAt !== null && cardAt <= at ? cardAt : at;
      return { start: round2(start), end: round2(ep.duration), votes: 2, by: 'suivant' };
    }
  }
  if (cardAt !== null) return { start: round2(cardAt), end: round2(ep.duration), votes: card.length, by: 'carton' };
  return null;
}
