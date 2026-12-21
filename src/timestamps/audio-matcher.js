/**
 * Lightweight Cross-Episode Acoustic Matcher for:
 * 1. Start Recaps (End of Ep N-1 vs Start of Ep N)
 * 2. Opening & Ending Themes (Season reference OP/ED vs Live playback when DB lacks timestamps)
 *
 * Each audio frame is an 8-band quantized log-energy descriptor (uint8, 0..255)
 * sampled at 2 Hz (stepSec = 0.5s).
 *
 * Matching uses Pearson correlation on BOTH mean-centered spectral profiles
 * AND frame-to-frame temporal deltas across an >= 6.5–8s sliding window.
 */

export const FP_BANDS = 8;
export const FP_STEP_SEC = 0.5;
export const MIN_ACTIVE_BAND_MEAN = 14;

/**
 * Precompute frame-to-frame temporal deltas and per-frame activity flags.
 */
function buildFeatures(data, frameCount) {
  const deltas = new Float32Array(frameCount * FP_BANDS);
  const active = new Uint8Array(frameCount);

  for (let t = 0; t < frameCount; t++) {
    const off = t * FP_BANDS;
    let sum = 0;
    for (let k = 0; k < FP_BANDS; k++) {
      sum += data[off + k];
      deltas[off + k] = t > 0 ? data[off + k] - data[off - FP_BANDS + k] : 0;
    }
    active[t] = sum / FP_BANDS >= MIN_ACTIVE_BAND_MEAN ? 1 : 0;
  }

  return { deltas, active };
}

/**
 * Compute Pearson correlation between two flattened slices of length `len`
 * starting at `offA` and `offB`.
 */
function pearsonSlice(arrA, offA, arrB, offB, len) {
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < len; i++) {
    sumA += arrA[offA + i];
    sumB += arrB[offB + i];
  }
  const meanA = sumA / len;
  const meanB = sumB / len;

  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < len; i++) {
    const da = arrA[offA + i] - meanA;
    const db = arrB[offB + i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }

  const denom = Math.sqrt(varA * varB);
  if (denom < 1e-6) return 0;
  return cov / denom;
}

/**
 * Match the opening audio fingerprint of episode N against the ending canon tail
 * fingerprint of episode N-1.
 */
