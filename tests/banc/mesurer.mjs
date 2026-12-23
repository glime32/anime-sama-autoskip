// Mesure une saison entière du corpus et la range dans l'extension (src/data/<numéro MAL>.json) : pour elle, rien à écouter
// sur son PC. Même analyse que la page cachée ; les bords des eyecatchs sont relus dans la vidéo, image par image.
//   node tests/banc/mesurer.mjs données/ liens.json my-hero-academia/saison3/vostfr 36456 [--sans-ecrire] [--entiers=1,2]
// Affiche, pour chaque épisode, l'écart entre la première image du carton et le départ du saut : avant (la fiche, comme
// jusqu'à la 2.5.2) et après.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { charger, presents } from './corpus.mjs';
import { lire, lirePlaylist } from './flux.mjs';
import { createDemuxer } from '../../src/listen/demux.js';
import { analyzeEpisode, EYECATCH, IMG_SIZE, NEAR_CUT, sharpEdge } from '../../src/timestamps/episode-analysis.js';
import { fuseTimestamps } from '../../src/timestamps/fusion.js';
import { selectAnimeSkipEpisode } from '../../src/timestamps/sources.js';
import { coversEpisode } from '../../src/timestamps/themes.js';

const { findCommon, FP_FPS } = globalThis.asFingerprint;
const entiers = new Set((process.argv.find((x) => x.startsWith('--entiers=')) || '').slice(10).split(',').filter(Boolean).map(Number));
const [donnees, liens, serie, malId, option] = process.argv.slice(2).filter((x) => !x.startsWith('--entiers='));
const dossier = `${donnees}/${serie}`;
const adresses = JSON.parse(fs.readFileSync(liens, 'utf8'))[serie].episodes;
const musiques = JSON.parse(fs.readFileSync(`${dossier}/themes.json`, 'utf8')).map((t) => ({ ...t, words: new Uint32Array(Uint8Array.from(atob(t.mots), (c) => c.charCodeAt(0)).buffer) }));
const eps = Object.fromEntries(presents(dossier).map((n) => [n, charger(dossier, n)]));
const numeros = Object.keys(eps).map(Number);
const autour = (n) => [-1, 1, -2, 2].map((d) => eps[n + d]).filter(Boolean);
const analyser = (n, known) => analyzeEpisode(eps[n], autour(n), { themes: musiques.filter((t) => coversEpisode(t.episodes, n)), known });
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

const listes = new Map();
// Écart entre chaque image et la précédente, entre deux instants : une coupe franche dépasse 12
async function sautsEntre(n, de, a) {
  if (!listes.has(n)) {
    listes.set(n, lirePlaylist(adresses[n].Uqload || adresses[n].Vidmoly).then(async ({ segments, referer }) => {
      const premier = createDemuxer().push((await lire(segments[0].url, referer)).octets);
      return { segments, referer, origine: Math.min(premier.audioPts ?? Infinity, premier.videoPts ?? Infinity) };
    }));
  }
  const { segments, referer, origine } = await listes.get(n);
  const demux = createDemuxer();
  const images = [];
  for (const s of segments.filter((x) => x.debut < a + 1 && x.debut + x.duree > de - 4)) images.push(...demux.push((await lire(s.url, referer)).octets).video);
  images.push(...demux.flush());
  const utiles = images.slice(images.findIndex((u) => u.key));
  const temps = utiles.map((u) => u.pts - origine).sort((x, y) => x - y);
  const { stdout } = spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'h264', '-i', '-', '-vf', 'scale=16:9:flags=area,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { input: Buffer.concat(utiles.map((u) => u.data)), maxBuffer: 1 << 28 });
  const sauts = [];
  for (let i = 1; (i + 1) * IMG_SIZE <= stdout.length && i < temps.length; i++) {
    if (temps[i] < de || temps[i] > a) continue;
    let gap = 0;
    for (let k = 0; k < IMG_SIZE; k++) gap += Math.abs(stdout[i * IMG_SIZE + k] - stdout[(i - 1) * IMG_SIZE + k]);
    sauts.push({ t: temps[i], gap: gap / IMG_SIZE });
  }
  return sauts;
}

async function bords(n, carton) {
  const trouve = {};
  for (const [cote, vers] of [['start', carton.start], ['end', carton.end]]) {
    const sauts = await sautsEntre(n, vers - NEAR_CUT, vers + NEAR_CUT);
    trouve[cote] = sharpEdge(sauts, cote);
    trouve[`${cote}Sauts`] = sauts;
  }
  return trouve;
}

