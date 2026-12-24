// Pour juger à l'œil : chaque instant d'un passage et son original supposé, côte à côte, avec ce que dit la règle.
//   node tests/banc/paires.mjs dossier/ src/data/38408.json 3 start 40:88:2 sortie.png     (zone : start, afterOp ou replay ; de:à:pas)
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { episodeEntier } from './prouver.mjs';

const [dossier, donnees, n, zone, plage, sortie] = process.argv.slice(2);
const [de, a, pas = 2] = plage.split(':').map(Number);
const { cases } = episodeEntier(dossier, Number(n), JSON.parse(fs.readFileSync(donnees, 'utf8')).episodes[n].found);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'paires-'));
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const images = [];
function image(ep, t, texte, couleur) {
  const f = `${tmp}/${images.length}.jpg`;
  if (ep) spawnSync('ffmpeg', ['-loglevel', 'error', '-ss', String(t), '-i', `${dossier}/${ep}.avi`, '-frames:v', '1', '-y', f]);
  if (!ep || !fs.existsSync(f)) execFileSync('magick', ['-size', '480x270', 'xc:#333', f]);
  execFileSync('magick', [f, '-resize', '384x216!', '-gravity', 'northwest', '-pointsize', '17', '-undercolor', '#000a', '-fill', couleur, '-annotate', '+4+4', texte, f]);
  images.push(f);
}
for (const c of cases[zone].filter((c) => c.t >= de && c.t < a && Math.abs((c.t - de) % pas) < 0.01)) {
  image(n, c.t, `${n} ${mn(c.t)}`, 'white');
  image(c.image ? c.ep : null, c.at, c.image ? `${c.ep} ${mn(c.at)} mots ${c.mots.toFixed(2)} encre ${c.encre} ${c.preuve || 'PAS PROUVE'}` : 'image neuve', c.preuve ? '#7f7' : '#f77');
}
execFileSync('magick', ['montage', ...images, '-tile', '4x', '-geometry', '+3+3', '-background', '#222', sortie]);
fs.rmSync(tmp, { recursive: true });
console.log(`${images.length / 2} paires`);
