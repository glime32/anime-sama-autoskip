// L'oreille seule, avec les musiques officielles et sans aucune base, comme en direct (morceaux de 10 s).
// Comparée aux passages relevés à l'œil (verite.json) et, à défaut, aux fiches Anime-Skip découpées à la main.
//   node tests/banc/oreille.mjs données/ [filtre] [--detail]        (themes.mjs d'abord)
import fs from 'node:fs';
import { charger, presents } from './corpus.mjs';
import { installerFauxChrome } from './faux-chrome.mjs';
import { coversEpisode } from '../../src/timestamps/themes.js';

installerFauxChrome();
const { locateOfficial } = await import('../../src/timestamps/audio-segments.js');
const { selectAnimeSkipEpisode } = await import('../../src/timestamps/sources.js');
const { fuseTimestamps } = await import('../../src/timestamps/fusion.js');
const { FP_FPS } = globalThis.asFingerprint;
const [D, filtre = ''] = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const detail = process.argv.includes('--detail');
const V = JSON.parse(fs.readFileSync(new URL('./verite.json', import.meta.url), 'utf8'));
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

function fiche(serie, ep, duree) {
  const f = `${D}/${serie}/${ep}.bases.json`;
  if (!fs.existsSync(f)) return {};
  const { descripteur: d } = JSON.parse(fs.readFileSync(f, 'utf8'));
  const s = `${D}/series/${d?.animeSkipShowId}.json`;
  if (!fs.existsSync(s)) return {};
  const animeSkipEpisode = selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(s, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode });
  const ts = animeSkipEpisode ? fuseTimestamps({ introDb: null, aniSkip: null, animeSkipEpisode, audioVerified: null, actualDuration: duree, descriptor: d }) : null;
  const p = (x) => (x && !x.overStory ? [x.start, x.end] : undefined);
  return ts?.meta.animeSkipVerified ? { op: p(ts.opening), ed: p(ts.ending) } : {};
}

const bilan = {};
const compter = (kind, quoi) => { ((bilan[kind] ??= {})[quoi] = (bilan[kind][quoi] || 0) + 1); };
const ecarts = { op: [], ed: [] };
for (const racine of fs.readdirSync(D, { recursive: true }).filter((x) => /\/themes\.json$/.test(x) && x.includes(filtre)).sort()) {
  const serie = racine.replace(/\/themes\.json$/, '');
  const themes = JSON.parse(fs.readFileSync(`${D}/${racine}`, 'utf8')).map((t) => { const o = Buffer.from(t.mots, 'base64'); return { ...t, words: new Uint32Array(o.buffer.slice(o.byteOffset, o.byteOffset + o.length)) }; });
  for (const ep of presents(`${D}/${serie}`)) {
    const a = charger(`${D}/${serie}`, ep);
    const siennes = themes.filter((t) => coversEpisode(t.episodes, ep));
    const trouve = {};
    const pas = Math.round(10 * FP_FPS);
    for (let i = 0; i < a.words.length; i += pas) {
      for (const s of locateOfficial(a.words, Math.max(0, i / FP_FPS - 14), (i + pas) / FP_FPS, siennes, a.duration)) trouve[s.kind] ??= s;
    }
    const oeil = V[serie]?.[ep];
    const vrai = oeil || fiche(serie, ep, a.duration);
    const dire = (k) => {
      const g = trouve[k];
      const t = vrai[k];
      let verdict = '';
      if (!siennes.some((x) => x.kind === k) && !g) { compter(k, 'pas de musique'); verdict = 'pas de musique officielle'; }
      else if (!g) { compter(k, t ? 'raté' : 'rien, sans vérité'); verdict = t ? 'RATÉ' : 'rien'; }
      else if (!t) { compter(k, 'trouvé, sans vérité'); }
      else {
        const [d, f] = [g.start - t[0], g.end - t[1]];
        const bon = Math.abs(d) < 5 && Math.abs(f) < 5;
        compter(k, bon ? 'juste' : 'écart');
        if (bon && oeil) ecarts[k].push(Math.abs(d), Math.abs(f));
        verdict = bon ? 'ok' : `ÉCART (vrai ${mn(t[0])}→${mn(t[1])}, ${oeil ? 'œil' : 'fiche'})`;
      }
      return `${k} ${g ? `${mn(g.start)}→${mn(g.end)} ${g.official} ${g.ber}` : '—'} ${verdict}`;
    };
    const ligne = `${serie.replace('/vostfr', '')} e${ep} | ${dire('op')} | ${dire('ed')}`;
    if (detail || /RATÉ|ÉCART|rien/.test(ligne)) console.log(ligne);
  }
}
for (const [k, v] of Object.entries(bilan)) console.log(k, JSON.stringify(v));
const med = (l) => { const s = [...l].sort((x, y) => x - y); return s.length ? s[s.length >> 1].toFixed(2) : '—'; };
console.log(`erreur médiane face à l'œil : opening ${med(ecarts.op)} s, ending ${med(ecarts.ed)} s`);
process.exit(0);