// Un carton redessiné à chaque épisode garde souvent son air (saison 7) : le même air court au milieu de plusieurs
// épisodes les cale l'un sur l'autre. Ses bords sont alors les deux coupes qui tombent au même endroit chez le plus
// d'épisodes : une coupe de la scène d'à côté ne se répète pas.
async function parAir(sans) {
  const zone = (n) => EYECATCH.zone.map((z) => Math.round(eps[n].duration * z * FP_FPS));
  const liens = [];
  for (const [i, a] of sans.entries()) {
    for (const b of sans.slice(i + 1)) {
      const [aFrom, aTo] = zone(a);
      const [bFrom, bTo] = zone(b);
      for (const r of findCommon(eps[a].words, eps[b].words, { minSec: 1.5, windowSec: 1.4, maxBer: 0.27, aFrom, aTo, bFrom, bTo })) liens.push({ a, b, ta: r.a / FP_FPS, tb: r.b / FP_FPS, ber: r.ber });
    }
  }
  // Pour chaque épisode, l'endroit que le plus d'autres partagent
  const lieu = {};
  for (const n of sans) {
    const ici = liens.flatMap((l) => (l.a === n ? [{ t: l.ta, autre: l.b }] : l.b === n ? [{ t: l.tb, autre: l.a }] : []));
    const mieux = ici.map(({ t }) => ({ t, voix: new Set(ici.filter((x) => Math.abs(x.t - t) < 9).map((x) => x.autre)).size })).sort((x, y) => y.voix - x.voix)[0];
    if (mieux?.voix >= Math.max(3, sans.length * 0.25)) lieu[n] = mieux;
  }
  const bons = liens.filter((l) => lieu[l.a] && lieu[l.b] && Math.abs(l.ta - lieu[l.a].t) < 9 && Math.abs(l.tb - lieu[l.b].t) < 9).sort((x, y) => x.ber - y.ber);
  if (!bons.length) return {};
  const cale = { [bons[0].a]: bons[0].ta };
  for (let plus = true; plus;) {
    plus = false;
    for (const l of bons) {
      if (cale[l.a] === undefined && cale[l.b] !== undefined) { cale[l.a] = cale[l.b] + l.ta - l.tb; plus = true; } else if (cale[l.b] === undefined && cale[l.a] !== undefined) { cale[l.b] = cale[l.a] + l.tb - l.ta; plus = true; }
    }
  }
  const calees = Object.keys(cale).map(Number);
  const sauts = {};
  await Promise.all(calees.map(async (n) => { sauts[n] = (await sautsEntre(n, cale[n] - 14, cale[n] + 14).catch(() => [])).map((j) => ({ ...j, d: j.t - cale[n] })); }));
  const franches = Object.fromEntries(calees.map((n) => [n, sauts[n].filter((j) => j.gap >= 12)]));
  const accord = (ds) => calees.filter((n) => ds.every((d) => franches[n].some((j) => Math.abs(j.d - d) < 0.12))).length;
  const paires = calees.flatMap((n) => franches[n].flatMap((x) => franches[n].filter((y) => y.d - x.d >= EYECATCH.min && y.d - x.d <= EYECATCH.max).map((y) => [x.d, y.d])))
    .map((p) => ({ p, voix: accord(p), long: p[1] - p[0] }));
  const plus = Math.max(0, ...paires.map((x) => x.voix));
  if (plus < 3) return {};
  // La paire la plus longue presque aussi partagée que la meilleure est le carton entier ; une coupe partagée au milieu,
  // sa charnière
  const { p: [debut, fin], voix } = paires.filter((x) => x.voix >= plus * 0.7).sort((x, y) => y.long - x.long || y.voix - x.voix)[0];
  const charniere = calees.flatMap((n) => franches[n].map((j) => j.d)).filter((d) => d > debut + 1.5 && d < fin - 1.5).map((d) => ({ d, voix: accord([debut, d, fin]) })).sort((x, y) => y.voix - x.voix)[0];
  const milieu = charniere?.voix >= voix * 0.7 ? charniere.d : null;
  console.log(`air commun : ${calees.length} épisodes sur ${sans.length}, carton de ${(fin - debut).toFixed(2)} s chez ${voix}${milieu === null ? '' : ', en deux moitiés'}`);

  // Un vrai bord s'écarte d'un dixième de seconde d'un épisode à l'autre (calage au son) : le milieu de tous fait foi
  const milieuDe = (d) => { const l = calees.flatMap((n) => franches[n].map((j) => j.d).filter((x) => Math.abs(x - d) < 0.15)).sort((x, y) => x - y); return l[l.length >> 1]; };

  // Une moitié peut être une scène (7x19 : 4 s avant le carton) : un vrai carton porte à chaque fois les mêmes pixels au
  // même endroit (le logo de la série), une demi-seconde avant sa fin
  const vue = (n, t) => {
    const { stdout } = spawnSync('ffmpeg', ['-loglevel', 'error', '-ss', String(Math.max(0, t)), '-i', `${dossier}/${n}.mp4`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 24 });
    return stdout.length === 128 * 72 * 3 ? stdout : null;
  };
  const finales = calees.map((n) => vue(n, cale[n] + milieuDe(fin) - 0.6)).filter(Boolean);
  const masque = [];
  for (let p = 0; p < 128 * 72; p++) {
    const mediane = [0, 1, 2].map((c) => finales.map((v) => v[p * 3 + c]).sort((x, y) => x - y)[finales.length >> 1]);
    const pareils = finales.filter((v) => [0, 1, 2].every((c) => Math.abs(v[p * 3 + c] - mediane[c]) < 45)).length;
    if (pareils >= finales.length * 0.85) masque.push([p, mediane]);
  }
  const porteLogo = (n, t) => {
    const v = vue(n, cale[n] + t - 0.6);
    return v ? masque.filter(([p, m]) => [0, 1, 2].every((c) => Math.abs(v[p * 3 + c] - m[c]) < 45)).length / masque.length : 0;
  };
  console.log(`logo commun : ${masque.length} points sur ${128 * 72}`);
  const bord = (n, d) => sauts[n].filter((j) => Math.abs(j.d - d) < 0.16).sort((x, y) => y.gap - x.gap)[0];
  const r = {};
  for (const n of calees) {
    const reperes = [debut, ...(milieu === null ? [] : [milieu]), fin].map(milieuDe);
    // Sans logo commun, une moitié n'est prise que jugée à l'œil : --entiers=1,2,3
    const parts = reperes.slice(1).map((y, i) => ({ x: reperes[i], y, logo: masque.length >= 40 ? porteLogo(n, y) : i === reperes.length - 2 || entiers.has(n) ? 1 : 0 }));
    const bonnes = parts.filter((x) => x.logo >= 0.7);
    const u = bonnes.length && bord(n, bonnes[0].x);
    const v = bonnes.length && bord(n, bonnes.at(-1).y);
    const dit = parts.map((x) => `${mn(cale[n] + x.x)}→${mn(cale[n] + x.y)} logo ${Math.round(x.logo * 100)} %`).join(', ');
    if (u?.gap >= 8 && v?.gap >= 8) {
      r[n] = { start: Math.round(u.t * 1000) / 1000, end: Math.round(v.t * 1000) / 1000, votes: lieu[n].voix, sharp: true, by: 'air' };
      if (bonnes.length < parts.length || u.gap < 12 || v.gap < 12) console.log(`e${n} : ${dit} ; gardé ${mn(r[n].start)}→${mn(r[n].end)}, bords ${u.gap.toFixed(0)} et ${v.gap.toFixed(0)}`);
    } else console.log(`e${n} : ${dit} ; pas pris, bords ${u ? u.gap.toFixed(1) : '—'} et ${v ? v.gap.toFixed(1) : '—'}`);
  }
  return r;
}

