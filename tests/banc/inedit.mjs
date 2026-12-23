// Ce qu'un résumé sauté contient de jamais vu : les suites d'images que l'épisode d'avant ne montre nulle part, avec
// l'image la plus proche trouvée chez lui en dessous. Une suite longue de plusieurs secondes est peut-être de l'histoire.
//   node tests/banc/inedit.mjs src/data/41587.json données/my-hero-academia/saison5/vostfr planches/ [part] [parts]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { charger } from './corpus.mjs';
import { IMG_FPS, IMG_SIZE } from '../../src/timestamps/episode-analysis.js';

const [mesures, dossier, la, part = '0', parts = '1'] = process.argv.slice(2);
const SUITE = 3;
const T = 128 * 72 * 3;
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const { episodes } = JSON.parse(fs.readFileSync(mesures, 'utf8'));
fs.mkdirSync(la, { recursive: true });

const vues = (n) => execFileSync('ffmpeg', ['-loglevel', 'error', '-i', `${dossier}/${n}.mp4`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 });
function reduites({ images }) {
  return Array.from({ length: Math.floor(images.length / IMG_SIZE) }, (_, i) => {
    const v = Float32Array.from(images.subarray(i * IMG_SIZE, (i + 1) * IMG_SIZE));
    const m = v.reduce((a, b) => a + b, 0) / IMG_SIZE;
    const norme = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0));
    return norme < 72 ? null : v.map((x) => (x - m) / norme);
  });
}
const proche = (v, q) => {
  let mieux = { s: -1, j: 0 };
  q.forEach((w, j) => { if (w) { let s = 0; for (let k = 0; k < IMG_SIZE; k++) s += v[k] * w[k]; if (s > mieux.s) mieux = { s, j }; } });
  return mieux;
};

for (const [n, { found }] of Object.entries(episodes).filter((_, i) => i % parts == part)) {
  const r = found.recaps || {};
  const op = found.op?.end;
  const passages = [r.start && ['début', r.start.start, r.start.end], r.afterOp && ['après', op, r.afterOp.end]].filter(Boolean);
  if (!passages.length) continue;
  const p = reduites(charger(dossier, n));
  const q = reduites(charger(dossier, n - 1));
  let couleurs = null;
  for (const [nom, de, a] of passages) {
    const ici = [];
    for (let i = Math.round(de * IMG_FPS); i < Math.round(a * IMG_FPS); i++) ici.push(p[i] ? { i, ...proche(p[i], q) } : { i, s: null });
    // Une image isolée reconnue ne coupe pas une suite inédite ; une image unie ne dit rien
    const suites = [];
    let s = null;
    for (const [k, x] of ici.entries()) {
      const neuf = x.s !== null && x.s < 0.93;
      if (neuf) { if (!s) s = { de: k, a: k, n: 0 }; s.a = k; s.n++; }
      else if (s && k - s.a > 2) { suites.push(s); s = null; }
    }
    if (s) suites.push(s);
    const longues = suites.filter((x) => x.a - x.de + 1 >= SUITE * IMG_FPS);
    const inedit = ici.filter((x) => x.s !== null && x.s < 0.93).length / IMG_FPS;
    console.log(`e${n} ${nom} ${mn(de)}→${mn(a)} | inédit ${inedit} s | ${longues.map((x) => `${mn(ici[x.de].i / 2)}→${mn((ici[x.a].i + 1) / 2)}`).join(', ') || 'aucune suite longue'}`);
    if (!longues.length) continue;
    couleurs ??= [vues(n), vues(n - 1)];
    const lignes = longues.flatMap((x) => {
      const l = ici.slice(Math.max(0, x.de - 2), x.a + 3);
      const pas = Math.max(1, Math.ceil(l.length / 14));
      return [l.filter((_, k) => k % pas === 0)];
    });
    const L = 128 * 14;
    const image = Buffer.alloc(L * lignes.length * 150 * 3, 30);
    lignes.forEach((l, y) => l.forEach((x, c) => {
      for (const [k, i] of [[0, x.i], [1, x.j]]) {
        if (i === undefined || (i + 1) * T > couleurs[k].length) continue;
        for (let h = 0; h < 72; h++) couleurs[k].copy(image, ((y * 150 + k * 73 + h) * L + c * 128) * 3, i * T + h * 384, i * T + (h + 1) * 384);
      }
    }));
    execFileSync('magick', ['-size', `${L}x${lignes.length * 150}`, '-depth', '8', 'rgb:-', '-fill', 'yellow', '-undercolor', '#000a', '-pointsize', '15',
      ...lignes.flatMap((l, y) => l.flatMap((x, c) => ['-annotate', `+${c * 128 + 3}+${y * 150 + 14}`, mn(x.i / 2), '-annotate', `+${c * 128 + 3}+${y * 150 + 87}`, x.s === null ? 'uni' : `${mn(x.j / 2)} ${x.s.toFixed(2)}`])),
      `${la}/inedit-${String(n).padStart(2, '0')}-${nom}.png`], { input: image });
  }
}
