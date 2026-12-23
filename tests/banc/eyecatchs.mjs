// Les eyecatchs trouvés par les images dans tout le corpus, face aux fiches des bases. Avec --planches, une bande
// d'images par épisode (2 s avant, 2 s après) pour juger à l'œil.
//   node tests/banc/eyecatchs.mjs données/ [filtre] [--planches dossier]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { charger, presents } from './corpus.mjs';
import { analyzeEpisode } from '../../src/timestamps/episode-analysis.js';
import { fuseTimestamps } from '../../src/timestamps/fusion.js';
import { selectAnimeSkipEpisode } from '../../src/timestamps/sources.js';

const [donnees, filtre = '', option, planches] = process.argv.slice(2);
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

function fiche(dossier, n, duree) {
  const f = `${dossier}/${n}.bases.json`;
  if (!fs.existsSync(f)) return null;
  const { brut, descripteur: d } = JSON.parse(fs.readFileSync(f, 'utf8'));
  const s = `${donnees}/series/${d?.animeSkipShowId}.json`;
  const animeSkipEpisode = fs.existsSync(s)
    ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(s, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode })
    : null;
  return fuseTimestamps({ ...(brut || {}), animeSkipEpisode, actualDuration: duree, descriptor: d }).intermissions?.[0] || null;
}

const saisons = fs.readdirSync(donnees).flatMap((a) => (fs.statSync(`${donnees}/${a}`).isDirectory() ? fs.readdirSync(`${donnees}/${a}`).map((s) => `${a}/${s}/vostfr`) : []))
  .filter((s) => fs.existsSync(`${donnees}/${s}`) && s.includes(filtre));
if (planches) fs.mkdirSync(planches, { recursive: true });
for (const saison of saisons) {
  const dossier = `${donnees}/${saison}`;
  const eps = Object.fromEntries(presents(dossier).map((n) => [n, charger(dossier, n)]).filter(([, e]) => e.images));
  const autour = (n) => [-1, 1, -2, 2].map((d) => eps[Number(n) + d]).filter(Boolean);
  const known = Object.fromEntries(Object.keys(eps).map((n) => [n, { eyecatch: analyzeEpisode(eps[n], autour(n)).eyecatch }]));
  for (const n of Object.keys(eps)) {
    const e = analyzeEpisode(eps[n], autour(n), { known }).eyecatch;
    const b = fiche(dossier, n, eps[n].duration);
    const ecart = e && b ? ` écart ${(b.start - e.start).toFixed(1)} / ${(b.end - e.end).toFixed(1)}` : '';
    console.log(`${saison.replace('/vostfr', '')} e${n} | ${e ? `${mn(e.start)}→${mn(e.end)} (${(e.end - e.start).toFixed(1)} s, ${e.votes}/${autour(n).length} voisins, ${e.seen} images${e.votes > 1 ? '' : ', PAS SÛR'})` : 'rien'} | fiche ${b ? `${mn(b.start)}→${mn(b.end)}` : '—'}${ecart}`);
    if (e && option === '--planches') {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(Math.max(0, e.start - 2)), '-t', String(e.end - e.start + 4), '-i', `${dossier}/${n}.mp4`, '-vf', 'fps=1,scale=110:-1,tile=16x1', '-frames:v', '1', `${planches}/${saison.replaceAll('/', '_')}_${String(n).padStart(2, '0')}.png`]);
    }
  }
}
