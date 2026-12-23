// Quelles images d'un épisode étaient déjà dans un autre ?  node tests/banc/images.mjs données/…/vostfr 17 16 [début] [fin]
import { execFileSync } from 'node:child_process';

const [dossier, a, b, debut = '0', fin = '300'] = process.argv.slice(2);
const W = 16;
const H = 9;

function lire(ep) {
  const brut = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', `${dossier}/${ep}.mp4`, '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 });
  const n = Math.floor(brut.length / (W * H));
  const images = [];
  for (let i = 0; i < n; i++) {
    const v = Float32Array.from(brut.subarray(i * W * H, (i + 1) * W * H));
    const moyenne = v.reduce((x, y) => x + y) / v.length;
    let norme = 0;
    for (let k = 0; k < v.length; k++) { v[k] -= moyenne; norme += v[k] * v[k]; }
    norme = Math.sqrt(norme);
    images.push(norme / Math.sqrt(v.length) < 6 ? null : v.map((x) => x / norme));
  }
  return images;
}
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const A = lire(a);
const B = lire(b);
let ligne = '';
for (let i = Number(debut) * 2; i < Math.min(A.length, Number(fin) * 2); i++) {
  let mieux = -1;
  let ou = 0;
  if (A[i]) for (let j = 0; j < B.length; j++) {
    if (!B[j]) continue;
    let s = 0;
    for (let k = 0; k < W * H; k++) s += A[i][k] * B[j][k];
    if (s > mieux) { mieux = s; ou = j; }
  }
  if (i % 20 === 0) ligne += `\n${mn(i / 2).padStart(7)} `;
  ligne += !A[i] ? ' noir     ' : mieux > 0.97 ? `${mn(ou / 2).padStart(7)}${mieux > 0.985 ? '* ' : '  '} ` : ' ·        ';
}
console.log(ligne);
