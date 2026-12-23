// Génériques officiels de chaque saison du corpus, en empreintes.  node tests/banc/themes.mjs données/ [filtre]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import '../../src/timestamps/fingerprint.js';
import { coversEpisode, fetchThemeList } from '../../src/timestamps/themes.js';

const { FP_RATE, fingerprint } = globalThis.asFingerprint;
const [racine, filtre = ''] = process.argv.slice(2);
for (const f of fs.readdirSync(racine, { recursive: true }).filter((x) => /\/\d+\.bases\.json$/.test(x) && x.includes(filtre))) {
  const dossier = `${racine}/${f.replace(/\/[^/]+$/, '')}`;
  const eps = fs.readdirSync(dossier).filter((x) => /^\d+\.json$/.test(x)).map((x) => parseInt(x, 10));
  if (!eps.length || fs.existsSync(`${dossier}/themes.json`)) continue;
  const malId = JSON.parse(fs.readFileSync(`${racine}/${f}`, 'utf8')).descripteur?.malId;
  const liste = malId ? await fetchThemeList(malId, { 'User-Agent': 'autoskip-banc/1.0' }) : [];
  if (!liste) { console.log(dossier, 'pas de réponse'); continue; }
  const sortie = [];
  for (const t of liste.filter((x) => eps.some((e) => coversEpisode(x.episodes, e)))) {
    if (sortie.some((x) => x.url === t.url)) { sortie.push({ ...sortie.find((x) => x.url === t.url), episodes: t.episodes, slug: t.slug }); continue; }
    try {
      const brut = execFileSync('ffmpeg', ['-loglevel', 'error', '-user_agent', 'autoskip-banc/1.0', '-i', t.url, '-ac', '1', '-ar', String(FP_RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 28, timeout: 60000 });
      const pcm = new Float32Array(brut.buffer.slice(brut.byteOffset, brut.byteOffset + brut.length));
      sortie.push({ ...t, duration: pcm.length / FP_RATE, mots: Buffer.from(fingerprint(pcm).buffer).toString('base64') });
    } catch (e) { console.log(t.slug, e.message.slice(0, 80)); }
  }
  fs.writeFileSync(`${dossier}/themes.json`, JSON.stringify(sortie));
  console.log(dossier.replace(racine, ''), sortie.map((t) => `${t.slug} [${t.episodes}] ${Math.round(t.duration)}s`).join(' '));
}
