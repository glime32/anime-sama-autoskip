// Passages communs entre deux épisodes, dans l'ordre du premier.
//   node tests/banc/explorer.mjs données/serie/saison/vostfr 9 8 [durée mini] [taux d'erreur maxi]
import fs from 'node:fs';
import '../../src/timestamps/fingerprint.js';

const { FP_FPS, findCommon } = globalThis.asFingerprint;
const [dossier, a, b, min = '3', ber = '0.35'] = process.argv.slice(2);

export function charger(fichier) {
  const e = JSON.parse(fs.readFileSync(fichier, 'utf8'));
  const o = Buffer.from(e.mots, 'base64');
  return { ...e, mots: new Uint32Array(o.buffer.slice(o.byteOffset, o.byteOffset + o.length)) };
}
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const A = charger(`${dossier}/${a}.json`);
const B = charger(`${dossier}/${b}.json`);
const t = Date.now();
const passages = findCommon(A.mots, B.mots, { minSec: Number(min), maxBer: Number(ber) }).sort((x, y) => x.a - y.a);
console.log(`e${a} (${mn(A.duree)}) contre e${b} (${mn(B.duree)}) : ${passages.length} passages, ${Date.now() - t} ms`);
for (const p of passages) {
  const s = p.a / FP_FPS;
  console.log(`  ${mn(s)} → ${mn(s + p.len / FP_FPS)}  (${(p.len / FP_FPS).toFixed(1)} s)  =  ${mn(p.b / FP_FPS)}  erreur ${p.ber.toFixed(2)}`);
}
