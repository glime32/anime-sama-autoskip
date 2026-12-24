// Note une version de l'extension contre la vérité : que saute-t-elle, qu'oublie-t-elle, coupe-t-elle de l'histoire ?
//   node tests/banc/noter.mjs données/ dossier-de-la-version [filtre] [--detail] [--sans-avance] [--bases-seules] [--sans-anime-skip] [--mesures]
// --mesures : les saisons de src/data/autres, comme avec le réglage measuredOthers allumé
// Version 2.0 : bases seules. 2.1 : bases + écoute au fil de la lecture. Ensuite : analyse d'avance des épisodes.
import fs from 'node:fs';
import path from 'node:path';
import { charger, presents } from './corpus.mjs';
import { installerFauxChrome } from './faux-chrome.mjs';
import { coversEpisode } from '../../src/timestamps/themes.js';

const [donnees, version, ...suite] = process.argv.slice(2);
const detail = suite.includes('--detail');
const filtre = suite.find((x) => !x.startsWith('--')) || '';
const verite = JSON.parse(fs.readFileSync(new URL('./verite.json', import.meta.url), 'utf8'));
const src = (f) => path.resolve(version, 'src', f);
const TYPES = ['resume', 'op', 'apres', 'milieu', 'reprise', 'ed', 'apercu'];
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const { disque } = installerFauxChrome();
const { selectAnimeSkipEpisode } = await import(src('timestamps/sources.js'));
const { fuseTimestamps } = await import(src('timestamps/fusion.js'));
const direct = fs.existsSync(src('timestamps/audio-segments.js')) && !suite.includes('--bases-seules') ? await import(src('timestamps/audio-segments.js')) : null;
const avance = fs.existsSync(src('timestamps/decision.js')) && !suite.includes('--sans-avance') && !suite.includes('--bases-seules') ? await import(src('timestamps/decision.js')) : null;
// Depuis la 2.2, les sauts viennent de passages.js : on lui demande, au lieu de refaire ses règles
if (fs.existsSync(src('content/passages.js'))) await import(src('content/passages.js'));
const reglages = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };
const TYPE = { recap: 'resume', opening: 'op', 'post-op-recap': 'apres', intermission: 'milieu', replay: 'reprise', ending: 'ed', preview: 'apercu' };

function basesDe(serie, ep) {
  const f = `${donnees}/${serie}/${ep}.bases.json`;
  if (!fs.existsSync(f)) return { brut: {}, d: null };
  const { brut, descripteur: d } = JSON.parse(fs.readFileSync(f, 'utf8'));
  const s = `${donnees}/series/${d?.animeSkipShowId}.json`;
  const animeSkipEpisode = fs.existsSync(s)
    ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(s, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode })
    : brut?.animeSkipEpisode;
  return { brut: { ...(brut || {}), animeSkipEpisode: suite.includes('--sans-anime-skip') ? null : animeSkipEpisode, audioVerified: null }, d };
}

// Les sauts que ferait le lecteur avec ces horaires (mêmes règles que player-controller.js)
function sauts(ts, duree) {
  if (globalThis.asPassages) {
    return globalThis.asPassages.buildPassages(ts, reglages, { ...ts.oreille, hasNext: true }).filter((p) => p.mode === 'auto')
      .map((p) => ({ type: TYPE[p.kind], start: p.start, end: p.kind === 'ending' && !p.scene ? duree : p.stop }));
  }
  const l = [];
  const ajouter = (type, s, e) => { if (s != null && e != null && e - s > 1) l.push({ type, start: s, end: e }); };
  if (ts.recap) ajouter('resume', ts.recap.start, ts.recap.end);
  // 2.1 : deux bases contraires et une oreille qui n'a rien reconnu
  const douteux = ts.oreille?.kinds.includes('op') && ts.meta.opConflictCandidates?.length && ts.opening?.source !== 'audio';
  if (ts.opening && !douteux) ajouter('op', ts.opening.start, ts.opening.end);
  if (ts.postOpRecap) ajouter('apres', ts.postOpRecap.start, ts.postOpRecap.end);
  for (const m of ts.intermissions || []) { ajouter('milieu', m.start, m.end); if (m.recapEnd) ajouter('reprise', m.end, m.recapEnd); }
  if (ts.ending) {
    if (ts.postCredits) ajouter('ed', ts.ending.start, ts.postCredits.start);
    else ajouter('ed', ts.ending.start, duree);
  }
  if (ts.preview && (!ts.ending || ts.preview.start >= ts.ending.start)) ajouter('apercu', ts.preview.start, duree);
  return l;
}

