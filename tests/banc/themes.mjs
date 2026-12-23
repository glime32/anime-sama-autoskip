// Génériques officiels de chaque saison du corpus, en empreintes.  node tests/banc/themes.mjs données/ [filtre]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import '../../src/timestamps/fingerprint.js';
import { coversEpisode, fetchThemeList, printsOf } from '../../src/timestamps/themes.js';

const { FP_RATE } = globalThis.asFingerprint;
const [racine, filtre = ''] = process.argv.slice(2);
for (const f of fs.readdirSync(racine, { recursive: true }).filter((x) => /\/\d+\.bases\.json$/.test(x) && x.includes(filtre))) {
  const dossier = `${racine}/${f.replace(/\/[^/]+$/, '')}`;
  const eps = fs.readdirSync(dossier).filter((x) => /^\d+\.json$/.test(x)).map((x) => parseInt(x, 10));
  const la = `${dossier}/themes.json`;
  // Un fichier d'avant la marge de silence (pad) est refait
  if (!eps.length || (fs.existsSync(la) && JSON.parse(fs.readFileSync(la, 'utf8')).every((t) => t.pad !== undefined))) continue;
  const malId = JSON.parse(fs.readFileSync(`${racine}/${f}`, 'utf8')).descripteur?.malId;
  const liste = malId ? await fetchThemeList(malId, { 'User-Agent': 'autoskip-banc/1.0' }) : [];
  if (!liste) { console.log(dossier, 'pas de réponse'); continue; }
  const sortie = [];
  for (const t of liste.filter((x) => eps.some((e) => coversEpisode(x.episodes, e)))) {
    const deja = sortie.filter((x) => x.url === t.url && x.version === sortie.find((y) => y.url === t.url).version);
    if (deja.length) { sortie.push(...deja.map((x) => ({ ...x, version: t.slug, episodes: t.episodes, slug: x.fast ? `${t.slug} ×1,04` : t.slug }))); continue; }
    try {
      const brut = execFileSync('ffmpeg', ['-loglevel', 'error', '-user_agent', 'autoskip-banc/1.0', '-i', t.url, '-ac', '1', '-ar', String(FP_RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 28, timeout: 60000 });
      const pcm = new Float32Array(brut.buffer.slice(brut.byteOffset, brut.byteOffset + brut.length));
      for (const { words, duration, pad, fast } of printsOf(pcm, globalThis.asFingerprint)) {
        sortie.push({ ...t, version: t.slug, fast: Boolean(fast), slug: fast ? `${t.slug} ×1,04` : t.slug, duration, pad, mots: Buffer.from(words.buffer).toString('base64') });
      }
    } catch (e) { console.log(t.slug, e.message.slice(0, 80)); }
  }
  fs.writeFileSync(`${dossier}/themes.json`, JSON.stringify(sortie));
  console.log(dossier.replace(racine, ''), sortie.map((t) => `${t.slug} [${t.episodes}] ${Math.round(t.duration)}s`).join(' '));
}
