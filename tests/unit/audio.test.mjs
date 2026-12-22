import test from 'node:test';
import assert from 'node:assert/strict';

const disk = {};
globalThis.chrome = {
  storage: {
    local: {
      get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in disk).map((k) => [k, structuredClone(disk[k])])),
      set: async (o) => void Object.assign(disk, structuredClone(o)),
      remove: async (keys) => [].concat(keys).forEach((k) => delete disk[k])
    }
  }
};

const { noteAudio, findReplay } = await import('../../src/timestamps/audio-segments.js');
const { FP_RATE, FP_FPS, fingerprint, findCommon } = globalThis.asFingerprint;

function noise(seed) {
  let x = seed;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0xffffffff;
  };
}

// Suite de notes tirées au sort : assez proche d'une musique pour l'empreinte
function music(seconds, seed) {
  const rnd = noise(seed);
  const out = new Float32Array(Math.round(seconds * FP_RATE));
  const step = Math.round(FP_RATE * 0.25);
  for (let i = 0; i < out.length; i += step) {
    const notes = [0, 1, 2].map(() => 300 * Math.pow(6, rnd()));
    for (let j = i; j < Math.min(out.length, i + step); j++) {
      for (const f of notes) out[j] += 0.1 * Math.sin((2 * Math.PI * f * j) / FP_RATE);
    }
  }
  return out;
}

function episode(seconds, seed, inserts, volume = 1) {
  const pcm = music(seconds, seed);
  for (const [at, clip] of inserts) pcm.set(clip, Math.round(at * FP_RATE));
  const rnd = noise(seed + 99);
  return fingerprint(pcm.map((v) => v * volume + (rnd() - 0.5) * 0.02));
}

const jingle = music(8, 7);
const theme = music(62, 8);

async function play(season, ep, words, trusted = []) {
  const segs = [];
  for (let i = 0; i < words.length; i += 160) {
    const r = await noteAudio({
      seasonKey: season, episode: ep, duration: 210, trusted,
      startSec: i / FP_FPS, words: [...words.subarray(i, i + 160)]
    });
    segs.push(...r.segs);
  }
  return (kind) => segs.find((s) => s.kind === kind);
}

test("un passage commun est retrouvé malgré le décalage, le volume et le bruit", () => {
  const a = episode(60, 1, [[20.13, jingle]]);
  const b = episode(60, 2, [[33.71, jingle]], 0.4);
  const [run] = findCommon(a, b);
  assert.ok(Math.abs((run.b - run.a) / FP_FPS - 13.58) < 0.15);
  assert.ok(run.len / FP_FPS > 6);
  assert.deepEqual(findCommon(episode(60, 3, []), episode(60, 4, [])), []);
});

test("un eyecatch connu dans un épisode est retrouvé dans le suivant", async () => {
  await play('a', 1, episode(210, 11, [[120, jingle]]), [{ kind: 'intermission', start: 120, end: 128 }]);
  const mid = (await play('a', 2, episode(210, 12, [[111.4, jingle]])))('intermission');
  assert.ok(Math.abs(mid.start - 111.4) < 0.2 && Math.abs(mid.end - 119.4) < 0.2);
});

test("sans base de données : opening au 2e épisode, eyecatch au 3e", async () => {
  await play('b', 1, episode(210, 21, [[30, theme], [120, jingle]]));
  const second = await play('b', 2, episode(210, 22, [[12.3, theme], [110.2, jingle]]));
  assert.ok(Math.abs(second('op').start - 12.3) < 1.5);
  assert.equal(second('intermission'), undefined);
  const third = await play('b', 3, episode(210, 23, [[35.7, theme], [140.9, jingle]]));
  assert.ok(Math.abs(third('op').start - 35.7) < 1.5);
  assert.ok(Math.abs(third('intermission').start - 140.9) < 1.5);
});

test("une scène rejouée après l'eyecatch est comptée dans le saut", () => {
  const scene = music(6, 31);
  const words = episode(120, 32, [[44, scene], [50, jingle], [58, scene]]);
  assert.ok(Math.abs(findReplay(words, { start: 50, end: 58 }, 90) - 64) < 0.7);
});