function fiche(n) {
  const f = `${dossier}/${n}.bases.json`;
  if (!fs.existsSync(f)) return null;
  const { brut, descripteur: d } = JSON.parse(fs.readFileSync(f, 'utf8'));
  const s = `${donnees}/series/${d?.animeSkipShowId}.json`;
  const animeSkipEpisode = fs.existsSync(s) ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(s, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode }) : null;
  return fuseTimestamps({ ...(brut || {}), animeSkipEpisode, actualDuration: eps[n].duration, descriptor: d }).intermissions?.[0] || null;
}

// Un carton confirmé chez l'un confirme ses voisins, de proche en proche
const known = {};
for (let tour = 0; tour < 4; tour++) for (const n of tour % 2 ? [...numeros].reverse() : numeros) known[n] = analyser(n, known);
const sortie = {};
const coupes = {};
const signe = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}`;
await Promise.all([0, 1, 2, 3].map(async (part) => {
  for (const n of numeros.filter((_, i) => i % 4 === part)) {
    const found = analyser(n, known);
    const c = found.eyecatch;
    if (c?.votes >= 2) {
      const b = await bords(n, c).catch((e) => ({ erreur: e.message }));
      Object.assign(c, { start: b.start ?? c.start, end: b.end ?? c.end, sharp: Boolean(b.start && b.end) });
      coupes[n] = b;
    }
    // Comme official.js : ce que l'oreille connaît pour cet épisode, et ce que la liste officielle dit qu'il n'a pas
    const ici = musiques.filter((t) => coversEpisode(t.episodes, n));
    const a = (l, kind) => l.some((t) => t.kind === kind);
    sortie[n] = { duration: eps[n].duration, found, kinds: ['op', 'ed'].filter((k) => a(ici, k)), absent: ['op', 'ed'].filter((k) => a(musiques, k) && !a(ici, k)) };
  }
}));
const sans = numeros.filter((n) => !(sortie[n].found.eyecatch?.votes >= 2));
if (sans.length >= 4) for (const [n, c] of Object.entries(await parAir(sans))) sortie[n].found.eyecatch = c;
// Un carton dure toujours pareil (8,01 s ou sa moitié). Plus court de quelques images : son animation d'entrée a été prise
// pour son début, et le logo se verrait (6x01, 6x13, 6x16). Le vrai bord est la coupe qui rend la bonne durée.
const cartons = numeros.map((n) => [n, sortie[n].found.eyecatch]).filter(([, c]) => c?.sharp);
const longueur = (c) => c.end - c.start;
const usuelles = cartons.map(([, c]) => longueur(c)).filter((l, _, t) => t.filter((x) => Math.abs(x - l) < 0.03).length >= Math.max(2, t.length * 0.1));
for (const [n, c] of cartons) {
  if (!coupes[n] || usuelles.some((l) => Math.abs(l - longueur(c)) < 0.06)) continue;
  const avant = longueur(c);
  const choix = usuelles.flatMap((l) => [
    ...coupes[n].startSauts.filter((j) => Math.abs(c.end - j.t - l) < 0.05).map((j) => ({ start: j.t, gap: j.gap })),
    ...coupes[n].endSauts.filter((j) => Math.abs(j.t - c.start - l) < 0.05).map((j) => ({ end: j.t, gap: j.gap }))
  ]).sort((a, b) => b.gap - a.gap)[0];
  if (choix?.gap >= 6) {
    delete choix.gap;
    for (const k of Object.keys(choix)) c[k] = Math.round(choix[k] * 1000) / 1000;
    console.log(`e${n} : carton de ${avant.toFixed(2)} s ramené à ${longueur(c).toFixed(2)} s`);
  } else console.log(`e${n} : carton de ${avant.toFixed(2)} s, à regarder à l'œil`);
}
for (const n of numeros) {
  const c = sortie[n].found.eyecatch;
  const f = fiche(n);
  console.log(`e${n} | ${c?.votes >= 2 ? `${mn(c.start)}→${mn(c.end)}${c.sharp ? '' : ' (à 0,5 s près)'}` : 'pas d’eyecatch sûr'} | départ avant : ${f && c ? `${signe(f.start - 0.15 - c.start)} s, arrivée ${signe(f.end - 1.5 - c.end)} s` : 'aucun saut'} | après : ${c?.votes >= 2 ? `${signe(-0.1)} s, arrivée ${signe(0.04)} s` : 'aucun saut'} | op ${sortie[n].found.op ? mn(sortie[n].found.op.start) : '—'} ed ${sortie[n].found.ed ? mn(sortie[n].found.ed.start) : '—'}`);
}
// Une bande d'images par eyecatch, 2 s de chaque côté, pour le juger à l'œil
if (option?.startsWith('--planches=')) {
  const la = option.slice(11);
  fs.mkdirSync(la, { recursive: true });
  for (const n of numeros) {
    const c = sortie[n].found.eyecatch;
    if (c?.votes >= 2) spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(c.start - 2), '-t', String(c.end - c.start + 4), '-i', `${dossier}/${n}.mp4`, '-vf', `fps=1,scale=110:-1,tile=16x1`, '-frames:v', '1', `${la}/${serie.replaceAll('/', '_')}_${String(n).padStart(2, '0')}.png`]);
  }
}
if (option !== '--sans-ecrire') {
  const la = new URL(`../../src/data/${malId}.json`, import.meta.url);
  fs.mkdirSync(new URL('.', la), { recursive: true });
  fs.writeFileSync(la, `${JSON.stringify({ lang: serie.split('/')[2], episodes: sortie })}\n`);
}
