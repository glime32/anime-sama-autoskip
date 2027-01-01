// La règle des répétitions, une seule pour tout : une demi-seconde est répétée si son image est déjà passée ET si ce qu'on y
// dit aussi, soit le même son, soit les mêmes sous-titres, soit personne ne parle. Ni durée usuelle, ni base, ni exception.
//   node tests/banc/prouver.mjs dossier/ src/data/38408.json [1-25] [--detail] [--json sortie.json]
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import '../../src/timestamps/fingerprint.js';
import { BANDE, HAUT, LARGE } from './releve.mjs';

const { FP_FPS, popcount } = globalThis.asFingerprint;
const D = 144;
const AVANT = 4;
const REGLE = {
  image: 0.975,   // ressemblance d'une image déjà passée
  proche: 0.8,    // la même scène, prise un quart de seconde à côté
  encre: 45,      // pixels de lettres en dessous desquels personne ne parle
  phrase: 150,    // pixels de lettres d'une vraie phrase
  mots: 0.3,      // part des lettres qui peut manquer dans l'original (coupe de ligne, fondu)
  dite: 0.15,     // pareil, pour une phrase cherchée partout : parmi mille phrases, une ressemble toujours un peu
  son: 0.3,       // part de bits différents sur 2 s
  trou: 2,        // demi-secondes ratées tolérées entre deux sûres : trop court pour une phrase
  trouSuivi: 120, // demi-secondes au plus pour un trou dont chaque image est vérifiée au décalage de ses bords
  lancee: 7,      // demi-secondes au plus entre deux repères parlés d'une même lecture
  court: 5,       // secondes en dessous desquelles un morceau ne vaut pas un saut
  suite: 15,      // secondes au plus entre l'opening et un résumé, ou entre deux de ses morceaux
  bord: 5,        // secondes au plus pour toucher le début, l'opening ou le logo
  seul: 15        // secondes répétées en dessous desquelles un morceau isolé n'est pas un résumé
};

const garde = new Map();
// Les deux lignes de sous-titres, dans la bande relevée : plus haut, un décor clair donne de fausses lettres, et les mêmes des
// deux côtés, qui font passer deux phrases pour une (5x16)
const LIGNES = [64 * LARGE, 96 * LARGE];
// found : ce qui est sauté dans cet épisode (opening, logo, ending, aperçu) n'a jamais été vu, ce n'est pas un original
export function charger(dossier, n, found = {}) {
  const cle = `${dossier}/${n}`;
  if (garde.has(cle)) return garde.get(cle);
  if (!fs.existsSync(`${cle}.json`)) return null;
  const { duree, mots } = JSON.parse(fs.readFileSync(`${cle}.json`, 'utf8'));
  const im = fs.readFileSync(`${cle}.vues`);
  const b = fs.readFileSync(`${cle}.mots`);
  const s = fs.readFileSync(`${cle}.son`);
  const encre = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const saute = (t) => [found.op, found.ed, found.eyecatch].some((x) => x && t >= x.start && t < x.end);
  const vues = Array.from({ length: Math.min(Math.floor(im.length / D), Math.floor((found.preview?.start ?? Infinity) * 2)) }, (_, i) => {
    if (saute(i / 2)) return null;
    const v = Float32Array.from(im.subarray(i * D, (i + 1) * D));
    const m = v.reduce((x, y) => x + y, 0) / D;
    const d = Math.sqrt(v.reduce((x, y) => x + (y - m) ** 2, 0));
    return d < 72 ? null : v.map((x) => (x - m) / d);
  });
  const lignes = Array.from({ length: mots.length - 1 }, (_, f) => (saute(f / 2) ? new Uint16Array(0) : encre.subarray(mots[f], mots[f + 1]).filter((p) => p >= LIGNES[0] && p < LIGNES[1])));
  const ep = { n, duree, vues, son: new Uint32Array(s.buffer.slice(s.byteOffset, s.byteOffset + s.length)), lettres: (f) => lignes[f] || new Uint16Array(0) };
  garde.set(cle, ep);
  return ep;
}
const pareil = (a, b) => { let s = 0; for (let k = 0; k < D; k++) s += a[k] * b[k]; return s; };

