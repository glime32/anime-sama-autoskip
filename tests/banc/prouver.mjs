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
  encre: 45,      // pixels de lettres en dessous desquels personne ne parle
  mots: 0.3,      // part des lettres qui peut manquer dans l'original (coupe de ligne, fondu)
  son: 0.3,       // part de bits différents sur 2 s
  trou: 1,        // demi-secondes ratées tolérées entre deux sûres du même original
  court: 4        // secondes en dessous desquelles un morceau ne compte pas
};

const garde = new Map();
export function charger(dossier, n) {
  const cle = `${dossier}/${n}`;
  if (garde.has(cle)) return garde.get(cle);
  if (!fs.existsSync(`${cle}.json`)) return null;
  const { duree, mots } = JSON.parse(fs.readFileSync(`${cle}.json`, 'utf8'));
  const im = fs.readFileSync(`${cle}.vues`);
  const b = fs.readFileSync(`${cle}.mots`);
  const s = fs.readFileSync(`${cle}.son`);
  const encre = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const vues = Array.from({ length: Math.floor(im.length / D) }, (_, i) => {
    const v = Float32Array.from(im.subarray(i * D, (i + 1) * D));
    const m = v.reduce((x, y) => x + y, 0) / D;
    const d = Math.sqrt(v.reduce((x, y) => x + (y - m) ** 2, 0));
    return d < 72 ? null : v.map((x) => (x - m) / d);
  });
  const ep = { n, duree, vues, son: new Uint32Array(s.buffer.slice(s.byteOffset, s.byteOffset + s.length)), lettres: (f) => (f < 0 || f >= mots.length - 1 ? new Uint16Array(0) : encre.subarray(mots[f], mots[f + 1])) };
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
  const pas = [];
  for (let f = f0; f < f1; f++) {
    const v = ep.vues[f];
    const l = [];
    if (v) {
      for (const [q, o] of sources.entries()) {
        for (let g = 0; g < (o === ep ? f - 6 : o.vues.length); g++) {
          const w = o.vues[g];
          if (!w) continue;
          const s = pareil(v, w);
          if (s >= REGLE.image) l.push({ q, g, s });
        }
      }
      l.sort((x, y) => y.s - x.s);
      l.length = Math.min(l.length, K);
    }
    const avant = pas.at(-1);
    // Rester sur la lancée d'avant, même si une autre image ressemble un peu plus
    if (v && avant) for (const c of avant) if (c.g >= 0 && !l.some((x) => x.q === c.q && x.g === c.g + 1)) {
      const w = sources[c.q].vues[c.g + 1];
      const s = w ? pareil(v, w) : 0;
      if (s >= REGLE.image) l.push({ q: c.q, g: c.g + 1, s });
    }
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
  return chemin(ep, sources, f0, f1).map((c, k) => {
    const f = f0 + k;
    const r = { t: f / 2, image: c.g >= 0, ep: c.g >= 0 ? sources[c.q].n : null, at: c.g / 2, preuve: null };
    if (!r.image) return r;
    const o = sources[c.q];
    const ici = ep.lettres(f);
    r.encre = ici.length;
    // Dans les deux sens : un mot court se cache facilement dans une longue phrase
    r.mots = Math.min(...[-3, -2, -1, 0, 1, 2, 3].map((d) => { const la = o.lettres(c.g + d); return Math.max(absentes(ici, la), absentes(la, ici)); }));
    r.son = ecartSon(ep, Math.round((f / 2 - 0.75) * FP_FPS), o, Math.round((c.g / 2 - 0.75) * FP_FPS));
    r.preuve = r.son <= REGLE.son ? 'son' : ici.length < REGLE.encre ? 'personne ne parle' : r.mots <= REGLE.mots ? 'sous-titres' : null;
    return r;
  });
}

export function morceaux(cases) {
  const ok = cases.map((c) => Boolean(c.preuve));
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
    // Une plage par original : c'est là qu'on vérifie s'il l'a vu
    if ((j - i + 1) / 2 >= REGLE.court) {
      for (let k = i; k <= j;) {
        let m = k;
        while (m < j && (!cases[m + 1].image || (cases[m + 1].ep === cases[k].ep && Math.abs(cases[m + 1].at - cases[m + 1].t - (cases[k].at - cases[k].t)) <= 4))) m++;
        const c = cases.slice(k, m + 1).find((x) => x.image) || cases[k];
        const preuves = [...new Set(cases.slice(k, m + 1).map((x) => x.preuve).filter(Boolean))];
        l.push({ start: cases[k].t, end: cases[m].t + 0.5, from: { ep: c.ep, at: Math.round((c.at - (c.t - cases[k].t)) * 10) / 10 }, proof: `image et ${preuves.join(', ')}` });
        k = m + 1;
      }
    }
    i = j;
  }
  return l;
}

export function episodeEntier(dossier, n, found, { fin = 240 } = {}) {
  const ep = charger(dossier, n);
  if (!ep) return null;
  const avant = Array.from({ length: AVANT }, (_, k) => charger(dossier, n - 1 - k)).filter(Boolean);
  const op = found?.op && found.op.start < 420 ? found.op : null;
  const start = avant.length ? juger(ep, avant, 0, op ? op.start : fin) : [];
  const afterOp = op && avant.length ? juger(ep, avant, op.end, op.end + fin) : [];
  const oeil = found?.eyecatch;
  const replay = oeil ? juger(ep, [ep], oeil.end, oeil.end + 40).map((c) => (c.at < oeil.start - 60 ? { ...c, image: false, preuve: null } : c)) : [];
  return { cases: { start, afterOp, replay }, repeats: { start: morceaux(start), afterOp: morceaux(afterOp), replay: morceaux(replay) } };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const option = (nom) => { const i = args.indexOf(nom); return i < 0 ? null : args.splice(i, 2)[1]; };
  const sortie = option('--json');
  const detail = args.includes('--detail');
  const [dossier, donnees, plage = '1-30'] = args.filter((a) => !a.startsWith('--'));
  const [de, a = de] = plage.split('-').map(Number);
  const saison = JSON.parse(fs.readFileSync(donnees, 'utf8')).episodes;
  const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
  const tout = {};
  for (let n = de; n <= a; n++) {
    const r = saison[n] && episodeEntier(dossier, n, saison[n].found);
    if (!r) continue;
    tout[n] = Object.fromEntries(Object.entries(r.repeats).filter(([, l]) => l.length));
    console.log(`e${n} : ${Object.entries(tout[n]).map(([z, l]) => `${z} ${l.map((x) => `${mn(x.start)}→${mn(x.end)} (${x.from.ep}, ${mn(x.from.at)}, ${x.proof.slice(9)})`).join(' ; ')}`).join(' | ') || 'rien'}`);
    if (detail) for (const [z, l] of Object.entries(r.cases)) for (const c of l) if (c.image || z === 'start') console.log(`   ${z} ${mn(c.t)} ${c.image ? `${c.ep} ${mn(c.at)} encre ${c.encre} mots ${c.mots.toFixed(2)} son ${c.son.toFixed(2)}` : 'image neuve'} ${c.preuve || ''}`);
    garde.delete(`${dossier}/${n - AVANT}`);
  }
  if (sortie) fs.writeFileSync(sortie, JSON.stringify(tout));
}
void BANDE;
