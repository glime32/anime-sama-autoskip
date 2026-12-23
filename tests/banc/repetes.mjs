// Ce qui est vraiment répété au début d'un épisode et après son eyecatch, demi-seconde par demi-seconde : la même image ET
// le même son, au même moment l'un que l'autre, dans un des quatre épisodes d'avant. Le son est comparé onde contre onde :
// une voix posée par-dessus, ou un autre dialogue sur les mêmes images, et ce n'est plus une répétition (3x19).
//   node tests/banc/repetes.mjs données/my-hero-academia/saison3/vostfr [--mesures src/data/36456.json] [--json sortie.json] [--detail]
// Compare à ce que la règle d'avant (2.6.1) sautait : secondes neuves perdues, par épisode.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { charger, presents } from './corpus.mjs';
import { deciderSaison } from './saison.mjs';
import { IMG_SIZE } from '../../src/timestamps/episode-analysis.js';
import { fuseTimestamps } from '../../src/timestamps/fusion.js';
import { selectAnimeSkipEpisode } from '../../src/timestamps/sources.js';

const { FP_RATE } = globalThis.asFingerprint;
const args = process.argv.slice(2);
const option = (nom) => { const i = args.indexOf(nom); return i < 0 ? null : args.splice(i, 2)[1]; };
const mesures = option('--mesures');
const sortieJson = option('--json');
const part = Number(option('--part') ?? 0);
const parts = Number(option('--parts') ?? 1);
const detail = args.includes('--detail');
const [dossier] = args;
const PAS = 0.5;
const MIN = 4;
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const garde = new Map();
function episode(n) {
  if (!garde.has(n)) {
    const { images, duration } = charger(dossier, n);
    const brut = fs.readFileSync(`${dossier}/${n}.pcm`);
    const vues = Array.from({ length: Math.floor((images?.length || 0) / IMG_SIZE) }, (_, i) => {
      const v = Float32Array.from(images.subarray(i * IMG_SIZE, (i + 1) * IMG_SIZE));
      const m = v.reduce((a, b) => a + b, 0) / IMG_SIZE;
      const d = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0));
      return d < 72 ? null : v.map((x) => (x - m) / d);
    });
    garde.set(n, { n, duration, vues, son: new Int16Array(brut.buffer.slice(brut.byteOffset, brut.byteOffset + (brut.length & ~1))) });
    if (garde.size > 7) garde.delete(garde.keys().next().value);
  }
  return garde.get(n);
}
const pareil = (a, b) => { let s = 0; for (let k = 0; k < IMG_SIZE; k++) s += a[k] * b[k]; return s; };

// Ressemblance de deux ondes de même longueur, de -1 à 1 ; null si l'une des deux est silencieuse, 1 si les deux le sont
function onde(x, i, y, j, long, saut = 1) {
  let [xx, yy, xy] = [0, 0, 0];
  for (let k = 0; k < long; k += saut) { const a = x[i + k] || 0; const b = y[j + k] || 0; xx += a * a; yy += b * b; xy += a * b; }
  const n = long / saut;
  const [cx, cy] = [Math.sqrt(xx / n) < 25, Math.sqrt(yy / n) < 25];
  if (cx || cy) return cx && cy ? 1 : 0;
  return xy / Math.sqrt(xx * yy);
}