// Part des lettres d'ici absentes là-bas, à un pixel près
const tache = new Uint8Array(LARGE * HAUT);
export function absentes(ici, la) {
  if (!ici.length) return 0;
  tache.fill(0);
  for (const p of la) {
    const [x, y] = [p % LARGE, Math.floor(p / LARGE)];
    for (let j = Math.max(0, y - 1); j <= Math.min(HAUT - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(LARGE - 1, x + 1); i++) tache[j * LARGE + i] = 1;
  }
  let n = 0;
  for (const p of ici) if (!tache[p]) n++;
  return n / ici.length;
}

// À quel point les sous-titres diffèrent, à quelques demi-secondes près. Dans les deux sens : un mot court se cache facilement
// dans une longue phrase.
function motsAutres(ici, o, g, large) {
  let mieux = 1;
  for (let d = -large; d <= large; d++) {
    const la = o.lettres(g + d);
    if (!ici.length && !la.length) return 0;
    if (Math.min(la.length, ici.length) < 0.6 * Math.max(la.length, ici.length)) continue;
    mieux = Math.min(mieux, Math.max(absentes(ici, la), absentes(la, ici)));
  }
  return mieux;
}

// Toutes les phrases d'un épisode, une fois chacune
function phrases(o) {
  if (o.phrases) return o.phrases;
  o.phrases = [];
  let derniere = new Uint16Array(0);
  for (let f = 0; f < o.vues.length; f++) {
    const l = o.lettres(f);
    if (l.length < REGLE.encre) continue;
    if (derniere.length && absentes(l, derniere) <= 0.2 && absentes(derniere, l) <= 0.2) continue;
    o.phrases.push({ l, at: f / 2 });
    derniere = l;
  }
  return o.phrases;
}
// Un résumé remonte souvent les phrases d'avant sur d'autres images : il suffit qu'elles aient été dites
export function dejaDite(ici, sources) {
  const mieux = { mots: 1, ep: null, at: 0 };
  for (const o of sources) for (const { l: la, at } of phrases(o)) {
    if (Math.min(la.length, ici.length) < 0.6 * Math.max(la.length, ici.length)) continue;
    const a = absentes(ici, la);
    if (a >= mieux.mots) continue;
    const mots = Math.max(a, absentes(la, ici));
    if (mots < mieux.mots) Object.assign(mieux, { mots, ep: o.n, at });
    if (mots < 0.1) return mieux;
  }
  return mieux;
}

// La même présentation, redite sur d'autres images (5x01, « encore chiant », 28/12) : rien à sauter d'office, mais un bouton.
// Trois vraies phrases au moins, toutes dites avant l'opening d'un épisode d'avant.
export function narration(ep, debuts, op) {
  const dites = phrases(ep).filter(({ l, at }) => at < op.start && l.length >= REGLE.phrase && dejaDite(l, debuts).mots <= REGLE.dite / 1.5).map((p) => p.at);
  const groupes = [];
  for (const t of dites) if (groupes.at(-1)?.at(-1) >= t - 2 * REGLE.suite) groupes.at(-1).push(t); else groupes.push([t]);
  const g = groupes.findLast((x) => x.length >= 3);
  return g ? { start: g[0], end: g.at(-1) + 2, phrases: g.length } : null;
}

function ecartSon(a, i, b, j) {
  const long = Math.round(2 * FP_FPS);
  let mieux = 0.5;
  for (let d = -8; d <= 8; d++) {
    let [s, n] = [0, 0];
    for (let k = 0; k < long; k++) {
      const [x, y] = [a.son[i + k], b.son[j + d + k]];
      if (x === undefined || y === undefined) continue;
      s += x && y ? popcount(x ^ y) : 16;
      n += 32;
    }
    if (n > 16 * long) mieux = Math.min(mieux, s / n);
  }
  return mieux;
}

// Le chemin le plus suivi à travers les originaux possibles : une image arrêtée ressemble à vingt autres, la bonne est celle
// qui continue la précédente
function chemin(ep, sources, f0, f1) {
  const K = 30;
  const surs = [];
  for (let f = f0; f < f1; f++) {
    const v = ep.vues[f];
    const l = [];
    if (v) for (const [q, o] of sources.entries()) {
      for (let g = 0; g < (o === ep ? f - 6 : o.vues.length); g++) {
        const w = o.vues[g];
        if (!w) continue;
        const s = pareil(v, w);
        if (s >= REGLE.image) l.push({ q, g, s });
      }
    }
    l.sort((x, y) => y.s - x.s);
    l.length = Math.min(l.length, K);
    surs.push(l);
  }
  const pas = [];
  for (let f = f0; f < f1; f++) {
    const v = ep.vues[f];
    const l = surs[f - f0].map((c) => ({ ...c }));
    const avant = pas.at(-1);
    // La même scène prise un quart de seconde plus tôt ou plus tard ressemble un peu moins quand ça bouge vite : juste avant et
    // juste après une image sûre, on se contente de proche
    const vus = new Set(l.map((c) => `${c.q}:${c.g}`));
    const ici = ep.lettres(f);
    const parle = ici.length >= REGLE.encre;
    const suivre = (c, d) => {
      const cle = `${c.q}:${c.g + d}`;
      const w = v && sources[c.q].vues[c.g + d];
      if (!w || vus.has(cle)) return;
      vus.add(cle);
      const s = pareil(v, w);
      if (s >= REGLE.proche || (s >= 0.5 && ici.length >= 100 && motsAutres(ici, sources[c.q], c.g + d, 1) <= REGLE.mots / 2)) l.push({ q: c.q, g: c.g + d, s });
    };
    for (let d = 1; d <= 6; d++) {
      for (const c of surs[f - f0 - d] || []) suivre(c, d);
      for (const c of surs[f - f0 + d] || []) suivre(c, -d);
    }
    // Entre deux originaux qui se ressemblent, celui où l'on dit la même chose
    if (parle) for (const c of l) if (motsAutres(ici, sources[c.q], c.g, 1) <= REGLE.mots) c.s += 0.4;
    l.push({ q: 0, g: -1, s: 0 });
    for (const c of l) {
      c.v = -Infinity;
      if (!avant) { c.v = c.s; continue; }
      for (const p of avant) {
        const suit = p.g >= 0 && c.g >= 0 && p.q === c.q && Math.abs(c.g - p.g - 1) <= 1;
        const cout = suit ? Math.abs(c.g - p.g - 1) * 0.02 : c.g < 0 || p.g < 0 ? 0.1 : p.q === c.q && c.g > p.g ? 0.35 : 0.5;
        const v2 = p.v + c.s - cout;
        if (v2 > c.v) { c.v = v2; c.d = p; }
      }
    }
    pas.push(l);
  }
  const out = [];
  let c = pas.at(-1)?.reduce((a, b) => (b.v > a.v ? b : a));
  for (; c; c = c.d) out.unshift(c);
  return out;
}

// Chaque demi-seconde d'une plage : où est l'original, et par quoi c'est prouvé
export function juger(ep, sources, de, a) {
  const [f0, f1] = [Math.max(0, Math.round(de * 2)), Math.min(ep.vues.length, Math.round(a * 2))];
  if (f1 - f0 < 2) return [];
  let cherchee = null;
  const cases = chemin(ep, sources, f0, f1).map((c, k) => {
    const f = f0 + k;
    const ici = ep.lettres(f);
    const r = { t: f / 2, image: c.g >= 0, ep: c.g >= 0 ? sources[c.q].n : null, at: c.g / 2, encre: ici.length, mots: 1, son: 0.5, preuve: null };
    if (!r.image) return r;
    const o = sources[c.q];
    r.mots = motsAutres(ici, o, c.g, 3);
    if (ici.length >= REGLE.encre) r.dite = { mots: r.mots, ep: o.n, at: r.at };
    // Deux longues phrases sans rapport se ressemblent déjà à 0,26 (7x03) : la vraie est peut-être dite ailleurs
    if (ici.length >= REGLE.encre && r.mots > REGLE.dite) {
      // La même phrase reste plusieurs images à l'écran : on ne la cherche qu'une fois
      if (!cherchee || Math.max(absentes(ici, cherchee.l), absentes(cherchee.l, ici)) > 0.15) cherchee = { l: ici, dite: dejaDite(ici, sources) };
      if (cherchee.dite.mots < r.mots) r.dite = cherchee.dite;
      if (r.dite.mots <= REGLE.dite) r.mots = r.dite.mots;
    }
    r.son = ecartSon(ep, Math.round((f / 2 - 0.75) * FP_FPS), o, Math.round((c.g / 2 - 0.75) * FP_FPS));
    // Une image seulement proche ne prouve rien seule : il lui faut les mots ou le son
    r.preuve = r.son <= REGLE.son ? 'son' : ici.length < REGLE.encre ? (c.s >= REGLE.image ? 'personne ne parle' : null) : r.mots <= REGLE.dite ? 'sous-titres' : null;
    return r;
  });
  // Une phrase presque pareille (« L'autre jour » pour « Puis l'autre jour ») compte si elle tombe là où ses voisines ont été dites
  for (const c of cases) {
    // Trois mots se ressemblent toujours : il faut une vraie phrase
    if (c.preuve || !c.dite || c.dite.mots > REGLE.mots || c.encre < REGLE.phrase) continue;
    const voisine = (x) => x !== c && x.dite && x.dite.mots <= REGLE.dite && Math.abs(x.t - c.t) <= 12 && x.dite.ep === c.dite.ep && Math.abs(x.dite.at - x.t - (c.dite.at - c.t)) <= 4;
    if (cases.some(voisine)) Object.assign(c, { mots: c.dite.mots, preuve: 'sous-titres' });
  }
  // Même décalage avant et après un trou : l'original a sans doute continué. On le vérifie image par image, à ce décalage-là.
  // D'abord entre deux instants sûrs, puis entre deux instants où l'on parle : une image arrêtée, muette, trompe facilement.
  const parlee = (c) => c.preuve === 'son' || c.preuve === 'sous-titres';
  for (const sur of [(c) => c.preuve, parlee]) for (let i = 0; i < cases.length; i++) {
    if (!sur(cases[i])) continue;
    let j = i + 1;
    while (j < cases.length && !sur(cases[j])) j++;
    const [x, y] = [cases[i], cases[j]];
    if (!y || j === i + 1 || j - i > REGLE.trouSuivi || x.ep !== y.ep || Math.abs(x.at - x.t - (y.at - y.t)) > 0.5) continue;
    const o = sources.find((s) => s.n === x.ep);
    for (let k = i + 1; k < j; k++) {
      const c = cases[k];
      const g = Math.round((x.at - x.t + c.t) * 2);
      const v = ep.vues[f0 + k];
      const ressemble = Math.max(...[-1, 0, 1].map((d) => { const w = o.vues[g + d]; return v && w ? pareil(v, w) : !v && !w ? 1 : 0; }));
      const parle = c.encre >= REGLE.encre;
      if (parle ? motsAutres(ep.lettres(f0 + k), o, g, 3) <= REGLE.mots : ressemble >= 0.5) Object.assign(c, { image: true, ep: o.n, at: g / 2, preuve: 'suite' });
    }
  }
  return cases;
}

export function morceaux(cases) {
  const ok = cases.map((c) => Boolean(c.preuve));
  // Deux instants prouvés par ce qu'on y dit, dans le même original et au même décalage : entre les deux, la même lecture
  // continue. Un silence ne sert pas de repère : une phrase neuve peut tenir entre deux silences.
  let repere = -1;
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    if (c.preuve !== 'son' && c.preuve !== 'sous-titres') continue;
    const r = cases[repere];
    if (r && i - repere <= REGLE.lancee && r.ep === c.ep && Math.abs(r.at - r.t - (c.at - c.t)) <= 0.5) ok.fill(true, repere, i);
    repere = i;
  }
  for (let i = 1; i < ok.length; i++) {
    if (ok[i] || !ok[i - 1]) continue;
    let j = i;
    while (j < ok.length && !ok[j]) j++;
    if (j < ok.length && j - i <= REGLE.trou) ok.fill(true, i, j);
  }
  const l = [];
  for (let i = 0; i < cases.length; i++) {
    if (!ok[i]) continue;
    let j = i;
    while (ok[j + 1]) j++;
    const fin = j;
    // Au bord, un plan muet ne compte que s'il vient du même épisode, avant (ou après) ce qui est prouvé par la parole : sinon
    // c'est un titre d'épisode, ou un souvenir. Que du silence : rien ne dit que c'est un résumé.
    const parles = cases.map((c, k) => (k >= i && k <= j && (c.preuve === 'son' || c.preuve === 'sous-titres') ? k : -1)).filter((k) => k >= 0);
    const [p0, p1] = [parles[0], parles.at(-1)];
    const avant = (c, d) => !c.image || (c.ep === d.ep && c.at < d.at);
    if (parles.length) {
      let k = p0;
      while (k > i && avant(cases[k - 1], cases[p0])) k--;
      i = k;
      k = p1;
      while (k < j && (!cases[k + 1].image || avant(cases[p1], cases[k + 1]))) k++;
      j = k;
    }
    // Une plage par original : c'est là qu'on vérifie s'il l'a vu
    if ((j - i + 1) / 2 >= REGLE.court && parles.length) {
      for (let k = i; k <= j;) {
        let m = k;
        const suit = (c) => !c.image || (c.ep === cases[k].ep && Math.abs(c.at - c.t - (cases[k].at - cases[k].t)) <= 4);
        // Un plan de moins de 3 s venu d'ailleurs ne coupe pas la plage : le lecteur ne prend pas de si petits morceaux
        while (m < j && (suit(cases[m + 1]) || m + 1 - k < 6 || j - m < 6)) m++;
        const c = cases.slice(k, m + 1).find((x) => x.image) || cases[k];
        const preuves = [...new Set(cases.slice(k, m + 1).map((x) => x.preuve).filter(Boolean))];
        l.push({ start: cases[k].t, end: cases[m].t + 0.5, from: { ep: c.ep, at: Math.round((c.at - (c.t - cases[k].t)) * 10) / 10 }, proof: `image et ${preuves.join(', ')}` });
        k = m + 1;
      }
    }
    i = fin;
  }
  return l;
}