export function matchRecapAudio(prevTail, currHead, opts = {}) {
  if (!prevTail?.data || !currHead?.data) return null;
  const step = prevTail.stepSec || FP_STEP_SEC;
  if ((currHead.stepSec || FP_STEP_SEC) !== step) return null;

  const prevFrames = Math.floor(prevTail.data.length / FP_BANDS);
  const currFrames = Math.floor(currHead.data.length / FP_BANDS);

  const minWindowSec = opts.minWindowSec ?? 8.0;
  const minWindowFrames = Math.max(8, Math.round(minWindowSec / step));
  const maxStartSec = opts.maxStartSec ?? 45.0;
  const minSpecCorr = opts.minSpecCorr ?? 0.84;
  const minDeltaCorr = opts.minDeltaCorr ?? 0.78;
  const minActiveRatio = opts.minActiveRatio ?? 0.75;

  if (prevFrames < minWindowFrames || currFrames < minWindowFrames) return null;

  const pData = prevTail.data;
  const cData = currHead.data;
  const pFeat = buildFeatures(pData, prevFrames);
  const cFeat = buildFeatures(cData, currFrames);

  const maxCurrStartFrame = Math.min(
    currFrames - minWindowFrames,
    Math.floor(Math.max(0, maxStartSec - (currHead.startSec || 0)) / step)
  );

  const winLen = minWindowFrames * FP_BANDS;
  let best = null;

  for (let cStart = 0; cStart <= maxCurrStartFrame; cStart += 2) {
    let cActive = 0;
    for (let k = 0; k < minWindowFrames; k++) cActive += cFeat.active[cStart + k];
    if (cActive / minWindowFrames < minActiveRatio) continue;

    for (let pStart = 0; pStart <= prevFrames - minWindowFrames; pStart += 2) {
      let bothActive = 0;
      for (let k = 0; k < minWindowFrames; k++) {
        if (cFeat.active[cStart + k] && pFeat.active[pStart + k]) bothActive++;
      }
      if (bothActive / minWindowFrames < minActiveRatio) continue;

      const deltaCorr = pearsonSlice(cFeat.deltas, cStart * FP_BANDS, pFeat.deltas, pStart * FP_BANDS, winLen);
      if (deltaCorr < minDeltaCorr) continue;

      const specCorr = pearsonSlice(cData, cStart * FP_BANDS, pData, pStart * FP_BANDS, winLen);
      if (specCorr < minSpecCorr) continue;

      let bestC = cStart;
      let bestP = pStart;
      let bestAnchorCorr = (specCorr + deltaCorr) * 0.5;

      for (let dc = -1; dc <= 1; dc++) {
        for (let dp = -1; dp <= 1; dp++) {
          const cc = cStart + dc;
          const pp = pStart + dp;
          if (cc < 0 || pp < 0 || cc + minWindowFrames > currFrames || pp + minWindowFrames > prevFrames) continue;
          const sc = pearsonSlice(cData, cc * FP_BANDS, pData, pp * FP_BANDS, winLen);
          const dcr = pearsonSlice(cFeat.deltas, cc * FP_BANDS, pFeat.deltas, pp * FP_BANDS, winLen);
          const combined = (sc + dcr) * 0.5;
          if (combined > bestAnchorCorr) {
            bestAnchorCorr = combined;
            bestC = cc;
            bestP = pp;
          }
        }
      }

      while (bestC > 0 && bestP > 0) {
        const scBack = pearsonSlice(cData, (bestC - 1) * FP_BANDS, pData, (bestP - 1) * FP_BANDS, FP_BANDS * 4);
        if (scBack >= minSpecCorr - 0.05 && cFeat.active[bestC - 1] && pFeat.active[bestP - 1]) {
          bestC--;
          bestP--;
        } else {
          break;
        }
      }

      let runFrames = minWindowFrames;
      const chunkFrames = 4;
      let missStreak = 0;

      while (bestC + runFrames + chunkFrames <= currFrames && bestP + runFrames + chunkFrames <= prevFrames) {
        const sc = pearsonSlice(
          cData,
          (bestC + runFrames) * FP_BANDS,
          pData,
          (bestP + runFrames) * FP_BANDS,
          chunkFrames * FP_BANDS
        );
        if (sc >= minSpecCorr - 0.08) {
          runFrames += chunkFrames;
          missStreak = 0;
        } else {
          missStreak++;
          if (missStreak >= 2) break;
          runFrames += chunkFrames;
        }
      }

      const effectiveFrames = Math.max(minWindowFrames, runFrames - missStreak * chunkFrames);
      const fullSpecCorr = pearsonSlice(cData, bestC * FP_BANDS, pData, bestP * FP_BANDS, effectiveFrames * FP_BANDS);
      const fullDeltaCorr = pearsonSlice(cFeat.deltas, bestC * FP_BANDS, pFeat.deltas, bestP * FP_BANDS, effectiveFrames * FP_BANDS);
      const confidence = (fullSpecCorr + fullDeltaCorr) * 0.5;

      const score = confidence * (1 + effectiveFrames / 80) - bestC * 0.001;
      if (fullSpecCorr >= minSpecCorr && fullDeltaCorr >= minDeltaCorr && (!best || score > best.score)) {
        best = {
          cStart: bestC,
          pStart: bestP,
          effectiveFrames,
          confidence,
          score
        };
      }
    }
  }

  if (!best) return null;

  const currMatchStartSec = (currHead.startSec || 0) + best.cStart * step;
  const currMatchEndSec = currMatchStartSec + best.effectiveFrames * step;
  const prevMatchStartSec = (prevTail.startSec || 0) + best.pStart * step;
  const prevMatchEndSec = prevMatchStartSec + best.effectiveFrames * step;

  const prevCanonEnd = prevTail.endSec || ((prevTail.startSec || 0) + prevFrames * step);
  const remainingPrevCanon = Math.max(0, prevCanonEnd - prevMatchStartSec);
  const estimatedRecapEndSec = Math.round((currMatchStartSec + remainingPrevCanon) * 100) / 100;

  return {
    currMatchStartSec: Math.round(currMatchStartSec * 100) / 100,
    currMatchEndSec: Math.round(currMatchEndSec * 100) / 100,
    prevMatchStartSec: Math.round(prevMatchStartSec * 100) / 100,
    prevMatchEndSec: Math.round(prevMatchEndSec * 100) / 100,
    estimatedRecapEndSec,
    matchedDurationSec: Math.round(best.effectiveFrames * step * 100) / 100,
    confidence: Math.round(best.confidence * 1000) / 1000
  };
}

/**
 * Match a rolling live audio window against one or more saved season Opening/Ending fingerprints.
 * Used when an episode lacks DB timestamps (e.g., brand-new simulcast or unindexed anime).
 *
 * @param {Array<{ data: number[], stepSec: number, themeDuration: number, offsetFromThemeStart?: number, tag?: string }>} refThemes
 * @param {{ startSec: number, stepSec: number, data: number[] }} liveWindow
 * @param {object} [opts]
 */
