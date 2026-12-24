#!/usr/bin/env node
// Ce qu'il a vu, sauté et loupé, épisode par épisode, d'après le journal d'AutoSkip sur ce PC. Rien ne sort d'ici.
//   anime-vu            les 12 derniers épisodes, scènes neuves loupées en premier
//   anime-vu 3x18       un épisode, morceau par morceau
//   anime-vu --tout     tous les épisodes notés        --json    pour un programme
// Depuis la 2.6.6 les morceaux sont notés au dixième de seconde. Avant, ils sont déduits de ses gestes et de l'heure : entre
// deux lignes sans saut, la vidéo qui avance moins vite que l'horloge a été jouée. Le reste est « pas noté ».
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ANIME_CATALOG } from '../src/catalog/registry.js';

const SITE = 'https://anime-sama.tv/catalogue';
const EXACT = '2.6.6';
const args = process.argv.slice(2);
const dossier = process.env.AUTOSKIP_JOURNAL || path.join(os.homedir(), '.local/state/journaux/autoskip');
const mn = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const avant = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;

const lignes = fs.readdirSync(dossier).filter((f) => f.endsWith('.jsonl')).sort()
  .flatMap((f) => fs.readFileSync(path.join(dossier, f), 'utf8').split('\n'))
  .flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })
  .filter((l) => l.d?.serie && l.d.ep && !l.d.avance)
  .map((l) => ({ ...l, quand: Date.parse(l.t) }))
  .sort((a, b) => a.quand - b.quand);

// Un épisode préparé d'avance commence après ce qui aurait été sauté : ce début-là n'est noté nulle part ailleurs
const departs = new Map();
for (const { e, d } of lignes) {
  if (e === 'precharge_la_suite' && d.depart > 1 && !d.saison_suivante) departs.set(`${d.serie}:${d.suite}`, d.depart);
  if (e === 'suite_affichee' && d.depart !== undefined) departs.set(`${d.serie}:${d.ep}`, d.depart);
}

const mesures = new Map();
function mesure(serie, ep) {
  if (!mesures.has(serie)) {
    const f = new URL(`../src/data/${serie}.json`, import.meta.url);
    mesures.set(serie, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).episodes : {});
  }
  return mesures.get(serie)[ep] || null;
}

const nette = (l) => {
  const out = [];
  for (const [a, b] of l.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    const d = out.at(-1);
    if (d && a <= d[1] + 0.5) d[1] = Math.max(d[1], b); else out.push([a, b]);
  }
  return out;
};
const sans = (l, trous) => trous.reduce((r, [c, d]) => r.flatMap(([a, b]) => [[a, Math.min(b, c)], [Math.max(a, d), b]].filter(([x, y]) => y - x > 0.01)), l);
const commun = (l, [a, b]) => l.reduce((n, [c, d]) => n + Math.max(0, Math.min(b, d) - Math.max(a, c)), 0);
const total = (l) => l.reduce((n, [a, b]) => n + b - a, 0);

const NOMS = { opening: 'opening', ending: 'ending', intermission: 'eyecatch', recap: 'résumé', 'post-op-recap': 'résumé', replay: 'scène rejouée', preview: 'aperçu' };

