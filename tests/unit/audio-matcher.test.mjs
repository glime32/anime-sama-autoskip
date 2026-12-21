import test from 'node:test';
import assert from 'node:assert/strict';
import { matchRecapAudio, matchThemeAudio, FP_BANDS } from '../../src/timestamps/audio-matcher.js';

// Deterministic xorshift32 PRNG for realistic non-periodic spectral trajectories
function makeRng(seed) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0xffffffff;
  };
}

function buildTrack(frameCount, seed) {
  const rng = makeRng(seed);
  const data = [];
  for (let i = 0; i < frameCount; i++) {
    for (let k = 0; k < FP_BANDS; k++) {
      // Realistic positive spectral band energies (30..230)
      data.push(Math.round(30 + rng() * 200));
    }
  }
  return data;
}

test('Audio matcher detects a 45s recap from end of previous episode with noise & volume scaling', () => {
  // Prev episode tail: 180s (360 frames) from 1130s to 1310s
  const prevData = buildTrack(360, 12345);
  // Current episode head: 2s quiet + 45s matching last 45s of prev episode (frames 270..360) with 0.85x gain + noise + 15s new canon
  const currData = [];
  for (let i = 0; i < 4; i++) currData.push(5, 5, 5, 5, 5, 5, 5, 5); // 2s quiet
  const noiseRng = makeRng(999);
  for (let i = 270; i < 360; i++) {
    for (let k = 0; k < FP_BANDS; k++) {
      const noise = Math.round((noiseRng() - 0.5) * 18);
      const scaled = Math.round(prevData[i * FP_BANDS + k] * 0.85) + noise;
      currData.push(Math.max(0, Math.min(255, scaled)));
    }
  }
  const newCanon = buildTrack(30, 77777);
  currData.push(...newCanon);

  const res = matchRecapAudio(
    { startSec: 1130, endSec: 1310, stepSec: 0.5, bands: FP_BANDS, data: prevData },
    { startSec: 0, stepSec: 0.5, bands: FP_BANDS, data: currData }
  );

  assert.ok(res !== null, 'should detect recap match');
  assert.ok(res.currMatchStartSec >= 1.5 && res.currMatchStartSec <= 3.0, `start=${res.currMatchStartSec}`);
  assert.ok(res.estimatedRecapEndSec >= 45.5 && res.estimatedRecapEndSec <= 48.5, `end=${res.estimatedRecapEndSec}`);
  assert.ok(res.confidence >= 0.9, `conf=${res.confidence}`);
});

test('Audio matcher NEVER false-matches unrelated positive-spectrum cold open or silence', () => {
  const prevData = buildTrack(240, 11111);
  const unrelatedCurr = buildTrack(120, 88888);
  const silentPrev = new Array(240 * FP_BANDS).fill(4);
  const silentCurr = new Array(120 * FP_BANDS).fill(4);

  const resUnrelated = matchRecapAudio(
    { startSec: 1190, endSec: 1310, stepSec: 0.5, bands: FP_BANDS, data: prevData },
    { startSec: 0, stepSec: 0.5, bands: FP_BANDS, data: unrelatedCurr }
  );
  assert.equal(resUnrelated, null);

  const resSilent = matchRecapAudio(
    { startSec: 1190, endSec: 1310, stepSec: 0.5, bands: FP_BANDS, data: silentPrev },
    { startSec: 0, stepSec: 0.5, bands: FP_BANDS, data: silentCurr }
  );
  assert.equal(resSilent, null);
});

test('Theme audio matcher detects an Opening within ~7s and predicts exact 90s end', () => {
  // Reference 20s OP fingerprint (40 frames)
  const opRefData = buildTrack(40, 424242);
  // Live rolling window starting at t=115s: 5s canon (10 frames) + 12s OP starting at t=120s (24 frames) with gain+noise
  const liveData = buildTrack(10, 99991);
  const rng = makeRng(31415);
  for (let i = 0; i < 24; i++) {
    for (let k = 0; k < FP_BANDS; k++) {
      const noise = Math.round((rng() - 0.5) * 16);
      liveData.push(Math.max(0, Math.min(255, Math.round(opRefData[i * FP_BANDS + k] * 0.9) + noise)));
    }
  }

  const res = matchThemeAudio(
    [{ tag: 'op1', stepSec: 0.5, themeDuration: 90, offsetFromThemeStart: 0, data: opRefData }],
    { startSec: 115, stepSec: 0.5, data: liveData }
  );

  assert.ok(res !== null, 'must detect OP song');
  assert.ok(Math.abs(res.detectedStartSec - 120) <= 1.0, `detectedStart=${res.detectedStartSec}`);
  assert.ok(Math.abs(res.predictedEndSec - 210) <= 1.0, `predictedEnd=${res.predictedEndSec}`);
  assert.ok(res.confidence >= 0.88, `conf=${res.confidence}`);

  // Unrelated dialogue must NOT match
  const unrelated = matchThemeAudio(
    [{ tag: 'op1', stepSec: 0.5, themeDuration: 90, offsetFromThemeStart: 0, data: opRefData }],
    { startSec: 50, stepSec: 0.5, data: buildTrack(40, 654321) }
  );
  assert.equal(unrelated, null);
});

test('Offline full-window theme matcher detects an 8s Intermission eyecatch jingle with exact 8s duration', () => {
  // Reference 8s eyecatch jingle (16 frames)
  const jingleRef = buildTrack(16, 551122);
  // Offline 20s mid-episode slice starting at 712s: 6s canon (12 frames) + 8s jingle at 718..726s (16 frames) + 6s canon (12 frames)
  const sliceData = [...buildTrack(12, 102030), ...jingleRef, ...buildTrack(12, 405060)];
  const res = matchThemeAudio(
    [{ tag: 'ep10', stepSec: 0.5, themeDuration: 8.0, offsetFromThemeStart: 0, data: jingleRef }],
    { startSec: 712, stepSec: 0.5, data: sliceData },
    { scanFullWindow: true, minWindowSec: 4.0, minSpecCorr: 0.78, minDeltaCorr: 0.72, minThemeDuration: 3, defaultThemeDuration: 8 }
  );
  assert.ok(res !== null, 'must detect 8s eyecatch jingle across full offline window');
  assert.ok(Math.abs(res.detectedStartSec - 718) <= 0.5, `start=${res.detectedStartSec}`);
  assert.ok(Math.abs(res.predictedEndSec - 726) <= 0.5, `end=${res.predictedEndSec}`);
});
