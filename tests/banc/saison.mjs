// Les décisions de la version courante pour des épisodes du corpus, bases comprises.
import fs from 'node:fs';
import { charger, presents } from './corpus.mjs';
import { installerFauxChrome } from './faux-chrome.mjs';

installerFauxChrome();
const { selectAnimeSkipEpisode } = await import('../../src/timestamps/sources.js');
const { fuseTimestamps } = await import('../../src/timestamps/fusion.js');
const { pourLeBanc } = await import('../../src/timestamps/decision.js');

export const fiches = {};

// dossier : données/<série>/<saison>/<langue>
export async function deciderSaison(dossier, eps) {
  const donnees = dossier.split('/').slice(0, -3).join('/');
  const themes = `${dossier}/themes.json`;
  return pourLeBanc({
    eps, tous: presents(dossier), lire: (n) => charger(dossier, n), fuseTimestamps,
    themes: fs.existsSync(themes) ? JSON.parse(fs.readFileSync(themes, 'utf8')) : [],
    bases: (n) => {
      if (!fs.existsSync(`${dossier}/${n}.bases.json`)) return { brut: {}, d: null };
      const { brut, descripteur: d } = JSON.parse(fs.readFileSync(`${dossier}/${n}.bases.json`, 'utf8'));
      const f = `${donnees}/series/${d?.animeSkipShowId}.json`;
      const fiche = fs.existsSync(f)
        ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(f, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode })
        : null;
      fiches[n] = fiche;
      return { brut: { ...(brut || {}), animeSkipEpisode: fiche }, d };
    }
  });
}