function episode(l) {
  const { serie, saison, ep } = l[0].d;
  const m = mesure(serie, ep);
  const vus = [];
  const caches = [];
  const sauts = [];
  const pannes = [];
  let suite = null;
  let max = 0;
  let precedente = null;
  const debut = departs.get(`${serie}:${ep}`);
  if (debut) sauts.push({ a: 0, b: debut, par: 'autoskip', quoi: 'début de l’épisode' });
  for (const x of l) {
    const { e, d, v = '0' } = x;
    if (e === 'vu') (d.visible === false ? caches : vus).push([d.de, d.a]);
    if (e === 'saut_fait') sauts.push({ a: d.de, b: d.arrivee ?? d.vers, par: 'autoskip', quoi: [...new Set((d.passages || []).map((p) => NOMS[p] || p))].join(' et ') });
    if (e === 'geste' && d.vers > d.de) sauts.push({ a: d.de, b: d.vers, par: 'main' });
    if (e === 'saut_rate') pannes.push({ a: d.position ?? d.vers, quoi: 'le lecteur s’est arrêté pendant un saut' });
    if (e === 'panne' || e === 'erreur_video') pannes.push({ a: d.ou ?? d.t ?? 0, quoi: `panne du lecteur${d.http || d.code ? ` (code ${d.http || d.code})` : ''}` });
    if (e === 'suite_demandee' || e === 'passage_a_la_suite') suite = { raison: d.raison };
    // Le passage au suivant ne dit pas où il en était : le dernier repère que l'horloge lui laissait atteindre
    if (e === 'passage_a_la_suite' && precedente && avant(v, EXACT)) {
      const temps = (x.quand - precedente.quand) / 1000;
      const but = [m?.found.ed?.start, m?.found.preview?.start, m?.duration].filter((t) => t > precedente.apres && t - precedente.apres <= temps + 3).at(-1);
      if (but && temps - (but - precedente.apres) < 1800) vus.push([precedente.apres, but]);
    }
    if (!Number.isFinite(d.t)) continue;
    const saute = ['geste', 'saut_demande', 'saut_fait', 'saut_rate'].includes(e);
    const ici = { quand: x.quand, avant: saute ? d.de : d.t, apres: { geste: d.vers, saut_fait: d.arrivee ?? d.vers, saut_rate: d.position, saut_demande: d.de }[e] ?? d.t };
    if (precedente && avant(v, EXACT)) {
      const avance = ici.avant - precedente.apres;
      if (avance > 0 && avance <= (ici.quand - precedente.quand) / 1000 + 2) vus.push([precedente.apres, ici.avant]);
    }
    max = Math.max(max, ici.avant, ici.apres);
    precedente = ici;
  }
  const liste = l.filter((x) => x.e === 'passages' && x.d.liste !== 'aucun').at(-1)?.d.liste || '';
  const duree = m?.duration || Math.max(max, ...[...liste.matchAll(/→([\d.]+)/g)].map((x) => Number(x[1])));
  const f = m?.found;
  const sansInteret = nette(f
    ? [f.op, f.ed, f.eyecatch, f.preview && { start: f.preview.start, end: duree }, ...Object.values(f.repeats || {}).flat()].filter(Boolean).map((s) => [s.start - 0.5, s.end + 0.5])
    : [...liste.matchAll(/(opening|ending|intermission|preview) ([\d.]+)→([\d.]+)/g)].map(([, , a, b]) => [Number(a) - 0.5, Number(b) + 0.5]));
  const vu = nette(vus);
  // Un morceau d'une seconde ou deux sans raison est un trou de mesure, pas une scène
  const manques = sans([[0, duree]], vu).filter(([a, b]) => b - a > 1.5).map(([a, b]) => {
    const long = b - a;
    const par = (qui) => nette(sauts.filter((s) => s.par === qui).map((s) => [s.a, s.b]));
    const [auto, main] = [commun(par('autoskip'), [a, b]), commun(par('main'), [a, b])];
    const panne = pannes.find((p) => p.a > a - 3 && p.a < b);
    let raison = 'pas noté';
    if (commun(caches, [a, b]) > long / 2) raison = 'onglet caché';
    else if (auto >= long / 2) raison = `sauté par AutoSkip (${[...new Set(sauts.filter((s) => s.par === 'autoskip' && s.a < b && s.b > a).map((s) => s.quoi))].join(', ')})`;
    else if (main >= long / 2) raison = 'avancé à la main';
    else if (panne) raison = panne.quoi;
    else if (b >= duree - 1.5 && suite) raison = 'passé à l’épisode suivant';
    else if (b >= duree - 1.5 && l.at(-1).e !== 'vu' && !avant(l.at(-1).v || '0', EXACT)) raison = 'fermé avant la fin';
    const neuf = sans([[a, b]], sansInteret).filter(([x, y]) => y - x >= 2);
    return { a, b, raison, neuf };
  });
  return { serie, saison, ep, duree, quand: l.at(-1).quand, vu, manques, sansInteret, exact: l.some((x) => x.e === 'vu'), mesure: Boolean(m) };
}

const groupes = new Map();
for (const l of lignes) {
  const k = `${l.d.serie}:${l.d.ep}`;
  if (!groupes.has(k)) groupes.set(k, []);
  groupes.get(k).push(l);
}
let episodes = [...groupes.values()].map(episode).filter((e) => e.duree > 120 && total(e.vu) > 5).sort((a, b) => a.quand - b.quand);
const voulu = args.find((a) => /^(\d+x)?\d+$/.test(a));
if (voulu) {
  const [ep, saison] = voulu.split('x').map(Number).reverse();
  episodes = episodes.filter((e) => e.ep === ep && (!saison || e.saison === saison));
} else if (!args.includes('--tout')) episodes = episodes.slice(-12);

