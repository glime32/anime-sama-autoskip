// Ce que chaque version croyait d'un épisode, d'après les bases seules.
//   node tests/banc/versions.mjs données/my-hero-academia/saison2/vostfr 22,23 dossier-version…
import fs from 'node:fs';
import path from 'node:path';
import { installerFauxChrome } from './faux-chrome.mjs';

installerFauxChrome();
const [dossier, liste, ...versions] = process.argv.slice(2);
const donnees = dossier.split('/').slice(0, -3).join('/');
const mn = (s) => (s == null ? '?' : `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`);
const d = (s) => (s ? `${mn(s.start)}→${mn(s.end)}` : '—');

for (const ep of liste.split(',').map(Number)) {
  const { brut, descripteur: desc } = JSON.parse(fs.readFileSync(`${dossier}/${ep}.bases.json`, 'utf8'));
  console.log(`e${ep} IntroDB opening ${brut?.introDb?.intro ? `${mn(brut.introDb.intro.start_sec)}→${mn(brut.introDb.intro.end_sec)} (${brut.introDb.intro.submission_count} avis)` : '—'} ending ${brut?.introDb?.outro ? `${mn(brut.introDb.outro.start_sec)}→${mn(brut.introDb.outro.end_sec)} (${brut.introDb.outro.submission_count} avis)` : '—'} scène ${brut?.introDb?.post_credits ? `${mn(brut.introDb.post_credits.start_sec)}→${mn(brut.introDb.post_credits.end_sec)}` : '—'}`);
  console.log(`    AniSkip ${(brut?.aniSkip || []).map((x) => `${x.skipType} ${mn(x.interval.startTime)}→${mn(x.interval.endTime)} (durée ${Math.round(x.episodeLength)})`).join(', ') || '—'}`);
  const serie = `${donnees}/series/${desc?.animeSkipShowId}.json`;
  for (const v of versions) {
    const { selectAnimeSkipEpisode } = await import(path.resolve(v, 'src/timestamps/sources.js'));
    const { fuseTimestamps } = await import(path.resolve(v, 'src/timestamps/fusion.js'));
    const fiche = fs.existsSync(serie)
      ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(serie, 'utf8')), { season: desc.imdbSeason ?? desc.season, episode: desc.imdbEpisode ?? desc.episode, absoluteEpisode: desc.absoluteEpisode })
      : null;
    if (v === versions[0]) console.log(`    Anime-Skip ${fiche ? `S${fiche.season} n°${fiche.number} abs ${fiche.absoluteNumber} (${Math.round(fiche.baseDuration)} s) : ${fiche.timestamps.map((t) => `${mn(t.at)} ${t.type.name}`).join(', ')}` : '—'}`);
    for (const [nom, f] of [['', fiche], [' sans Anime-Skip', null]]) {
      const ts = fuseTimestamps({ ...brut, animeSkipEpisode: f, audioVerified: null, actualDuration: Number(process.env.DUREE) || 1430, descriptor: desc });
      console.log(`    ${path.basename(path.resolve(v))}${nom} : rés ${d(ts.recap)} op ${d(ts.opening)} après ${d(ts.postOpRecap)} milieu ${ts.intermissions.map(d).join(' ') || '—'} ed ${d(ts.ending)} (${ts.ending?.source}) scène ${d(ts.postCredits)} aperçu ${d(ts.preview)}`);
    }
  }
}
process.exit(0);