// Musiques officielles de la saison (themes.mjs), pour les versions qui savent s'en servir
const listes = {};
function toutes(serie) {
  const f = `${donnees}/${serie}/themes.json`;
  return (listes[serie] ??= fs.existsSync(f) && direct?.locateOfficial && !suite.includes('--sans-musiques')
    ? JSON.parse(fs.readFileSync(f, 'utf8')).map((t) => { const o = Buffer.from(t.mots, 'base64'); return { ...t, words: new Uint32Array(o.buffer.slice(o.byteOffset, o.byteOffset + o.length)) }; })
    : []);
}
const musiques = (serie, ep) => toutes(serie).filter((t) => coversEpisode(t.episodes, ep));
const absents = (serie, ep) => ['op', 'ed'].filter((k) => toutes(serie).some((t) => t.kind === k) && !musiques(serie, ep).some((t) => t.kind === k));

async function versionDirecte(serie, eps) {
  const sortie = {};
  for (const ep of eps) {
    const a = charger(`${donnees}/${serie}`, ep);
    const { brut, d } = basesDe(serie, ep);
    const ts = fuseTimestamps({ ...brut, actualDuration: a.duration, descriptor: d });
    ts.oreille = { kinds: await direct.seasonKinds(serie), until: a.duration };
    const sur = (kind, s, c = 0.9) => (s && (s.confidence ?? 1) >= c && !s.estimated ? [{ kind, start: s.start, end: s.end }] : []);
    const trusted = [...sur('op', ts.opening), ...sur('ed', ts.ending), ...sur('intermission', ts.intermissions[0]), ...sur('preview', ts.preview)];
    const FPS = globalThis.asFingerprint.FP_FPS;
    const official = musiques(serie, ep);
    ts.oreille.kinds.push(...official.map((t) => t.kind));
    ts.meta.absentThemes = absents(serie, ep);
    for (let i = 0; i < a.words.length; i += 160) {
      const r = await direct.noteAudio({ seasonKey: serie, episode: ep, startSec: i / FPS, words: [...a.words.subarray(i, i + 160)], duration: a.duration, trusted, official });
      const su = (i + 160) / FPS - 30;
      if (globalThis.asPassages?.mergeHeard) {
        // Trop tard pour ce qui est déjà passé depuis plus de 3 s : le lecteur a 30 s d'avance
        globalThis.asPassages.mergeHeard(ts, { ...r, segs: r.segs.filter((s) => su <= s.start + 3) });
        continue;
      }
      for (const { kind, start, end } of r.segs) {
        if (su > start + 3) continue;
        const seg = { start, end, source: 'audio', confidence: 0.96 };
        const fixe = (s) => s && (s.confidence || 0) >= 0.95 && s.source !== 'audio';
        if (kind === 'op' && !fixe(ts.opening)) ts.opening = seg;
        if (kind === 'ed' && !fixe(ts.ending)) ts.ending = seg;
        if (kind === 'intermission' && !ts.intermissions.some((m) => m.source !== 'audio')) ts.intermissions = [seg];
        if (kind === 'preview' && (!ts.preview || ts.preview.estimated)) ts.preview = seg;
      }
      if (r.recapEnd && !ts.recap) ts.recap = { start: 0, end: Math.min(r.recapEnd, ts.opening?.start ?? 999) };
    }
    sortie[ep] = ts;
  }
  return sortie;
}

const bilan = Object.fromEntries(TYPES.map((t) => [t, { n: 0, ok: 0, debut: [], fin: [] }]));
let coupes = 0;
let morsures = 0;
let episodes = 0;
const lignes = [];

