// Un passage est-il répété ? Demi-seconde par demi-seconde : l'image la plus proche dans l'extrait d'avant, et le son au même
// moment, cherché à 1,6 s près (un dialogue recollé un peu plus loin reste le même).
//   node tests/banc/memeson.mjs dossier/23 dossier/22 [de] [a]
// son : part de bits différents entre les deux empreintes, 0 pour le même son, 0,5 pour deux sons sans rapport.
// témoin : la même mesure prise n'importe où ailleurs dans l'extrait d'avant ; c'est ce que donne le hasard.
import fs from 'node:fs';
import '../../src/timestamps/fingerprint.js';

const { FP_FPS, fingerprint, popcount } = globalThis.asFingerprint;
const [ici, avant, de = '0', a = '1e9'] = process.argv.slice(2);
const N = 144;
const lire = (b) => {
  const im = fs.readFileSync(`${b}.img`);
  const son = fs.readFileSync(`${b}.pcm`);
  return {
    t0: JSON.parse(fs.readFileSync(`${b}.json`, 'utf8')).de,
    mots: fingerprint(Float32Array.from(new Int16Array(son.buffer.slice(son.byteOffset, son.byteOffset + (son.length & ~1))), (x) => x / 32768)),
    vues: Array.from({ length: Math.floor(im.length / N) }, (_, i) => {
      const v = Float32Array.from(im.subarray(i * N, (i + 1) * N));
      const m = v.reduce((x, y) => x + y, 0) / N;
      const d = Math.sqrt(v.reduce((x, y) => x + (y - m) ** 2, 0));
      return d < 72 ? null : v.map((x) => (x - m) / d);
    })
  };
};
const [E, P] = [lire(ici), lire(avant)];
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const LONG = Math.round(2 * FP_FPS);
function ecart(i, j) {
  if (i < 0 || j < 0 || i + LONG > E.mots.length || j + LONG > P.mots.length) return 0.5;
  let s = 0;
  for (let k = 0; k < LONG; k++) { const [x, y] = [E.mots[i + k], P.mots[j + k]]; s += x && y ? popcount(x ^ y) : 16; }
  return s / (32 * LONG);
}
const autour = (i, centre) => {
  let mieux = { b: 0.5, j: centre };
  for (let j = Math.round(centre - 1.6 * FP_FPS); j <= centre + 1.6 * FP_FPS; j++) { const b = ecart(i, j); if (b < mieux.b) mieux = { b, j }; }
  return mieux;
};
let prec = null;
const bilan = { image: 0, son: 0, n: 0 };
for (let f = Math.max(0, Math.round((Number(de) - E.t0) * 2)); f < Math.min(E.vues.length, (Number(a) - E.t0) * 2); f++) {
  const v = E.vues[f];
  let image = { s: 0, g: null };
  if (v) P.vues.forEach((w, g) => { if (!w) return; let s = 0; for (let k = 0; k < N; k++) s += v[k] * w[k]; if (s > image.s) image = { s, g }; });
  const g = image.s >= 0.93 ? image.g : prec !== null ? prec + 1 : null;
  prec = g;
  const i = Math.round((f / 2 - 0.75) * FP_FPS);
  const son = g === null ? { b: 0.5 } : autour(i, (g / 2 - 0.75) * FP_FPS);
  const temoin = [0.15, 0.35, 0.55, 0.75].map((p) => autour(i, P.mots.length * p).b).sort((x, y) => x - y)[0];
  bilan.n++;
  if (image.s >= 0.93) bilan.image++;
  if (son.b <= 0.33 && son.b < temoin - 0.03) bilan.son++;
  console.log(`${mn(E.t0 + f / 2)} image ${image.s.toFixed(2)} ${g === null ? '—' : mn(P.t0 + g / 2)} | son ${son.b.toFixed(2)} ${son.j ? mn(P.t0 + son.j / FP_FPS + 0.75) : ''} | témoin ${temoin.toFixed(2)}`);
}
console.log(`image retrouvée ${bilan.image / 2} s, son retrouvé ${bilan.son / 2} s, sur ${bilan.n / 2} s`);
