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
  // hop plus grand : le même son lu plus vite, sans changer de hauteur
  function fingerprint(pcm, hop = FP_HOP) {
    const frames = Math.max(0, Math.floor((pcm.length - FP_SIZE) / hop) + 1);
    const out = new Uint32Array(frames);
    const re = new Float64Array(FP_SIZE);
    const im = new Float64Array(FP_SIZE);
    let prev = null;
    for (let f = 0; f < frames; f++) {
      let sum = 0;
      const at = Math.round(f * hop);
      for (let i = 0; i < FP_SIZE; i++) {
        const v = pcm[at + i];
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
  // Première passe une trame sur « stride » et un décalage sur deux (les trames se recouvrent à 83 %),
  // puis bords affinés trame par trame. Un long passage se trouve avec un grand pas, bien plus vite.
  function findCommon(a, b, { minSec = 3, windowSec = 2, maxBer = 0.35, stride = 2, slack = 0.015, aFrom = 0, aTo = a.length, bFrom = 0, bTo = b.length } = {}) {
    const w = Math.round((windowSec * FP_FPS) / stride);
    const minLen = Math.round(minSec * FP_FPS);
    const limit = (maxBer + slack) * 32 * w;
    const found = [];
    const dist = new Uint8Array(((Math.min(aTo - aFrom, bTo - bFrom) / stride) | 0) + 2);

    for (let d = aFrom - bTo + minLen; d <= aTo - bFrom - minLen; d += 2) {
      const a0 = Math.max(aFrom, bFrom + d);
      const n = Math.floor((Math.min(aTo, bTo + d) - a0) / stride);
      let sum = 0;
      let start = -1;
      let end = -1;
      for (let i = 0; i <= n; i++) {
        if (i < n) {
          const x = a[a0 + stride * i];
          const y = b[a0 - d + stride * i];
          let v = 16;
          if (x !== 0 && y !== 0) {
            v = x ^ y;
            v -= (v >>> 1) & 0x55555555;
            v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
            v = (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
          }
          dist[i] = v;
          sum += v;
          if (i >= w) sum -= dist[i - w];
          if (i < w - 1) continue;
          if (sum <= limit) {
            if (start < 0) start = i - w + 1;
            end = i + 1;
            continue;
          }
        }
        if (start >= 0 && (i === n || i - w + 1 > end)) {
          if ((end - start) * stride >= minLen * 0.8) {
            let bits = 0;
            for (let k = start; k < end; k++) bits += dist[k];
            found.push({ d, from: a0 + stride * start, to: a0 + stride * end, ber: bits / (32 * (end - start)) });
          }
          start = -1;
        }
      }
    }

    found.sort((x, y) => (0.5 - y.ber) * (y.to - y.from) - (0.5 - x.ber) * (x.to - x.from));
    const kept = [];
    for (const f of found) {
      if (kept.some((k) => f.from < k.a + k.len && k.a < f.to)) continue;
      const run = refine(a, b, f);
      if (run.len >= minLen && run.ber <= maxBer && !kept.some((k) => run.a < k.a + k.len && k.a < run.a + run.len)) kept.push(run);
    }
    return kept;
  }

  // Le meilleur décalage à une trame près, puis les bords là où l'accord cesse vraiment.
  function refine(a, b, { d, from, to }) {
    let best = null;
    for (const shift of [d - 1, d, d + 1]) {
      let bits = 0;
      let n = 0;
      for (let i = Math.max(from, shift); i < to && i - shift < b.length; i++) {
        bits += a[i] && b[i - shift] ? popcount(a[i] ^ b[i - shift]) : 16;
        n++;
      }
      if (n && (!best || bits / n < best.mean)) best = { shift, mean: bits / n };
    }
    const { shift, mean } = best;
    const cut = (mean + 16) / 2;
    const reach = Math.round(6 * FP_FPS);
    const gain = (i) => cut - (i >= 0 && i < a.length && a[i] && b[i - shift] ? popcount(a[i] ^ b[i - shift]) : 16);
    const mid = (from + to) >> 1;
    const edge = (step, stop) => {
      let sum = 0;
      let top = 0;
      let at = mid;
      for (let i = mid; i !== stop; i += step) {
        sum += gain(i);
        if (sum > top) { top = sum; at = i; }
        else if (top - sum > 16 * reach) break;
      }
      return at;
    };
    const first = edge(-1, Math.max(-1, shift - 1, from - reach));
    const last = edge(1, Math.min(a.length, b.length + shift, to + reach)) + 1;
    let bits = 0;
    for (let i = first; i < last; i++) bits += a[i] && b[i - shift] ? popcount(a[i] ^ b[i - shift]) : 16;
    return { a: first, b: first - shift, len: last - first, ber: bits / (32 * Math.max(1, last - first)) };
  }

  globalThis.asFingerprint = { FP_RATE, FP_SIZE, FP_HOP, FP_FPS, fingerprint, findCommon, popcount };
})();