export function matchThemeAudio(refThemes, liveWindow, opts = {}) {
  if (!Array.isArray(refThemes) || refThemes.length === 0 || !liveWindow?.data) return null;
  const step = liveWindow.stepSec || FP_STEP_SEC;
  const liveFrames = Math.floor(liveWindow.data.length / FP_BANDS);
  const minWindowSec = opts.minWindowSec ?? 6.5;
  const winFrames = Math.max(6, Math.round(minWindowSec / step));
  const minSpecCorr = opts.minSpecCorr ?? 0.83;
  const minDeltaCorr = opts.minDeltaCorr ?? 0.76;
  const minActiveRatio = opts.minActiveRatio ?? 0.75;
  const minThemeDuration = opts.minThemeDuration ?? 55;
  const defaultThemeDuration = opts.defaultThemeDuration ?? 90;

  if (liveFrames < winFrames) return null;

  const lData = liveWindow.data;
  const lFeat = buildFeatures(lData, liveFrames);
  const winLen = winFrames * FP_BANDS;

  // Scan full offline window when scanFullWindow is true; otherwise focus on the most recent window
  const lStartMin = opts.scanFullWindow ? 0 : Math.max(0, liveFrames - winFrames - 10);
  const lStartMax = liveFrames - winFrames;

  let best = null;

  for (const ref of refThemes) {
    if (!ref?.data || (ref.stepSec || FP_STEP_SEC) !== step) continue;
    const refFrames = Math.floor(ref.data.length / FP_BANDS);
    if (refFrames < winFrames) continue;

    const rData = ref.data;
    const rFeat = buildFeatures(rData, refFrames);

    for (let lStart = lStartMin; lStart <= lStartMax; lStart += 2) {
      let lAct = 0;
      for (let k = 0; k < winFrames; k++) lAct += lFeat.active[lStart + k];
      if (lAct / winFrames < minActiveRatio) continue;

      for (let rStart = 0; rStart <= refFrames - winFrames; rStart += 1) {
        let bothAct = 0;
        for (let k = 0; k < winFrames; k++) {
          if (lFeat.active[lStart + k] && rFeat.active[rStart + k]) bothAct++;
        }
        if (bothAct / winFrames < minActiveRatio) continue;

        const dCorr = pearsonSlice(lFeat.deltas, lStart * FP_BANDS, rFeat.deltas, rStart * FP_BANDS, winLen);
        if (dCorr < minDeltaCorr) continue;

        const sCorr = pearsonSlice(lData, lStart * FP_BANDS, rData, rStart * FP_BANDS, winLen);
        if (sCorr < minSpecCorr) continue;

        // 1-frame local refinement
        let bestL = lStart;
        let bestR = rStart;
        let bestConf = (sCorr + dCorr) * 0.5;
        for (let dl = -1; dl <= 1; dl++) {
          for (let dr = -1; dr <= 1; dr++) {
            const ll = lStart + dl;
            const rr = rStart + dr;
            if (ll < 0 || rr < 0 || ll + winFrames > liveFrames || rr + winFrames > refFrames) continue;
            const sc = pearsonSlice(lData, ll * FP_BANDS, rData, rr * FP_BANDS, winLen);
            const dc = pearsonSlice(lFeat.deltas, ll * FP_BANDS, rFeat.deltas, rr * FP_BANDS, winLen);
            const c = (sc + dc) * 0.5;
            if (sc >= minSpecCorr && dc >= minDeltaCorr && c > bestConf) {
              bestConf = c;
              bestL = ll;
              bestR = rr;
            }
          }
        }

        if (!best || bestConf > best.confidence) {
          const liveTimeSec = (liveWindow.startSec || 0) + bestL * step;
          const themeOffsetSec = (ref.offsetFromThemeStart || 0) + bestR * step;
          const detectedStartSec = Math.max(0, liveTimeSec - themeOffsetSec);
          const themeDuration =
            Number.isFinite(ref.themeDuration) && ref.themeDuration >= minThemeDuration
              ? ref.themeDuration
              : defaultThemeDuration;
          const predictedEndSec = detectedStartSec + themeDuration;

          best = {
            tag: ref.tag || 'default',
            detectedStartSec: Math.round(detectedStartSec * 100) / 100,
            predictedEndSec: Math.round(predictedEndSec * 100) / 100,
            themeDuration: Math.round(themeDuration * 100) / 100,
            matchedOffsetSec: Math.round(themeOffsetSec * 100) / 100,
            confidence: Math.round(bestConf * 1000) / 1000
          };
        }
      }
    }
  }

  return best;
}
