// Deux versions font-elles exactement les mêmes sauts dans les saisons livrées (src/data) ? À passer avant une sortie.
//   node tests/banc/comparer.mjs données/my-hero-academia ancienne-version nouvelle-version
// Chaque épisode est joué mesuré (résumés déjà vus, puis pas vus) et avec les bases seules, comme dans une autre langue.
import fs from 'node:fs';
import path from 'node:path';
import { installerFauxChrome } from './faux-chrome.mjs';

const [serie, ...dossiers] = process.argv.slice(2);
const REGLAGES = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };
const lire = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

installerFauxChrome();
const versions = [];
for (const v of dossiers) {
  const src = (f) => import(path.resolve(v, 'src', f));
  await src('content/passages.js');
  versions.push({
    buildPassages: globalThis.asPassages.buildPassages,
    data: path.resolve(v, 'src/data'),
    ...(await src('timestamps/sources.js')), ...(await src('timestamps/fusion.js')), ...(await src('timestamps/decision.js'))
  });
}

function jouer(v, malId, ep, { brut, d, fiches }) {
  const { found, duration } = lire(`${v.data}/${malId}.json`).episodes[ep];
  const animeSkipEpisode = v.selectAnimeSkipEpisode(fiches, { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode });
  const bases = () => v.fuseTimestamps({ ...brut, animeSkipEpisode, audioVerified: null, actualDuration: duration, descriptor: d });
  const passages = (ts) => v.buildPassages(ts, REGLAGES, { hasNext: true }).map(({ why, ...p }) => p);
  const mesure = (seen) => {
    const ts = v.decide({ found, base: bases(), duration });
    ts.repeats = ts.repeats?.map((r) => ({ ...r, seen }));
    return passages(ts);
  };
  return { fiche: animeSkipEpisode && Math.round(animeSkipEpisode.baseDuration - duration), 'mesuré, déjà vu': mesure(true), 'mesuré, pas vu': mesure(false), 'bases seules': passages(bases()) };
}

const court = (l) => l.map((p) => `${p.kind} ${p.start}→${p.stop} ${p.mode}`).join(', ') || 'rien';
const total = {};
let sauts = 0;
for (const saison of fs.readdirSync(serie).sort()) {
  const dossier = `${serie}/${saison}/vostfr`;
  const connus = fs.existsSync(dossier) ? fs.readdirSync(dossier).filter((f) => f.endsWith('.bases.json')) : [];
  if (!connus.length) continue;
  const { descripteur: modele } = lire(`${dossier}/${connus[0]}`);
  if (!versions.every((v) => fs.existsSync(`${v.data}/${modele.malId}.json`))) continue;
  const fiches = lire(`${serie}/../series/${modele.animeSkipShowId}.json`);
  const compte = { episodes: 0, fiches: 0, autresMontages: 0 };
  for (const ep of Object.keys(lire(`${versions[0].data}/${modele.malId}.json`).episodes).map(Number)) {
    // Pas de bases gardées pour cet épisode : la fiche Anime-Skip suffit, elle est rangée pour toute la série
    const f = `${dossier}/${ep}.bases.json`;
    const plus = ep - modele.episode;
    const decale = (n) => (n == null ? n : n + plus);
    const { brut, descripteur: d } = fs.existsSync(f) ? lire(f) : { brut: {}, descripteur: { ...modele, episode: ep, malEpisode: decale(modele.malEpisode), imdbEpisode: decale(modele.imdbEpisode), absoluteEpisode: decale(modele.absoluteEpisode) } };
    const [avant, apres] = versions.map((v) => jouer(v, modele.malId, ep, { brut, d, fiches }));
    compte.episodes++;
    if (avant.fiche != null) compte.fiches++;
    if (avant.fiche > 15) compte.autresMontages++;
    sauts += avant['mesuré, déjà vu'].filter((p) => p.mode === 'auto').length;
    for (const cas of Object.keys(avant).filter((c) => c !== 'fiche')) {
      total[cas] ??= 0;
      if (JSON.stringify(avant[cas]) === JSON.stringify(apres[cas])) continue;
      total[cas]++;
      console.log(`${saison} e${ep}, ${cas} (fiche ${avant.fiche} s)\n  avant ${court(avant[cas])}\n  après ${court(apres[cas])}`);
    }
  }
  console.log(`${saison} : ${compte.episodes} épisodes, ${compte.fiches} avec une fiche Anime-Skip, dont ${compte.autresMontages} d'un montage plus long de 15 s`);
}
console.log(`${sauts} sauts d'office comparés ; épisodes qui changent : ${Object.entries(total).map(([c, n]) => `${c} ${n}`).join(', ')}`);
process.exit(total['mesuré, déjà vu'] || total['mesuré, pas vu'] ? 1 : 0);
