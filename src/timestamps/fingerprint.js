// Empreinte Haitsma-Kalker : 32 bits par trame, trames longues (0,37 s) et pas court (1/16 s).
// Le recouvrement la rend insensible au décalage entre deux épisodes, ce que l'ancienne
// empreinte (23 ms écoutées toutes les 500 ms) ne supportait pas.
// Script classique : chargé par la page du lecteur, le service worker et les tests.
(() => {
  if (typeof window !== 'undefined' && !/anime-sama\.[a-z]+$/.test([...(location.ancestorOrigins || [])].pop() || '')) return;

  const FP_RATE = 5512;
  const FP_SIZE = 2048;
  const FP_HOP = 345;
  const FP_FPS = FP_RATE / FP_HOP;

  const BANDS = 33;
  const MIN_RMS = 0.002;

  const EDGES = Array.from({ length: BANDS + 1 }, (_, i) =>
    Math.round((300 * Math.pow(2000 / 300, i / BANDS) * FP_SIZE) / FP_RATE)
  );
  const WINDOW = Float64Array.from({ length: FP_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FP_SIZE));
  const COS = Float64Array.from({ length: FP_SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / FP_SIZE));
  const SIN = Float64Array.from({ length: FP_SIZE / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / FP_SIZE));

  function fft(re, im) {
    const n = FP_SIZE;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let j = 0; j < half; j++) {
          const c = COS[j * step];
          const s = SIN[j * step];
          const a = i + j;
          const b = a + half;
          const vr = re[b] * c - im[b] * s;
          const vi = re[b] * s + im[b] * c;
          re[b] = re[a] - vr;
          im[b] = im[a] - vi;
          re[a] += vr;
          im[a] += vi;
        }
      }
    }
  }

  // pcm : mono à FP_RATE. Renvoie un mot par trame ; 0 = trop silencieux pour servir.
  function fingerprint(pcm) {
    const frames = Math.max(0, Math.floor((pcm.length - FP_SIZE) / FP_HOP) + 1);
    const out = new Uint32Array(frames);
    const re = new Float64Array(FP_SIZE);
    const im = new Float64Array(FP_SIZE);
    let prev = null;
    for (let f = 0; f < frames; f++) {
      let sum = 0;
      for (let i = 0; i < FP_SIZE; i++) {
        const v = pcm[f * FP_HOP + i];
        sum += v * v;
        re[i] = v * WINDOW[i];
        im[i] = 0;
      }
      fft(re, im);
      const e = new Float64Array(BANDS);
      for (let b = 0; b < BANDS; b++) {
        for (let k = EDGES[b]; k < Math.max(EDGES[b] + 1, EDGES[b + 1]); k++) e[b] += re[k] * re[k] + im[k] * im[k];
      }
      if (prev && Math.sqrt(sum / FP_SIZE) >= MIN_RMS) {
        let word = 0;
        for (let b = 0; b < 32; b++) {
          if (e[b] - e[b + 1] - (prev[b] - prev[b + 1]) > 0) word |= 1 << b;
        }
        out[f] = word >>> 0;
      }
      prev = e;
    }
    return out;
  }

  function popcount(x) {
    x -= (x >>> 1) & 0x55555555;
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }

  // Passages communs aux deux suites, en trames : { a, b, len, ber }.
  function findCommon(a, b, { minSec = 3, windowSec = 2, maxBer = 0.35 } = {}) {
    const w = Math.round(windowSec * FP_FPS);
    const minLen = Math.round(minSec * FP_FPS);
    const limit = maxBer * 32 * w;
    const found = [];
    const dist = new Uint8Array(Math.min(a.length, b.length));

    for (let d = -(b.length - minLen); d <= a.length - minLen; d++) {
      const a0 = Math.max(0, d);
      const b0 = a0 - d;
      const n = Math.min(a.length - a0, b.length - b0);
      let sum = 0;
      let start = -1;
      let end = -1;
      const close = () => {
        if (start >= 0 && end - start >= minLen) {
          let bits = 0;
          for (let i = start; i < end; i++) bits += dist[i];
          found.push({ a: a0 + start, b: b0 + start, len: end - start, ber: bits / (32 * (end - start)) });
        }
        start = -1;
      };
      for (let i = 0; i < n; i++) {
        const x = a[a0 + i];
        const y = b[b0 + i];
        dist[i] = x && y ? popcount(x ^ y) : 16;
        sum += dist[i];
        if (i >= w) sum -= dist[i - w];
        if (i < w - 1) continue;
        if (sum <= limit) {
          if (start < 0) start = i - w + 1;
          end = i + 1;
        } else if (start >= 0 && i - w + 1 > end) {
          close();
        }
      }
      close();
    }

    found.sort((x, y) => (0.5 - y.ber) * y.len - (0.5 - x.ber) * x.len);
    const kept = [];
    for (const f of found) {
      if (!kept.some((k) => f.a < k.a + k.len && k.a < f.a + f.len)) kept.push(f);
    }
    return kept;
  }

  globalThis.asFingerprint = { FP_RATE, FP_SIZE, FP_HOP, FP_FPS, fingerprint, findCommon };
})();
