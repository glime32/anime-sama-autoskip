// Mesure une saison du corpus sans rien télécharger (son et vignettes déjà là) et la range dans src/data/autres/<MAL>.json,
// que l'extension ne lit que si le réglage measuredOthers est allumé.
//   node tests/banc/autres.mjs données/hunter-x-hunter/saison1/vostfr 11061 [--sans-ecrire]
import fs from 'node:fs';
import { charger, presents } from './corpus.mjs';
import { analyzeEpisode, EYECATCH, IMG_FPS, IMG_SIZE } from '../../src/timestamps/episode-analysis.js';
import { coversEpisode } from '../../src/timestamps/themes.js';

const { findCommon, FP_FPS } = globalThis.asFingerprint;
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const coupes = (ep, de, a) => {
  const l = [];
  for (let i = Math.max(1, Math.ceil(de * IMG_FPS)); i <= a * IMG_FPS && (i + 1) * IMG_SIZE <= ep.images.length; i++) {
    let ecart = 0;
    for (let k = 0; k < IMG_SIZE; k++) ecart += Math.abs(ep.images[i * IMG_SIZE + k] - ep.images[(i - 1) * IMG_SIZE + k]);
    if (ecart / IMG_SIZE >= 12) l.push(i / IMG_FPS);
  }
  return l;
};

// Logos redessinés à chaque épisode, sur le même air : l'air cale les épisodes entre eux, et les deux coupes qui tombent
// au même endroit chez le plus d'épisodes sont ses bords. Trois épisodes d'accord au moins, sinon rien.
export function logosParAir(eps, pris = () => []) {
  const zone = (e) => EYECATCH.zone.map((z) => Math.round(e.duration * z * FP_FPS));
  const liens = [];
  for (const [i, a] of eps.entries()) {
    for (const b of eps.slice(i + 1)) {
      const [[aFrom, aTo], [bFrom, bTo]] = [zone(a), zone(b)];
      for (const r of findCommon(a.words, b.words, { minSec: 1.5, windowSec: 1.4, maxBer: 0.27, aFrom, aTo, bFrom, bTo })) {
        liens.push({ a: a.episode, b: b.episode, ta: r.a / FP_FPS, tb: r.b / FP_FPS, ber: r.ber });
      }
    }
  }
  if (!liens.length) return {};
  liens.sort((x, y) => x.ber - y.ber);
  const cale = { [liens[0].a]: liens[0].ta };
  for (let plus = true; plus;) {
    plus = false;
    for (const l of liens) {
      if (cale[l.a] === undefined && cale[l.b] !== undefined) { cale[l.a] = cale[l.b] + l.ta - l.tb; plus = true; } else if (cale[l.b] === undefined && cale[l.a] !== undefined) { cale[l.b] = cale[l.a] + l.tb - l.ta; plus = true; }
    }
  }
  // Chaque épisode doit partager l'air, au même calage, avec deux autres : un seul lien peut être un bruit de scène
  const voix = (n) => new Set(liens.filter((l) => (l.a === n || l.b === n) && Math.abs(l.ta - cale[l.a] - (l.tb - cale[l.b])) < 0.7 && Math.abs(l.ta - cale[l.a]) < EYECATCH.max).map((l) => (l.a === n ? l.b : l.a))).size;
  const cales = eps.filter((e) => cale[e.episode] !== undefined && voix(e.episode) >= 2);
  const ici = new Map(cales.map((e) => [e.episode, coupes(e, cale[e.episode] - 14, cale[e.episode] + 14).map((t) => ({ t, d: t - cale[e.episode] }))]));
  const paires = [...ici.values()].flatMap((l) => l.flatMap((x) => l.filter((y) => y.d - x.d >= EYECATCH.min && y.d - x.d <= EYECATCH.max).map((y) => [x.d, y.d])));
  const proche = (l, d) => l.filter((x) => Math.abs(x.d - d) <= 0.6).sort((x, y) => Math.abs(x.d - d) - Math.abs(y.d - d))[0];
  const notees = paires.map(([x, y]) => ({ x, y, qui: cales.filter((e) => proche(ici.get(e.episode), x) && proche(ici.get(e.episode), y)) }));
  const plus = Math.max(0, ...notees.map((p) => p.qui.length));
  if (plus < 3) return {};
  // À voix égales, la paire la plus courte : une coupe de scène commune par hasard ne doit pas élargir le logo
  const { x, y, qui } = notees.filter((p) => p.qui.length === plus).sort((p, q) => (p.y - p.x) - (q.y - q.x))[0];
  const r = {};
  for (const e of qui) {
    const l = ici.get(e.episode);
    // Une image toutes les demi-secondes : la vraie coupe est quelque part avant. On rentre dans le logo, jamais dans l'histoire
    const [start, end] = [proche(l, x).t + 0.25, proche(l, y).t - 0.75];
    if (end - start < 2.5 || pris(e.episode).some((s) => s && start < s.end && s.start < end)) continue;
    r[e.episode] = { start, end, votes: qui.length, by: 'air' };
  }
  return r;
}

