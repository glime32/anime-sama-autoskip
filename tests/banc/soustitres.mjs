// Les sous-titres d'un passage et ceux de l'original, l'un sous l'autre : mêmes images, mais les mêmes mots ?
//   node tests/banc/soustitres.mjs my-hero-academia/saison3 23 22 sortie.png 4:1175.6 12:1268.6 …    (instant ici : instant là-bas)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { adresse } from './extrait.mjs';
import { lire, lirePlaylist } from './flux.mjs';

const [chemin, ici, avant, sortie, ...paires] = process.argv.slice(2);
const listes = {};
for (const n of [ici, avant]) listes[n] = await lirePlaylist(await adresse(chemin, n));
const gardes = new Map();
async function image(n, t) {
  const { segments, referer } = listes[n];
  const s = segments.find((x) => x.debut + x.duree > t);
  if (!gardes.has(s.url)) gardes.set(s.url, (await lire(s.url, referer)).octets);
  const { stdout } = spawnSync('nice', ['-n', '19', 'ffmpeg', '-loglevel', 'error', '-threads', '1', '-f', 'mpegts', '-i', '-', '-ss', String(Math.max(0, t - s.debut)), '-frames:v', '1', '-vf', 'scale=480:270', '-f', 'image2', '-c:v', 'png', '-'], { input: gardes.get(s.url), maxBuffer: 1 << 26 });
  const f = `${sortie}-${n}-${Math.round(t * 10)}.png`;
  fs.writeFileSync(f, stdout);
  return f;
}
const lignes = [];
for (const p of paires) {
  const [a, b] = p.split(':').map(Number);
  lignes.push(await image(ici, a), await image(avant, b));
  await new Promise((r) => setTimeout(r, 200));
}
spawnSync('nice', ['-n', '19', 'magick', 'montage', ...lignes, '-tile', '4x', '-geometry', '+3+3', '-background', '#222', sortie]);
lignes.forEach((f) => fs.unlinkSync(f));
