// Mesure une saison entière du corpus et la range dans l'extension (src/data/<numéro MAL>.json) : pour elle, rien à écouter
// sur son PC. Même analyse que la page cachée ; les bords des eyecatchs sont relus dans la vidéo, image par image.
//   node tests/banc/mesurer.mjs données/ liens.json my-hero-academia/saison3/vostfr 36456 [--sans-ecrire]
// Affiche, pour chaque épisode, l'écart entre la première image du carton et le départ du saut : avant (la fiche, comme
// jusqu'à la 2.5.2) et après.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { charger, presents } from './corpus.mjs';
import { lire, lirePlaylist } from './flux.mjs';
import { createDemuxer } from '../../src/listen/demux.js';
import { analyzeEpisode, IMG_SIZE, NEAR_CUT, sharpEdge } from '../../src/timestamps/episode-analysis.js';
import { fuseTimestamps } from '../../src/timestamps/fusion.js';
import { selectAnimeSkipEpisode } from '../../src/timestamps/sources.js';
import { coversEpisode } from '../../src/timestamps/themes.js';

const [donnees, liens, serie, malId, option] = process.argv.slice(2);
const dossier = `${donnees}/${serie}`;
const adresses = JSON.parse(fs.readFileSync(liens, 'utf8'))[serie].episodes;
const musiques = JSON.parse(fs.readFileSync(`${dossier}/themes.json`, 'utf8')).map((t) => ({ ...t, words: new Uint32Array(Uint8Array.from(atob(t.mots), (c) => c.charCodeAt(0)).buffer) }));
const eps = Object.fromEntries(presents(dossier).map((n) => [n, charger(dossier, n)]));
const numeros = Object.keys(eps).map(Number);
const autour = (n) => [-1, 1, -2, 2].map((d) => eps[n + d]).filter(Boolean);
const analyser = (n, known) => analyzeEpisode(eps[n], autour(n), { themes: musiques.filter((t) => coversEpisode(t.episodes, n)), known });
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

async function bords(n, carton) {
  const { segments, referer } = await lirePlaylist(adresses[n].Uqload);
  const premier = createDemuxer().push((await lire(segments[0].url, referer)).octets);
  const origine = Math.min(premier.audioPts ?? Infinity, premier.videoPts ?? Infinity);
  const trouve = {};
  for (const [cote, vers] of [['start', carton.start], ['end', carton.end]]) {
    const demux = createDemuxer();
    const images = [];
    for (const s of segments.filter((x) => x.debut < vers + NEAR_CUT + 1 && x.debut + x.duree > vers - NEAR_CUT - 4)) images.push(...demux.push((await lire(s.url, referer)).octets).video);
    images.push(...demux.flush());
    const utiles = images.slice(images.findIndex((u) => u.key));
    const temps = utiles.map((u) => u.pts - origine).sort((a, b) => a - b);
    const { stdout } = spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'h264', '-i', '-', '-vf', 'scale=16:9:flags=area,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { input: Buffer.concat(utiles.map((u) => u.data)), maxBuffer: 1 << 28 });
    const sauts = [];
    for (let i = 1; (i + 1) * IMG_SIZE <= stdout.length && i < temps.length; i++) {
      if (Math.abs(temps[i] - vers) > NEAR_CUT) continue;
      let gap = 0;
      for (let k = 0; k < IMG_SIZE; k++) gap += Math.abs(stdout[i * IMG_SIZE + k] - stdout[(i - 1) * IMG_SIZE + k]);
      sauts.push({ t: temps[i], gap: gap / IMG_SIZE });
    }
    trouve[cote] = sharpEdge(sauts, cote);
  }
  return trouve;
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
const signe = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}`;
await Promise.all([0, 1, 2, 3].map(async (part) => {
  for (const n of numeros.filter((_, i) => i % 4 === part)) {
    const found = analyser(n, known);
    const c = found.eyecatch;
    if (c?.votes >= 2) {
      const b = await bords(n, c).catch((e) => ({ erreur: e.message }));
      Object.assign(c, { start: b.start ?? c.start, end: b.end ?? c.end, sharp: Boolean(b.start && b.end) });
    }
    // Comme official.js : ce que l'oreille connaît pour cet épisode, et ce que la liste officielle dit qu'il n'a pas
    const ici = musiques.filter((t) => coversEpisode(t.episodes, n));
    const a = (l, kind) => l.some((t) => t.kind === kind);
    sortie[n] = { duration: eps[n].duration, found, kinds: ['op', 'ed'].filter((k) => a(ici, k)), absent: ['op', 'ed'].filter((k) => a(musiques, k) && !a(ici, k)) };
  }
}));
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
