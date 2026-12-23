// Ce qui se passera, épisode par épisode, avec les bases seules : saut d'office, bouton, ou rien.
// Ne dit pas si c'est juste (voir noter.mjs), seulement ce qui est couvert.
//   node tests/banc/couverture.mjs données/ [filtre] [--detail]
import fs from 'node:fs';
import { installerFauxChrome } from './faux-chrome.mjs';
import '../../src/content/passages.js';

installerFauxChrome();
const { selectAnimeSkipEpisode } = await import('../../src/timestamps/sources.js');
const { fuseTimestamps } = await import('../../src/timestamps/fusion.js');
const [donnees, filtre = ''] = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const detail = process.argv.includes('--detail');
const reglages = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };

for (const anime of fs.readdirSync(donnees).filter((d) => d !== 'series').sort()) {
  for (const saison of fs.readdirSync(`${donnees}/${anime}`).sort()) {
    const nom = `${anime}/${saison}`;
    if (!nom.includes(filtre)) continue;
    const c = { n: 0, verifie: 0, opening: {}, ending: {}, eyecatch: 0 };
    for (const langue of fs.readdirSync(`${donnees}/${nom}`)) {
      const dossier = `${donnees}/${nom}/${langue}`;
      for (const f of fs.readdirSync(dossier).filter((x) => x.endsWith('.bases.json')).sort((a, b) => parseInt(a) - parseInt(b))) {
        const { brut, descripteur: d } = JSON.parse(fs.readFileSync(`${dossier}/${f}`, 'utf8'));
        const s = `${donnees}/series/${d?.animeSkipShowId}.json`;
        const fiche = fs.existsSync(s) ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(s, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode }) : null;
        const duree = brut?.aniSkip?.[0]?.episodeLength || 1430;
        const ts = fuseTimestamps({ ...(brut || {}), animeSkipEpisode: fiche, audioVerified: null, actualDuration: duree, descriptor: d });
        const l = globalThis.asPassages.buildPassages(ts, reglages, {});
        c.n++;
        if (ts.meta.animeSkipVerified) c.verifie++;
        if (l.some((p) => p.kind === 'intermission')) c.eyecatch++;
        for (const k of ['opening', 'ending']) {
          const p = l.find((x) => x.kind === k);
          const quoi = !p ? 'rien' : p.mode === 'auto' ? 'saut' : 'bouton';
          c[k][quoi] = (c[k][quoi] || 0) + 1;
        }
        if (detail) console.log(`  ${nom} e${parseInt(f)} ${l.map((p) => `${p.kind} ${Math.round(p.start)}→${Math.round(p.stop)}${p.mode === 'auto' ? '' : ` [bouton, ${p.doubt}]`}`).join(', ')}`);
      }
    }
    const t = (o) => ['saut', 'bouton', 'rien'].filter((k) => o[k]).map((k) => `${o[k]} ${k}`).join(', ');
    if (c.n) console.log(`${nom.padEnd(46)} ${String(c.n).padStart(3)} ép., fiche découpée à la main ${c.verifie} | opening ${t(c.opening)} | ending ${t(c.ending)} | eyecatch ${c.eyecatch}`);
  }
}
process.exit(0);
