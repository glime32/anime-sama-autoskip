// Analyse d'épisodes du corpus par le code de l'extension, face à leurs voisins (2 avant, 2 après).
//   node tests/banc/analyser.mjs données/serie/saison/vostfr [9,10]
import { charger, presents } from './corpus.mjs';
import { analyzeEpisode } from '../../src/timestamps/episode-analysis.js';

const [dossier, liste] = process.argv.slice(2);
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const d = (s) => (s ? `${mn(s.start)}→${mn(s.end)}` : '—');
const tous = presents(dossier);
const cache = new Map();
const lire = (n) => { if (!cache.has(n)) cache.set(n, charger(dossier, n)); return cache.get(n); };
const connus = {};
const voisins = (n) => tous.filter((x) => x !== n && Math.abs(x - n) <= 2).map(lire);
const demandes = liste ? liste.split(',').map(Number) : tous;
for (const n of new Set(demandes.flatMap((x) => [x - 1, x, x + 1]))) {
  if (!tous.includes(n)) continue;
  const r = analyzeEpisode(lire(n), voisins(n), {});
  connus[n] = { op: r.op, ed: r.ed, eyecatch: r.eyecatch, preview: r.preview };
}
for (const n of demandes) {
  const t = Date.now();
  const r = analyzeEpisode(lire(n), voisins(n), { known: connus });
  console.log(`e${n}`.padEnd(4), `rés ${d(r.recaps.start)} [${r.recaps.start?.seen ?? ''}] op ${d(r.op)} [${r.op?.votes ?? ''}] après ${d(r.recaps.afterOp)} [${r.recaps.afterOp?.seen ?? ''}] milieu ${d(r.eyecatch)} [${r.eyecatch?.votes ?? ''}] ed ${d(r.ed)} [${r.ed?.votes ?? ''}] aperçu ${d(r.preview)} ${r.preview?.by ?? ''} | ${Date.now() - t} ms`);
}
