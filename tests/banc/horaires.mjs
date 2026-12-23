// Ce que la version actuelle sauterait dans chaque épisode dont on a le son : bases, oreille et musiques officielles,
// dans l'ordre où on les regarderait.   node tests/banc/horaires.mjs données/ sortie.json [filtre]
import fs from 'node:fs';
import { charger, presents } from './corpus.mjs';
import { installerFauxChrome } from './faux-chrome.mjs';
import { coversEpisode } from '../../src/timestamps/themes.js';
import '../../src/content/passages.js';

installerFauxChrome();
const { selectAnimeSkipEpisode } = await import('../../src/timestamps/sources.js');
const { fuseTimestamps } = await import('../../src/timestamps/fusion.js');
const direct = await import('../../src/timestamps/audio-segments.js');
const { buildPassages, mergeHeard } = globalThis.asPassages;
const [D, sortie, filtre = ''] = process.argv.slice(2);
const reglages = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };
const FPS = globalThis.asFingerprint.FP_FPS;
const resultat = {};

for (const racine of fs.readdirSync(D, { recursive: true }).filter((x) => /\/themes\.json$/.test(x) && x.includes(filtre)).sort()) {
  const serie = racine.replace(/\/themes\.json$/, '');
  const themes = JSON.parse(fs.readFileSync(`${D}/${racine}`, 'utf8')).map((t) => { const o = Buffer.from(t.mots, 'base64'); return { ...t, words: new Uint32Array(o.buffer.slice(o.byteOffset, o.byteOffset + o.length)) }; });
  for (const ep of presents(`${D}/${serie}`)) {
    const a = charger(`${D}/${serie}`, ep);
    const f = `${D}/${serie}/${ep}.bases.json`;
    const { brut = {}, descripteur: d = null } = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
    const s = `${D}/series/${d?.animeSkipShowId}.json`;
    const animeSkipEpisode = fs.existsSync(s) ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(s, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode }) : null;
    const official = themes.filter((t) => coversEpisode(t.episodes, ep));
    const fondre = (audioVerified) => {
      const ts = fuseTimestamps({ introDb: null, aniSkip: null, ...(brut || {}), animeSkipEpisode, audioVerified, actualDuration: a.duration, descriptor: d });
      ts.meta.absentThemes = ['op', 'ed'].filter((k) => themes.some((t) => t.kind === k) && !official.some((t) => t.kind === k));
      return ts;
    };
    let ts = fondre(null);
    const kinds = [...await direct.seasonKinds(serie), ...official.map((t) => t.kind)];
    const garde = {};
    for (let i = 0; i < a.words.length; i += 160) {
      const r = await direct.noteAudio({ seasonKey: serie, episode: ep, startSec: i / FPS, words: [...a.words.subarray(i, i + 160)], duration: a.duration, official });
      // L'opening entendu fait refaire la fusion, comme dans l'extension
      for (const { kind, ...seg } of r.segs) {
        if (seg.official && !garde[kind]) { garde[kind] = { ...seg, source: 'audio', confidence: 0.98 }; if (kind === 'op') ts = fondre(garde); }
      }
      mergeHeard(ts, { ...r, segs: r.segs.filter((x) => (i + 160) / FPS - 30 <= x.start + 3) });
    }
    (resultat[serie] ??= {})[ep] = buildPassages(ts, reglages, { kinds, until: a.duration, hasNext: true })
      .map((p) => ({ kind: p.kind, start: Math.round(p.start * 10) / 10, stop: Math.round(p.stop * 10) / 10, mode: p.mode, doubt: p.doubt || undefined, scene: p.scene || undefined }));
    console.log(serie.replace('/vostfr', ''), `e${ep}`, resultat[serie][ep].map((p) => `${p.kind} ${p.start}→${p.stop}${p.mode === 'auto' ? '' : ` [${p.mode} ${p.doubt}]`}${p.scene ? ' +scène' : ''}`).join(', '));
  }
}
fs.writeFileSync(sortie, JSON.stringify(resultat));
process.exit(0);