// Quelques secondes déjà vues au milieu d'une scène neuve ne sont pas un résumé : la même histoire vue par un autre (6x06), un
// souvenir (6x12). Les sauter hacherait la scène. Un résumé touche le bord de l'épisode, de l'opening ou du logo, ou il est
// long et presque tout y est répété.
export function resumes(l, bords) {
  const groupes = [];
  for (const m of l) {
    const g = groupes.at(-1);
    if (g && m.start - g.at(-1).end <= REGLE.suite) g.push(m); else groupes.push([m]);
  }
  return groupes.filter((g) => {
    const [de, a] = [g[0].start, g.at(-1).end];
    const repete = g.reduce((n, m) => n + m.end - m.start, 0);
    return bords.some((b) => Math.abs(de - b) <= REGLE.bord || Math.abs(a - b) <= REGLE.bord) || (repete >= REGLE.seul && repete >= 0.6 * (a - de));
  }).flat();
}

// L'original d'un morceau est parfois lui-même une répétition, déjà sautée : c'est la toute première fois qui compte pour
// savoir s'il l'a vue
export function premier(saison, from, avant = null) {
  if (from.ep <= 0) {
    const la = premier(avant.repetes, { ep: avant.dernier + from.ep, at: from.at });
    return { ep: la.ep - avant.dernier, at: la.at };
  }
  const m = Object.values(saison[from.ep] || {}).flat().find((x) => from.at >= x.start - 0.5 && from.at < x.end - 1);
  return m ? premier(saison, { ep: m.from.ep, at: Math.round((m.from.at + from.at - m.start) * 10) / 10 }, avant) : from;
}

