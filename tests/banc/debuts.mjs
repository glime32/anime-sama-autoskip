// Le premier épisode d'une saison, comparé à la fin de la saison d'avant : personne d'autre ne le fait, il n'a pas d'épisode
// d'avant dans la sienne (5x01, 28/12 : deux minutes de résumé jouées en entier). Range les morceaux prouvés, et l'étendue du
// résumé entier pour le bouton.
//   node tests/banc/debuts.mjs relevés/ données/my-hero-academia 5:41587 4:38408 [--ecrire]      saison:numéro, puis celle d'avant
import fs from 'node:fs';
import { charger } from './corpus.mjs';
import { episodeEntier, premier, saisonAvant } from './prouver.mjs';
import { seenSpan } from '../../src/timestamps/episode-analysis.js';

const [releves, corpus, ici, la, ecrire] = process.argv.slice(2);
const [[s, mal], [sa, mala]] = [ici, la].map((x) => x.split(':'));
const fichier = `src/data/${mal}.json`;
const saison = JSON.parse(fs.readFileSync(fichier, 'utf8'));
const avant = saisonAvant(`${releves}/s${sa}`, `src/data/${mala}.json`);
const { found } = saison.episodes[1];
const { cases, repeats, narration } = episodeEntier(`${releves}/s${s}`, 1, saison.episodes, { avant });
const range = (l) => l.map((m) => {
  const o = premier({}, m.from, avant);
  return { ...m, from: o.ep > 0 ? o : { saison: Number(sa), ep: avant.dernier + o.ep, at: o.at } };
});
const garde = Object.fromEntries(Object.entries(repeats).filter(([, l]) => l.length).map(([z, l]) => [z, range(l)]));

const k = avant.saison[avant.dernier].found;
const p = charger(`${corpus}/saison${sa}/vostfr`, avant.dernier);
const ep = charger(`${corpus}/saison${s}/vostfr`, 1);
const vu = seenSpan(ep, [{ ep: p, skip: [k.op, k.ed, k.eyecatch].filter(Boolean), to: k.ed ? k.ed.end - 0.5 : p.duration - 35 }], 0, found.op ? found.op.start : 240);
// Au-delà du dernier morceau prouvé, le résumé dure tant que d'autres images du même épisode se suivent d'assez près
let fin = garde.start?.at(-1).end;
if (fin) for (const c of cases.start) if (c.t >= fin && c.t - fin <= 6 && c.image && c.ep === repeats.start.at(-1).from.ep) fin = c.t + 0.5;
const [de, a] = [Math.min(vu?.start ?? Infinity, garde.start?.[0].start ?? Infinity), Math.max(vu?.end ?? 0, fin ?? 0)];
const etendue = a ? { start: de, end: a, seen: Math.max(vu?.seen ?? 0, cases.start.filter((c) => c.image && c.t >= de && c.t < a).length / 2) } : null;

const mn = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
console.log(`${s}x01 : ${etendue ? `résumé ${mn(etendue.start)}→${mn(etendue.end)}, ${etendue.seen} s d'images déjà vues` : 'rien'}`);
if (narration) console.log(`   narration ${mn(narration.start)}→${mn(narration.end)}, ${narration.phrases} phrases déjà dites`);
for (const [z, l] of Object.entries(garde)) for (const m of l) console.log(`   ${z} ${mn(m.start)}→${mn(m.end)}  ${m.from.saison ?? s}x${m.from.ep} à ${mn(m.from.at)}  ${m.proof}`);
if (ecrire === '--ecrire') {
  if (etendue) found.recaps = { start: etendue, afterOp: null };
  if (narration) found.narration = narration;
  if (Object.keys(garde).length) found.repeats = garde;
  fs.writeFileSync(fichier, `${JSON.stringify(saison)}\n`);
}
