// Les instants sautés dont la preuve est la plus faible, tous épisodes confondus : ici on parle, et ni le son ni les mots ne
// sont franchement les mêmes. Une planche à regarder avant de croire la règle.
//   node tests/banc/douteux.mjs dossier/ src/data/41587.json 2-25 sortie.png
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { episodeEntier } from './prouver.mjs';

const [dossier, donnees, plage, sortie] = process.argv.slice(2);
const [de, a] = plage.split('-').map(Number);
const saison = JSON.parse(fs.readFileSync(donnees, 'utf8')).episodes;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'douteux-'));
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const images = [];
const image = (ep, t, texte) => {
  const f = `${tmp}/${images.length}.jpg`;
  spawnSync('ffmpeg', ['-loglevel', 'error', '-ss', String(t), '-i', `${dossier}/${ep}.avi`, '-frames:v', '1', '-y', f]);
  if (!fs.existsSync(f)) execFileSync('magick', ['-size', '480x270', 'xc:#333', f]);
  execFileSync('magick', [f, '-crop', '480x150+0+120', '+repage', '-resize', '384x120!', '-gravity', 'northwest', '-pointsize', '15', '-undercolor', '#000a', '-fill', 'white', '-annotate', '+3+3', texte, f]);
  images.push(f);
};
let n = 0;
for (let ep = de; ep <= a; ep++) {
  const r = saison[ep] && episodeEntier(dossier, ep, saison);
  if (!r) continue;
  for (const [zone, l] of Object.entries(r.repeats)) {
    let dernier = -9;
    for (const c of r.cases[zone]) {
      if (!l.some((m) => c.t >= m.start && c.t < m.end) || c.encre < 45 || (c.preuve && c.mots <= 0.15) || c.preuve === 'son') continue;
      n++;
      if (c.t - dernier < 1.5) continue;
      dernier = c.t;
      image(ep, c.t, `${ep} ${mn(c.t)} ${zone}`);
      image(c.ep ?? ep, c.image ? c.at : c.t, c.image ? `${c.ep} ${mn(c.at)} mots ${c.mots.toFixed(2)} ${c.preuve || 'trou'}` : 'image neuve');
    }
  }
}
if (images.length) execFileSync('magick', ['montage', ...images, '-tile', '4x', '-geometry', '+3+3', '-background', '#222', sortie]);
fs.rmSync(tmp, { recursive: true });
console.log(`${n / 2} s douteuses, ${images.length / 2} paires`);