for (const [serie, eps] of Object.entries(verite)) {
  if (serie === '_' || !serie.includes(filtre)) continue;
  const notes = Object.keys(eps).map(Number).filter((e) => fs.existsSync(`${donnees}/${serie}/${e}.json`));
  let horaires = {};
  if (suite.includes('--mesures')) {
    for (const ep of notes) {
      const { brut, d } = basesDe(serie, ep);
      const f = path.resolve(version, `src/data/autres/${d?.malId}.json`);
      const m = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).episodes[ep] : null;
      if (m) horaires[ep] = avance.decide({ found: m.found, base: fuseTimestamps({ ...brut, actualDuration: m.duration, descriptor: d }), duration: m.duration });
    }
  } else if (avance) horaires = await avance.pourLeBanc({ serie, eps: notes, tous: presents(`${donnees}/${serie}`), lire: (n) => charger(`${donnees}/${serie}`, n), bases: (n) => basesDe(serie, n), themes: JSON.parse(fs.existsSync(`${donnees}/${serie}/themes.json`) ? fs.readFileSync(`${donnees}/${serie}/themes.json`, 'utf8') : '[]'), fuseTimestamps });
  else if (direct) horaires = await versionDirecte(serie, presents(`${donnees}/${serie}`));
  for (const ep of notes) {
    const duree = JSON.parse(fs.readFileSync(`${donnees}/${serie}/${ep}.json`, 'utf8')).duree;
    if (!horaires[ep]) {
      const { brut, d } = basesDe(serie, ep);
      horaires[ep] = fuseTimestamps({ ...brut, actualDuration: duree, descriptor: d });
    }
    const v = eps[ep];
    const faits = sauts(horaires[ep], duree);
    // au quart de seconde : sauté ? histoire ?
    const N = Math.round(duree * 4);
    const saute = new Uint8Array(N);
    const permis = new Uint8Array(N);
    const remplir = (t, s, e) => t.fill(1, Math.max(0, Math.round(s * 4)), Math.min(N, Math.round(e * 4)));
    for (const s of faits) remplir(saute, s.start, s.end);
    for (const t of [...TYPES, 'flou']) if (v[t]) remplir(permis, ...v[t]);
    episodes++;
    const rates = [];
    for (const t of TYPES) {
      if (!v[t]) continue;
      const [s, e] = v[t].map((x) => Math.min(N, Math.round(x * 4)));
      let n = 0;
      for (let i = s; i < e; i++) n += saute[i];
      const b = bilan[t];
      b.n++;
      if (n >= (e - s) * 0.8) {
        b.ok++;
        const memes = faits.filter((f) => f.type === t);
        if (memes[0]) { b.debut.push(memes[0].start - v[t][0]); b.fin.push(memes[0].end - v[t][1]); }
      } else rates.push(`${t} ${Math.round((100 * n) / (e - s))} %`);
    }
    const perdu = [];
    for (let i = 0, long = 0; i <= N; i++) {
      if (i < N && saute[i] && !permis[i]) { long++; continue; }
      if (long > 12) { coupes++; perdu.push(`${mn((i - long) / 4)}→${mn(i / 4)}`); } else if (long > 4) morsures++;
      long = 0;
    }
    if (rates.length || perdu.length || detail) {
      lignes.push(`${serie.replace(/\/vostfr$/, '')} e${ep} : ${rates.length ? `raté ${rates.join(', ')}` : 'complet'}${perdu.length ? ` | HISTOIRE COUPÉE ${perdu.join(', ')}` : ''}${detail ? ` | ${faits.map((f) => `${f.type} ${mn(f.start)}→${mn(f.end)}`).join(' ')}` : ''}`);
    }
  }
}

const med = (l) => { const s = l.map(Math.abs).sort((a, b) => a - b); return s.length ? s[s.length >> 1].toFixed(1) : '—'; };
console.log(lignes.join('\n'));
console.log(`\n${path.basename(path.resolve(version))} : ${episodes} épisodes`);
for (const t of TYPES) {
  const b = bilan[t];
  if (b.n) console.log(`${t.padEnd(8)} ${String(b.ok).padStart(3)}/${String(b.n).padEnd(3)} ${String(Math.round((100 * b.ok) / b.n)).padStart(3)} %   erreur médiane début ${med(b.debut)} s, fin ${med(b.fin)} s`);
}
console.log(`faux sauts (plus de 3 s d'histoire coupées) : ${coupes} ; petites coupes (1 à 3 s) : ${morsures}`);
void disque;
