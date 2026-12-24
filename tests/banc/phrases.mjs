// Toutes les phrases sautées d'une saison, chacune à côté de l'endroit où elle aurait déjà été dite. Rien que les lignes de
// sous-titres : une saison tient en quelques planches, à lire en entier avant de croire la règle.
//   node tests/banc/phrases.mjs dossier/ src/data/49918.json 2-25 sortie        → sortie-0.png, sortie-1.png…
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { absentes, charger, episodeEntier } from './prouver.mjs';

const [dossier, donnees, plage, sortie] = process.argv.slice(2);
const [de, a = de] = plage.split('-').map(Number);
const saison = JSON.parse(fs.readFileSync(donnees, 'utf8')).episodes;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'phrases-'));
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const images = [];
const ligne = (ep, t, texte, couleur) => {
  const f = `${tmp}/${images.length}.png`;
  if (ep) spawnSync('ffmpeg', ['-loglevel', 'error', '-ss', String(t), '-i', `${dossier}/${ep}.avi`, '-frames:v', '1', '-y', f]);
  if (!ep || !fs.existsSync(f)) execFileSync('magick', ['-size', '480x270', 'xc:#333', f]);
  execFileSync('magick', [f, '-crop', '384x46+48+216', '+repage', '-background', '#222', '-gravity', 'south', '-extent', '384x60', '-gravity', 'northwest', '-pointsize', '12', '-fill', couleur, '-annotate', '+3+0', texte, f]);
  images.push(f);
};

for (let n = de; n <= a; n++) {
  const r = saison[n] && episodeEntier(dossier, n, saison);
  if (!r) continue;
  const ep = charger(dossier, n, saison[n].found);
  for (const [zone, l] of Object.entries(r.repeats)) {
    let groupe = [];
    const vider = () => {
      if (!groupe.length) return;
      const c = groupe[Math.floor(groupe.length / 2)];
      const dite = c.dite && c.dite.ep !== null && c.dite.mots <= c.mots ? c.dite : { ep: c.image ? c.ep : null, at: c.at };
      const pire = Math.max(...groupe.map((x) => x.mots));
      ligne(n, c.t, `${n} ${zone} ${mn(groupe[0].t)} a ${mn(groupe.at(-1).t + 0.5)}`, 'white');
      ligne(dite.ep, dite.at, dite.ep ? `${dite.ep} ${mn(dite.at)} mots ${c.mots.toFixed(2)} pire ${pire.toFixed(2)} son ${c.son.toFixed(2)} ${[...new Set(groupe.map((x) => x.preuve || 'rien'))].join(', ')}` : 'image neuve', pire > 0.15 ? '#fc6' : '#7f7');
      groupe = [];
    };
    for (const c of r.cases[zone]) {
      const lettres = ep.lettres(Math.round(c.t * 2));
      const saute = l.some((m) => c.t >= m.start && c.t < m.end) && lettres.length >= 45;
      const d = groupe.at(-1);
      if (d && (!saute || c.t - d.t > 0.5 || Math.max(absentes(lettres, d.lettres), absentes(d.lettres, lettres)) > 0.1)) vider();
      if (saute) groupe.push({ ...c, lettres });
    }
    vider();
  }
}
const PAR = 60;
for (let i = 0; i * PAR < images.length; i++) execFileSync('magick', ['montage', ...images.slice(i * PAR, (i + 1) * PAR), '-tile', '4x', '-geometry', '+2+2', '-background', '#222', `${sortie}-${i}.png`]);
fs.rmSync(tmp, { recursive: true });
console.log(`${images.length / 2} phrases`);