// Les endroits d'un autre épisode qui montrent les mêmes images, avec le calage du son au dix-millième de seconde
function sources(ep, autre, de, a) {
  const voix = new Map();
  for (let i = Math.floor(de * 2); i < a * 2; i++) {
    if (!ep.vues[i]) continue;
    for (let j = 0; j < autre.vues.length; j++) {
      if (autre.vues[j] && (autre !== ep || j < i - 4) && pareil(ep.vues[i], autre.vues[j]) >= 0.975) {
        if (!voix.has(j - i)) voix.set(j - i, []);
        voix.get(j - i).push(i);
      }
    }
  }
  const vus = [];
  const trouve = [];
  for (const [d, l] of [...voix].sort((x, y) => y[1].length - x[1].length)) {
    if (l.length < 4 || vus.some((x) => Math.abs(x - d) <= 1)) continue;
    vus.push(d);
    // Chaque plan rejoué peut être recoupé : on cale morceau par morceau
    for (let g = 0; g < l.length;) {
      let h = g;
      while (h + 1 < l.length && l[h + 1] - l[h] <= 6) h++;
      const [i0, i1] = [l[g], l[h]];
      g = h + 1;
      if (i1 - i0 < 3) continue;
      let mieux = { c: 0 };
      for (const f of [0.2, 0.5, 0.8]) {
        const t = Math.round((i0 + (i1 - i0) * f) / 2 * FP_RATE);
        const long = Math.round(1.5 * FP_RATE);
        const [x, y] = [ep.son, autre.son];
        let grossier = { c: 0, lag: 0 };
        for (let lag = Math.round((d / 2 - 0.7) * FP_RATE); lag <= (d / 2 + 0.7) * FP_RATE; lag += 2) {
          const c = onde(x, t, y, t + lag, long, 7) ?? 0;
          if (c > grossier.c) grossier = { c, lag };
        }
        for (let lag = grossier.lag - 3; lag <= grossier.lag + 3; lag++) { const c = onde(x, t, y, t + lag, long); if (c > mieux.c) mieux = { c, lag }; }
      }
      if (mieux.c >= 0.6) trouve.push({ autre, lag: mieux.lag, de: i0 / 2 - 3, a: i1 / 2 + 3 });
    }
  }
  return trouve;
}

// Pour chaque demi-seconde : la meilleure preuve
function preuves(ep, autres, de, a) {
  const l = autres.flatMap((o) => sources(ep, o, de, a));
  const cases = [];
  const long = Math.round(PAS * FP_RATE);
  for (let t = Math.ceil(de * 2) / 2; t + PAS <= a + 0.01; t += PAS) {
    let mieux = { son: -1, image: 0, autre: null };
    for (const s of l) {
      if (t < s.de || t > s.a) continue;
      const i = Math.round(t * FP_RATE);
      let son = -1;
      for (const k of [-1, 0, 1]) son = Math.max(son, onde(ep.son, i, s.autre.son, i + s.lag + k, long));
      const f = Math.round(t * 2);
      const g = Math.round((t + s.lag / FP_RATE) * 2);
      const v = ep.vues[f];
      let image = 0;
      for (const k of [-1, 0, 1]) { const w = s.autre.vues[g + k]; image = Math.max(image, v && w ? pareil(v, w) : !v && !w ? 1 : 0); }
      if (Math.min(son, 0.9) + image > Math.min(mieux.son, 0.9) + mieux.image) mieux = { son, image, autre: s.autre.n, la: t + s.lag / FP_RATE };
    }
    cases.push({ t, ...mieux, sur: mieux.son >= 0.85 && mieux.image >= 0.9 });
  }
  return cases;
}

function morceaux(cases) {
  // Une demi-seconde seule, à peine sous la barre entre deux sûres du même endroit, n'est pas un trou
  const ok = cases.map((c, i) => c.sur || (cases[i - 1]?.sur && cases[i + 1]?.sur && c.autre === cases[i - 1].autre && c.son >= 0.6 && c.image >= 0.9));
  const l = [];
  for (let i = 0; i < cases.length; i++) {
    if (!ok[i]) continue;
    let j = i;
    while (ok[j + 1] && cases[j + 1].t - cases[j].t < 0.6) j++;
    const s = { start: cases[i].t, end: cases[j].t + PAS, from: { ep: cases[i].autre, at: Math.round(cases[i].la * 10) / 10 } };
    if (s.end - s.start >= MIN) l.push(s);
    i = j;
  }
  return l;
}