export function mesurerSaison(dossier) {
  const eps = Object.fromEntries(presents(dossier).map((n) => [n, charger(dossier, n)]));
  const numeros = Object.keys(eps).map(Number);
  const musiques = JSON.parse(fs.readFileSync(`${dossier}/themes.json`, 'utf8')).map((t) => ({ ...t, words: new Uint32Array(Uint8Array.from(atob(t.mots), (c) => c.charCodeAt(0)).buffer) }));
  const autour = (n) => [-1, 1, -2, 2].map((d) => eps[n + d]).filter(Boolean);
  const analyser = (n, known) => analyzeEpisode(eps[n], autour(n), { themes: musiques.filter((t) => coversEpisode(t.episodes, n)), known });
  const known = {};
  for (let tour = 0; tour < 4; tour++) for (const n of tour % 2 ? [...numeros].reverse() : numeros) known[n] = analyser(n, known);
  const a = (l, kind) => l.some((t) => t.kind === kind);
  const sortie = {};
  for (const n of numeros) {
    const ici = musiques.filter((t) => coversEpisode(t.episodes, n));
    sortie[n] = { duration: eps[n].duration, found: known[n], kinds: ['op', 'ed'].filter((k) => a(ici, k)), absent: ['op', 'ed'].filter((k) => a(musiques, k) && !a(ici, k)) };
  }
  const sans = numeros.filter((n) => !(sortie[n].found.eyecatch?.votes >= 2));
  if (sans.length >= 3) {
    for (const [n, c] of Object.entries(logosParAir(sans.map((k) => eps[k]), (k) => [sortie[k].found.op, sortie[k].found.ed]))) sortie[n].found = { ...sortie[n].found, eyecatch: c };
  }
  return sortie;
}

if (import.meta.main) {
  const [dossier, malId, option] = process.argv.slice(2);
  const sortie = mesurerSaison(dossier);
  const d = (s) => (s ? `${mn(s.start)}→${mn(s.end)}` : '—');
  for (const [n, { found: f }] of Object.entries(sortie)) console.log(`e${n} | op ${d(f.op)} | logo ${f.eyecatch?.votes >= 2 ? `${d(f.eyecatch)} (${f.eyecatch.votes} voix)` : '—'} | ed ${d(f.ed)}${f.ed?.overStory || f.ed?.pictured < 0.25 ? ' sur une scène' : ''}`);
  if (option !== '--sans-ecrire') {
    const la = new URL(`../../src/data/autres/${malId}.json`, import.meta.url);
    fs.mkdirSync(new URL('.', la), { recursive: true });
    fs.writeFileSync(la, `${JSON.stringify({ lang: dossier.split('/').pop(), episodes: sortie })}\n`);
  }
}