function serieDe(malId) {
  for (const a of Object.values(ANIME_CATALOG)) for (const [n, s] of Object.entries(a.seasons || {})) if (s.malId === malId) return { titre: a.title, chemin: `${a.id}/saison${n}` };
  return { titre: `série ${malId}`, chemin: null };
}
const lien = (e, t) => {
  const { chemin } = serieDe(e.serie);
  return chemin ? `${SITE}/${chemin}/vostfr/#lien=${Math.max(0, Math.floor(t) - 2)},Episode%20${e.ep}` : '';
};
// Ce qu'il a choisi de passer vient après ce qu'il a perdu sans le vouloir
const loupes = episodes.flatMap((e) => e.manques.filter((m) => m.raison !== 'pas noté').flatMap((m) => m.neuf.map(([a, b]) => ({ e, a, b, raison: m.raison, voulu: ['avancé à la main', 'passé à l’épisode suivant', 'fermé avant la fin'].includes(m.raison) }))))
  // Six appuis sur la flèche à la suite ne font qu'une avance
  .reduce((l, x) => {
    const d = l.at(-1);
    if (d && d.e === x.e && d.raison === x.raison && x.a - d.b < 4) d.b = x.b; else l.push({ ...x });
    return l;
  }, [])
  .sort((x, y) => x.voulu - y.voulu || y.b - y.a - (x.b - x.a));

if (args.includes('--json')) {
  console.log(JSON.stringify(episodes.map((e) => ({ ...e, titre: serieDe(e.serie).titre }))));
  process.exit(0);
}

const peindre = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (n, s) => (peindre ? `\x1b[38;5;${n}m${s}\x1b[0m` : s);
const [VERT, ROUGE, JAUNE, GRIS, SOMBRE] = [78, 203, 221, 245, 239];
const couleur = (m) => (!m.neuf.length ? GRIS : m.raison === 'pas noté' ? SOMBRE : m.raison === 'avancé à la main' ? JAUNE : ROUGE);

function barre(e, large = 60) {
  let s = '';
  for (let i = 0; i < large; i++) {
    const [a, b] = [(i / large) * e.duree, ((i + 1) / large) * e.duree];
    const pris = (l) => commun(l, [a, b]) / (b - a);
    const m = e.manques.find((x) => x.neuf.length && x.raison !== 'pas noté' && commun(x.neuf, [a, b]) > 0);
    if (m) s += c(couleur(m), '▓');
    else if (pris(e.vu) >= 0.5) s += c(VERT, '█');
    else if (pris(e.sansInteret) >= 0.3) s += c(GRIS, '▒');
    else s += c(SOMBRE, '·');
  }
  return s;
}

if (loupes.length) {
  console.log(c(ROUGE, 'Scènes neuves loupées'));
  for (const x of loupes.slice(0, voulu || args.includes('--tout') ? 99 : 15)) {
    console.log(`  ${`${x.e.saison}x${String(x.e.ep).padStart(2, '0')}`}  ${c(x.voulu ? JAUNE : ROUGE, `${mn(x.a)} → ${mn(x.b)}`.padEnd(15))} ${`${Math.round(x.b - x.a)} s`.padStart(6)}  ${x.raison}\n         ${c(GRIS, lien(x.e, x.a))}`);
  }
  console.log('');
} else if (episodes.length) console.log(c(VERT, 'Aucune scène neuve loupée.\n'));

let serie = null;
for (const e of episodes) {
  if (serie !== `${e.serie}`) console.log(`${serieDe(e.serie).titre}, saison ${e.saison}`);
  serie = `${e.serie}`;
  const neuf = (f) => e.manques.filter(f).reduce((n, m) => n + total(m.neuf), 0);
  const flou = neuf((m) => m.raison === 'pas noté');
  const perdu = neuf((m) => m.raison !== 'pas noté');
  console.log(`  ${String(e.ep).padStart(2)}  ${barre(e)}  vu ${mn(total(e.vu))}, sauté ${mn(e.manques.reduce((n, m) => n + m.b - m.a - total(m.neuf), 0))}, ${c(perdu ? ROUGE : GRIS, `loupé ${mn(perdu)}`)}${flou > 2 ? c(SOMBRE, `, pas noté ${mn(flou)}`) : ''}`);
  if (voulu) {
    const tout = [...e.vu.map(([a, b]) => ({ a, b, vu: true })), ...e.manques].sort((x, y) => x.a - y.a);
    for (const m of tout) console.log(`      ${c(m.vu ? VERT : couleur(m), `${mn(m.a)} → ${mn(m.b)}`.padEnd(15))} ${m.vu ? 'vu' : m.raison}${m.neuf?.length && m.raison !== 'pas noté' ? `, scène neuve ${m.neuf.map(([a, b]) => `${mn(a)} → ${mn(b)}`).join(', ')}` : ''}`);
  }
}
if (!episodes.length) console.log('Aucun épisode noté.');
else console.log(`\n${c(VERT, '█ vu')}  ${c(GRIS, '▒ sauté, rien à voir')}  ${c(ROUGE, '▓ loupé')}  ${c(JAUNE, '▓ avancé à la main')}  ${c(SOMBRE, '· pas noté')}`);
if (episodes.some((e) => !e.exact)) console.log(c(GRIS, `Avant la ${EXACT}, déduit de tes gestes et de l'heure : à quelques secondes près.`));