const donnees = mesures ? JSON.parse(fs.readFileSync(mesures, 'utf8')).episodes : null;
const tous = presents(dossier);
const avant = await deciderSaison(dossier, tous);
// Ce que donnaient les bases en ligne, sans aucune écoute : toutes les saisons pas encore mesurées
function basesSeules(n, duree) {
  const f = `${dossier}/${n}.bases.json`;
  if (!fs.existsSync(f)) return null;
  const { brut, descripteur: d } = JSON.parse(fs.readFileSync(f, 'utf8'));
  const serie = `${dossier.split('/').slice(0, -3).join('/')}/series/${d?.animeSkipShowId}.json`;
  const animeSkipEpisode = fs.existsSync(serie) ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(serie, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode }) : null;
  return fuseTimestamps({ ...(brut || {}), animeSkipEpisode, actualDuration: duree, descriptor: d });
}
const intervalles = (ts) => (ts ? [
  ts.recap && [ts.recap.start, ts.recap.mergesIntoOp && ts.opening ? ts.opening.start : ts.recap.end], ts.postOpRecap && [ts.postOpRecap.start, ts.postOpRecap.end],
  ts.intermissions?.[0]?.recapEnd && [ts.intermissions[0].end, ts.intermissions[0].recapEnd]
].filter(Boolean) : []);
const bilanBases = { n: 0, perdus: 0, s: 0 };
const resultat = {};
let [perdus, neufTotal, sautes] = [0, 0, 0];
for (const n of tous.filter((_, i) => i % parts === part)) {
  const ep = episode(n);
  const f = donnees?.[n]?.found;
  const ts = avant[n];
  const op = f?.op || ts.opening;
  const autres = [n - 1, n - 2, n - 3, n - 4].filter((x) => tous.includes(x)).map(episode);
  const zones = [[0, op && op.start < 420 ? op.start : 240], ...(op ? [[op.end, op.end + 240]] : [])];
  const cases = zones.flatMap(([a, b]) => preuves(ep, autres, a, b));
  const oeil = f?.eyecatch || ts.intermissions[0];
  const rejoue = oeil ? preuves(ep, [ep], oeil.end, oeil.end + 40) : [];
  resultat[n] = { start: morceaux(cases.filter((c) => c.t < zones[0][1])), afterOp: op ? morceaux(cases.filter((c) => c.t >= op.end - 0.01)) : [], replay: morceaux(rejoue) };
  // Ce que la règle d'avant sautait
  const anciens = intervalles(ts);
  const dedans = [...cases, ...rejoue].filter((c) => anciens.some(([a, b]) => c.t >= a - 0.25 && c.t + PAS <= b + 0.25));
  const sur = [...resultat[n].start, ...resultat[n].afterOp, ...resultat[n].replay];
  const neuves = dedans.filter((c) => !sur.some((s) => c.t >= s.start && c.t < s.end));
  const autreSon = neuves.filter((c) => c.image >= 0.9 && c.son < 0.85).length * PAS;
  const secondes = neuves.length * PAS;
  const parBases = intervalles(basesSeules(n, ep.duration));
  if (parBases.length) {
    const l = [...cases, ...rejoue].filter((c) => parBases.some(([a, b]) => c.t >= a - 0.25 && c.t + PAS <= b + 0.25) && !sur.some((s) => c.t >= s.start && c.t < s.end));
    bilanBases.n++;
    bilanBases.s += l.length * PAS;
    if (l.length * PAS >= 2) bilanBases.perdus++;
  }
  if (anciens.length) sautes++;
  if (secondes >= 2) perdus++;
  neufTotal += secondes;
  if (anciens.length || sur.length || detail) {
    console.log(`e${n} | avant : ${anciens.map(([a, b]) => `${mn(a)}→${mn(b)}`).join(', ') || 'rien'} | pas prouvé ${secondes} s, dont ${autreSon} s de mêmes images avec un autre son | répété : ${sur.map((s) => `${mn(s.start)}→${mn(s.end)} (${s.from.ep}, ${mn(s.from.at)})`).join(', ') || 'rien'}`);
    if (detail) for (const c of dedans) console.log(`   ${mn(c.t)} image ${c.image.toFixed(2)} son ${c.son.toFixed(2)} ${c.autre ?? ''} ${c.sur ? 'sûr' : ''}`);
  }
}
console.log(`BASES ${bilanBases.n} épisodes, ${bilanBases.perdus} avec au moins 2 s pas prouvées, ${bilanBases.s} s en tout`);
console.log(`BILAN ${sautes} épisodes avec un résumé sauté avant ; ${perdus} où au moins 2 s n'étaient pas prouvées ; ${neufTotal} s en tout`);
if (sortieJson) fs.writeFileSync(sortieJson, JSON.stringify(resultat));
void execFileSync;
process.exit(0);