// Les premiers épisodes d'une saison rejouent la fin de celle d'avant (5x01, 28/12) : son dernier épisode porte ici le numéro 0,
// l'avant-dernier -1.
export function saisonAvant(dossier, donnees) {
  const saison = JSON.parse(fs.readFileSync(donnees, 'utf8')).episodes;
  const repetes = Object.fromEntries(Object.entries(saison).map(([n, e]) => [n, Object.fromEntries(Object.entries(e.found.repeats || {}).map(([z, l]) => [z, l.filter((m) => !m.from.saison)]))]));
  return { dossier, saison, repetes, dernier: Math.max(...Object.keys(saison).map(Number)) };
}

export function episodeEntier(dossier, n, saison, { fin = 240, avant: precedente = null } = {}) {
  const lire = (k) => {
    if (k > 0 || !precedente) return charger(dossier, k, saison[k]?.found);
    const vrai = precedente.dernier + k;
    const o = charger(precedente.dossier, vrai, precedente.saison[vrai]?.found);
    return o && { ...o, n: k };
  };
  const { found } = saison[n];
  const ep = lire(n);
  if (!ep) return null;
  // La fin de la saison d'avant ne sert qu'au premier épisode : dans le 4x02, elle ne donnait qu'un souvenir
  const avant = Array.from({ length: AVANT }, (_, k) => n - 1 - k).filter((k) => k > 0 || n === 1).map(lire).filter(Boolean);
  const op = found?.op && found.op.start < 420 ? found.op : null;
  // La présentation du monde revient de bien plus loin que quatre épisodes (4x18 rejoue celle du 4x01), toujours avant l'opening :
  // des plus vieux, on ne prend que ce début-là. Tout le reste y serait un souvenir.
  const debut = (k) => {
    const t = (k > 0 ? saison[k] : precedente.saison[precedente.dernier + k])?.found?.op?.start;
    const o = t >= REGLE.court && t < 420 && lire(k);
    return o && { ...o, vues: o.vues.slice(0, Math.floor(t * 2)), phrases: null };
  };
  const debuts = Array.from({ length: n - 1 + (precedente?.dernier ?? 0) }, (_, k) => debut(n - 1 - k)).filter(Boolean);
  const vieux = debuts.filter((o) => o.n < n - AVANT);
  const start = avant.length ? juger(ep, avant, 0, op ? op.start : fin) : [];
  // À part : mêlés aux autres, ils brouillent le chemin (4x14, 3x23)
  if (op && vieux.length) for (const [i, c] of juger(ep, vieux, 0, op.start).entries()) if (c.preuve && !start[i].preuve) start[i] = c;
  const afterOp = op && avant.length ? juger(ep, avant, op.end, op.end + fin) : [];
  const oeil = found?.eyecatch;
  const replay = oeil ? juger(ep, [ep], oeil.end, oeil.end + 40).map((c) => (c.at < oeil.start - 60 || c.at >= oeil.start ? { ...c, image: false, preuve: null } : c)) : [];
  // Un résumé suit l'opening ou l'eyecatch de près ; plus loin dans l'histoire, une image déjà vue est un souvenir
  const deSuite = (l, bord) => { const out = []; let fin_ = bord; for (const m of l) { if (m.start - fin_ > REGLE.suite) break; out.push(m); fin_ = m.end; } return out; };
  return {
    cases: { start, afterOp, replay },
    narration: op ? narration(ep, debuts, op) : null,
    repeats: {
      start: resumes(morceaux(start), op ? [0, op.start] : [0]),
      afterOp: op ? resumes(deSuite(morceaux(afterOp), op.end), [op.end]) : [],
      replay: oeil ? resumes(deSuite(morceaux(replay), oeil.end), [oeil.end]) : []
    }
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const option = (nom) => { const i = args.indexOf(nom); return i < 0 ? null : args.splice(i, 2)[1]; };
  const sortie = option('--json');
  // --avant dossier/,src/data/38408.json : la saison d'avant
  const avant = option('--avant')?.split(',');
  const precedente = avant ? saisonAvant(...avant) : null;
  const detail = args.includes('--detail');
  const [dossier, donnees, plage = '1-30'] = args.filter((a) => !a.startsWith('--'));
  const [de, a = de] = plage.split('-').map(Number);
  const saison = JSON.parse(fs.readFileSync(donnees, 'utf8')).episodes;
  const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
  const tout = {};
  for (let n = de; n <= a; n++) {
    const r = saison[n] && episodeEntier(dossier, n, saison, { avant: precedente });
    if (!r) continue;
    tout[n] = Object.fromEntries(Object.entries(r.repeats).filter(([, l]) => l.length));
    for (const m of Object.values(tout[n]).flat()) m.from = premier(tout, m.from, precedente);
    console.log(`e${n} : ${Object.entries(tout[n]).map(([z, l]) => `${z} ${l.map((x) => `${mn(x.start)}→${mn(x.end)} (${x.from.ep}, ${mn(x.from.at)}, ${x.proof.slice(9)})`).join(' ; ')}`).join(' | ') || 'rien'}`);
    if (detail) for (const [z, l] of Object.entries(r.cases)) for (const c of l) if (c.image || z === 'start') console.log(`   ${z} ${mn(c.t)} ${c.image ? `${c.ep} ${mn(c.at)} encre ${c.encre} mots ${c.mots.toFixed(2)} son ${c.son.toFixed(2)}` : 'image neuve'} ${c.preuve || ''}`);
  }
  if (sortie) fs.writeFileSync(sortie, JSON.stringify(tout));
}
void BANDE;
