// Ce que les bases en ligne disent de chaque épisode, par le vrai service worker de l'extension.
//   node tests/banc/bases.mjs liens.json données/ [filtre]
// Écrit données/<série>/<ep>.bases.json (réponses brutes) et données/series/<id>.json (toute la série sur Anime-Skip),
// pour rejouer hors ligne n'importe quelle version de l'extension.
import fs from 'node:fs';
import { installerFauxChrome } from './faux-chrome.mjs';
import { STORAGE_KEYS } from '../../src/shared/constants.js';

const { envoyer, disque } = installerFauxChrome();
await import('../../src/background/service-worker.js');
const [liens, dossier, filtre = ''] = process.argv.slice(2);

for (const [cle, s] of Object.entries(JSON.parse(fs.readFileSync(liens, 'utf8')))) {
  if (!cle.includes(filtre)) continue;
  for (const ep of Object.keys(s.episodes).map(Number)) {
    const sortie = `${dossier}/${cle}/${ep}.bases.json`;
    if (fs.existsSync(sortie)) continue;
    let r;
    for (let essai = 0; essai < 12; essai++) {
      r = await envoyer({ type: 'AS_FETCH_TIMESTAMPS', payload: { pathname: `/catalogue/${cle}/`, title: s.titre, episodeIndex: ep - 1, episodeLabel: `Episode ${ep}`, totalEpisodes: s.total } });
      if (!r?.partial) break;
      await new Promise((f) => setTimeout(f, 4000));
    }
    const d = r?.descriptor;
    const brut = disque[STORAGE_KEYS.TIMESTAMP_CACHE]?.[`${d?.seasonKey}:e${d?.episode}`]?.data || null;
    fs.mkdirSync(`${dossier}/${cle}`, { recursive: true });
    fs.writeFileSync(sortie, JSON.stringify({ titre: s.titre, descripteur: d, incomplet: Boolean(r?.partial), brut }));
    const serie = disque[`as_show:${d?.animeSkipShowId}`]?.episodes;
    if (serie) {
      fs.mkdirSync(`${dossier}/series`, { recursive: true });
      fs.writeFileSync(`${dossier}/series/${d.animeSkipShowId}.json`, JSON.stringify(serie));
    }
    console.log(cle, ep, r?.partial ? 'INCOMPLET' : '', '|', d?.malId, d?.imdbId, '|',
      brut ? ['introDb', 'aniSkip', 'animeSkipEpisode'].filter((k) => brut[k]).join(' + ') : 'aucune base');
  }
}
process.exit(0);
