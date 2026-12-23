// L'eyecatch trouvé sans aucune base : mêmes images et même air chez deux voisins. Et ce qui n'en est pas un.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeEpisode, IMG_FPS, IMG_SIZE } from '../../src/timestamps/episode-analysis.js';
import { decide } from '../../src/timestamps/decision.js';
import '../../src/content/passages.js';

const { FP_FPS } = globalThis.asFingerprint;
const { buildPassages } = globalThis.asPassages;
const DUREE = 1430;
const REGLAGES = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };

function hasard(graine) {
  let x = graine * 2654435761 >>> 0;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; };
}
const dessin = (graine) => { const h = hasard(graine); return Uint8Array.from({ length: IMG_SIZE }, () => h() % 256); };

// Un épisode : un plan différent toutes les 3 s, un son différent partout ; morceaux posés dessus { a, images, air }
function episode(numero, morceaux) {
  const images = new Uint8Array(DUREE * IMG_FPS * IMG_SIZE);
  for (let i = 0; i < DUREE * IMG_FPS; i++) images.set(dessin(numero * 100000 + Math.floor(i / 6) + 1), i * IMG_SIZE);
  const son = hasard(numero * 77 + 5);
  const words = Uint32Array.from({ length: Math.ceil(DUREE * FP_FPS) }, () => son() || 1);
  for (const { a, plans, air } of morceaux) {
    plans.forEach((p, i) => images.set(dessin(p), (a * IMG_FPS + i) * IMG_SIZE));
    const s = air && hasard(air);
    if (air) for (let i = 0; i < (plans.length / IMG_FPS) * FP_FPS; i++) words[Math.round((a + 0.19) * FP_FPS) + i] = s() || 1;
  }
  return { episode: numero, duration: DUREE, words, images };
}
const carton = [...Array(8).fill(901), ...Array(8).fill(902)];

test('23/12 11 h 36 : premier épisode d une saison, aucune base ; les deux suivants montrent le même carton', () => {
  const [un, deux, trois] = [[1, 624], [2, 725], [3, 794]].map(([n, a]) => episode(n, [{ a, plans: carton, air: 42 }]));
  const { eyecatch } = analyzeEpisode(un, [deux, trois]);
  assert.deepEqual([eyecatch.start, eyecatch.end, eyecatch.votes], [624, 632, 2]);
  const ts = decide({ found: { eyecatch: { ...eyecatch, start: 624.165, end: 632.173, sharp: true } }, base: { intermissions: [], meta: {} }, duration: DUREE });
  const [p] = buildPassages(ts, REGLAGES);
  assert.equal(p.kind, 'intermission');
  assert.ok(p.stop >= 632.173 && p.stop < 632.26, `arrive à ${p.stop}`);
});

test('23/12 11 h 15 : dernier épisode de la saison, les voisins sont tous avant', () => {
  const eps = [[25, 595], [24, 778], [23, 777]].map(([n, a]) => episode(n, [{ a, plans: carton, air: 42 }]));
  assert.equal(analyzeEpisode(eps[0], eps.slice(1)).eyecatch.start, 595);
});

test('une scène rappelée dans deux épisodes n est pas un eyecatch : images pareilles, son différent', () => {
  const eps = [[1, 499], [2, 640], [3, 700]].map(([n, a], i) => episode(n, [{ a, plans: carton, air: 50 + i }]));
  assert.equal(analyzeEpisode(eps[0], eps.slice(1)).eyecatch, null);
});

test('un seul voisin ne suffit pas pour sauter', () => {
  const eps = [episode(1, [{ a: 624, plans: carton, air: 42 }]), episode(2, [{ a: 725, plans: carton, air: 42 }]), episode(3, [])];
  const { eyecatch } = analyzeEpisode(eps[0], eps.slice(1));
  assert.equal(eyecatch.votes, 1);
  const ts = decide({ found: { eyecatch }, base: { intermissions: [], meta: {} }, duration: DUREE });
  assert.deepEqual(ts.intermissions, []);
});

test('4x04 : l eyecatch n a qu une moitié, la scène d après reste entière', () => {
  const eps = [episode(4, [{ a: 669, plans: carton.slice(8), air: 43 }]), ...[[2, 643], [3, 728]].map(([n, a]) => episode(n, [{ a, plans: carton.slice(0, 8) }, { a: a + 4, plans: carton.slice(8), air: 43 }]))];
  const { eyecatch } = analyzeEpisode(eps[0], eps.slice(1), { known: { 2: { eyecatch: { start: 643, end: 651, votes: 2 } } } });
  assert.deepEqual([eyecatch.start, eyecatch.end], [669, 673]);
});

test('Jujutsu Kaisen 1 : une fiche AniSkip seule, que la musique officielle contredit, ne saute plus 86 s d histoire', () => {
  const base = { opening: { start: 54.9, end: 145, source: 'aniskip', confidence: 0.85 }, ending: { start: 1338.2, end: 1435, source: 'aniskip', confidence: 0.82 }, intermissions: [], meta: {} };
  const ts = decide({ found: { op: { start: 55, end: 145, votes: 1, theme: true, ber: 0.1 } }, base, duration: 1435 });
  ts.meta.absentThemes = ['ed'];
  assert.equal(buildPassages(ts, REGLAGES, { kinds: ['op'] }).find((p) => p.kind === 'ending').mode, 'button');
});
