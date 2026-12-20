/**
 * ISOLATED-world controller inside video player iframes embedded in anime-sama.*.
 *
 * Manages:
 * - Preload mode (warm buffer -> pre-seek past t=0 recap/OP -> pause -> 0% GPU/CPU until swap)
 * - Active mode skip state machine (Recap, Opening, Ending, Post-Credits protection, Preview)
 * - Post-OP HLS prefetch trigger & Next-Episode preload trigger
 * - Lightweight 2 Hz WebAudio AnalyserNode for:
 *     (a) Cross-episode Recap detection (end of Ep N-1 vs start of Ep N)
 *     (b) In-season OP/ED audio detection when DB timestamps are missing (brand-new / unindexed episodes)
 * - Silent one-time per-season OP/ED fingerprint learning from HLS segments
 * - Volume/mute & quality preservation
 */
(() => {
  'use strict';

  if (window === window.top) return;
  const origins = window.location.ancestorOrigins;
  const topOrigin = origins && origins.length > 0 ? origins[origins.length - 1] : '';
  const ref = document.referrer || '';
  const isAnimeSamaTop =
    /^https?:\/\/([^/]+\.)?anime-sama\.[a-z]+$/i.test(topOrigin) ||
    /^https?:\/\/([^/]+\.)?anime-sama\.[a-z]+\//i.test(ref);
  if (!isAnimeSamaTop) return;

  const MAIN_CH = 'AS_PLAYER_MAIN';
  const HOST_CH = 'AS_IFRAME_HOST';
  const TARGET_ORIGIN = /^https?:\/\/([^/]+\.)?anime-sama\.[a-z]+$/i.test(topOrigin) ? topOrigin : '*';

  const frameId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let isPreloadFrame = window.name === 'as-preload-frame';

  let videoEl = null;
  let mo = null;
  let state = {
    settings: null,
    timestamps: null,
    descriptor: null,
    playerPrefs: null,
    hasNextEpisode: false,
    hasNextSeason: false,
    hasThemeFp: { op: false, ed: false },
    preloadTargetStart: 0
  };

  let guards = resetGuards();
  let lastTickTs = 0;
  let lastObservedTime = 0;
  let applyingSavedVolume = false;
  let siteIntroActive = false;
  let activeEpisodeIndex = null;
  let qualityApplied = false;
  let durationReported = 0;

  // Audio fingerprinter state (2 Hz, 8 log bands)
  const FP_BANDS = 8;
  const FP_STEP_MS = 500;
  let audioCtx = null;
  let analyser = null;
  let freqBins = null;
  let fpInterval = null;
  let headFp = { startSec: null, data: [] };
  let tailFp = { startSec: null, endSec: null, data: [] };
  let liveThemeRing = { startSec: null, data: [] }; // Rolling 24s window (48 frames) for live OP/ED audio fallback
  let tailSaved = false;
  let lastRecapMatchCheckTs = 0;
  let recapMatchInFlight = false;
  let audioRecapMatched = false;
  let lastThemeMatchCheckTs = 0;
  let themeMatchInFlight = false;
  let themeExtractScheduled = false;

  function resetGuards() {
    return {
      recapSkipped: false,
      recapUndone: false,
      opSkipped: false,
      opUndone: false,
      edHandled: false,
      edUndone: false,
      postCreditsNextTriggered: false,
      nextEpisodeTriggered: false,
      postRecapPrefetched: false,
      postOpPrefetched: false,
      nextPreloadRequested: false,
      preloadReadySent: false,
      activePromptKind: null
    };
  }

  function postToMain(action, payload) {
    window.postMessage({ channel: MAIN_CH, dir: 'to-main', action, payload }, '*');
  }

  function postToHost(event, payload) {
    try {
      window.top.postMessage({ channel: HOST_CH, frameId, isPreload: isPreloadFrame, event, payload }, TARGET_ORIGIN);
    } catch {}
  }

  function findVideo() {
    const v = document.querySelector('video');
    if (v && v !== videoEl) attachVideo(v);
    return videoEl;
  }

  function applySavedPlayerPrefs() {
    if (isPreloadFrame || !state.playerPrefs || !state.settings) return;
    if (state.settings.preserveVolume && typeof state.playerPrefs.volume === 'number') {
      applyingSavedVolume = true;
      postToMain('SET_VOLUME', {
        volume: state.playerPrefs.volume,
        muted: Boolean(state.playerPrefs.muted)
      });
      setTimeout(() => { applyingSavedVolume = false; }, 350);
    }
    if (state.settings.preserveQuality && state.playerPrefs.qualityHeight && !qualityApplied) {
      postToMain('SET_QUALITY', { height: state.playerPrefs.qualityHeight });
      qualityApplied = true;
    }
  }

  function clearPromptIfActive() {
    if (guards.activePromptKind) {
      guards.activePromptKind = null;
      postToHost('HIDE_SKIP_PROMPT', {});
    }
  }

  function triggerNextEpisode(reason) {
    if (guards.nextEpisodeTriggered || isPreloadFrame) return;
    guards.nextEpisodeTriggered = true;
    saveTailFingerprintIfReady();
    clearPromptIfActive();
    postToHost('REQUEST_NEXT_EPISODE', { reason });
  }

  function executeSeek(targetSec, kind, label, prevTime) {
    clearPromptIfActive();
    postToMain('SEEK', { time: targetSec });
    postToHost('SKIP_EXECUTED', {
      kind,
      label,
      from: Math.round(prevTime * 100) / 100,
      to: Math.round(targetSec * 100) / 100
    });
  }

  // Lazily extract a 20s audio fingerprint of verified OP/ED once per season (zero startup overhead)
  function scheduleSilentThemeLearning() {
    if (isPreloadFrame || themeExtractScheduled || !state.settings?.audioThemeDetection) return;
    const ts = state.timestamps;
    if (!ts || !state.descriptor?.seasonKey) return;

    const needOp = Boolean(ts.opening && !state.hasThemeFp?.op);
    const needEd = Boolean(ts.ending && !state.hasThemeFp?.ed);
    if (!needOp && !needEd) return;

    themeExtractScheduled = true;
    setTimeout(() => {
      if (isPreloadFrame) return;
      if (needOp && state.timestamps?.opening) {
        postToMain('EXTRACT_THEME_FP', {
          kind: 'op',
          startSec: state.timestamps.opening.start,
          endSec: state.timestamps.opening.end,
          tag: `ep${state.descriptor?.episode || 1}`
        });
      }
      if (needEd && state.timestamps?.ending) {
        setTimeout(() => {
          if (!isPreloadFrame && state.timestamps?.ending) {
            postToMain('EXTRACT_THEME_FP', {
              kind: 'ed',
              startSec: state.timestamps.ending.start,
              endSec: state.timestamps.ending.end,
              tag: `ep${state.descriptor?.episode || 1}`
            });
          }
        }, 2500);
      }
    }, 4500);
  }

  // --- Preload Mode Lifecycle ---
  let preloadSeekDone = false;
  let preloadAbortTimer = null;

  function drivePreloadMode() {
    if (!isPreloadFrame || !videoEl || guards.preloadReadySent) return;

    // Dismiss Vidmoly's "Reprendre la lecture ?" modal in preload frames so it buffers from targetStart cleanly
    if (document.getElementById('resume-overlay')) {
      postToMain('DISMISS_RESUME_PROMPT', {});
    }

    if (!videoEl.muted || videoEl.volume !== 0) {
      videoEl.muted = true;
      videoEl.volume = 0;
      postToMain('SET_VOLUME', { volume: 0, muted: true });
    }

    const targetStart = Math.max(0, Number(state.preloadTargetStart) || 0);

    if (videoEl.readyState < 2 && videoEl.paused) {
      postToMain('PLAY', {});
    }

    if (videoEl.readyState >= 1 && targetStart > 2 && !preloadSeekDone) {
      preloadSeekDone = true;
      postToMain('SEEK', { time: targetStart });
      return;
    }

    let bufferedAhead = 0;
    try {
      const ct = videoEl.currentTime;
      for (let i = 0; i < videoEl.buffered.length; i++) {
        const s = videoEl.buffered.start(i);
        const e = videoEl.buffered.end(i);
        if (ct >= s - 1 && ct <= e + 0.5) {
          bufferedAhead = Math.max(bufferedAhead, e - ct);
        }
      }
    } catch {}

    const atTarget = targetStart <= 2 || Math.abs(videoEl.currentTime - targetStart) < 5;
    if (videoEl.readyState >= 3 && bufferedAhead >= 4 && atTarget) {
      postToMain('PAUSE', {});
      videoEl.pause();
      guards.preloadReadySent = true;
      if (preloadAbortTimer) {
        clearTimeout(preloadAbortTimer);
        preloadAbortTimer = null;
      }
      postToHost('PRELOAD_READY', {
        duration: Number.isFinite(videoEl.duration) ? videoEl.duration : null,
        bufferedAhead: Math.round(bufferedAhead * 10) / 10,
        startSec: Math.round(videoEl.currentTime * 10) / 10
      });
    }
  }

  function startPreloadSafetyTimeout() {
    if (!isPreloadFrame || preloadAbortTimer) return;
    preloadAbortTimer = setTimeout(() => {
      if (!isPreloadFrame || guards.preloadReadySent) return;
      if (videoEl) {
        postToMain('PAUSE', {});
        videoEl.pause();
      }
      guards.preloadReadySent = true;
      postToHost('PRELOAD_READY', {
        duration: videoEl && Number.isFinite(videoEl.duration) ? videoEl.duration : null,
        bufferedAhead: 0,
        fallbackTimeout: true
      });
    }, 10000);
  }

  // --- Lightweight WebAudio 2 Hz Fingerprinter (Recaps + Missing OP/ED Fallback) ---
  function initAudioFingerprinter() {
    if (audioCtx || !videoEl || isPreloadFrame) return;
    if (!state.settings?.audioRecapDetection && !state.settings?.audioThemeDetection) return;
    const src = videoEl.currentSrc || videoEl.src || '';
    const safeOrigin = src.startsWith('blob:') || src.startsWith(location.origin);
    if (!safeOrigin) return;

    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextCtor) return;
      audioCtx = new AudioContextCtor();
      const source = audioCtx.createMediaElementSource(videoEl);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.35;
      source.connect(analyser);
      analyser.connect(audioCtx.destination);
      freqBins = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      audioCtx = null;
      analyser = null;
    }
  }

  function sampleAudioBands() {
    if (!analyser || !freqBins || !audioCtx) return null;
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
      return null;
    }
    analyser.getByteFrequencyData(freqBins);
    const sr = audioCtx.sampleRate || 48000;
    const binHz = sr / (analyser.fftSize || 1024);
    const edges = [80, 150, 260, 440, 740, 1200, 2000, 3000, 4200];
    const out = new Array(FP_BANDS);

    for (let b = 0; b < FP_BANDS; b++) {
      const lo = Math.max(1, Math.floor(edges[b] / binHz));
      const hi = Math.min(freqBins.length - 1, Math.max(lo + 1, Math.ceil(edges[b + 1] / binHz)));
      let sum = 0;
      for (let i = lo; i <= hi; i++) sum += freqBins[i];
      out[b] = Math.round(sum / (hi - lo + 1));
    }
    return out;
  }

  function saveTailFingerprintIfReady() {
    if (tailSaved || tailFp.data.length < FP_BANDS * 20) return;
    const desc = state.descriptor;
    if (!desc?.seasonKey || !Number.isInteger(desc.episode)) return;
    tailSaved = true;
    const key = `${desc.seasonKey}:e${desc.episode}`;
    postToHost('SAVE_RECAP_FP', {
      key,
      fingerprint: {
        startSec: tailFp.startSec,
        endSec: tailFp.endSec,
        stepSec: 0.5,
        bands: FP_BANDS,
        data: tailFp.data
      }
    });
  }

  function stopFingerprintSampler() {
    if (fpInterval) {
      clearInterval(fpInterval);
      fpInterval = null;
    }
    if (audioCtx && audioCtx.state === 'running') {
      audioCtx.suspend().catch(() => {});
    }
  }

  function startFingerprintSampler() {
    if (fpInterval || isPreloadFrame) return;
    if (!state.settings?.audioRecapDetection && !state.settings?.audioThemeDetection) return;
    fpInterval = setInterval(() => {
      if (isPreloadFrame || !videoEl || videoEl.paused || document.hidden) return;
      const dur = videoEl.duration;
      if (!Number.isFinite(dur) || dur < 300) return;

      const t = videoEl.currentTime;
      const ts = state.timestamps;

      const needHeadRecap =
        state.settings?.audioRecapDetection &&
        !ts?.recap &&
        !audioRecapMatched &&
        !guards.recapSkipped &&
        !guards.recapUndone &&
        (state.descriptor?.episode || 0) > 1 &&
        t <= 145;

      const tailEnd = ts?.ending ? ts.ending.start : dur - 95;
      const tailStart = Math.max(0, tailEnd - 180);
      const inTail = state.settings?.audioRecapDetection && t >= tailStart && t <= tailEnd - 1 && !tailSaved;

      const needLiveOp =
        state.settings?.audioThemeDetection &&
        !ts?.opening &&
        !guards.opSkipped &&
        !guards.opUndone &&
        state.hasThemeFp?.op &&
        t <= dur * 0.55;

      const needLiveEd =
        state.settings?.audioThemeDetection &&
        !ts?.ending &&
        !guards.edHandled &&
        !guards.edUndone &&
        state.hasThemeFp?.ed &&
        t >= dur * 0.65;

      if (!needHeadRecap && !inTail && !needLiveOp && !needLiveEd) {
        if (t > tailEnd - 1 && !tailSaved && tailFp.data.length >= FP_BANDS * 20) {
          saveTailFingerprintIfReady();
        }
        // Suspend WebAudio graph during the silent middle of the episode -> 0% audio DSP overhead
        if (audioCtx && audioCtx.state === 'running') {
          audioCtx.suspend().catch(() => {});
        }
        return;
      }

      if (!analyser) initAudioFingerprinter();
      const bands = sampleAudioBands();
      if (!bands) return;

      const now = Date.now();

      if (needHeadRecap) {
        if (headFp.startSec === null) headFp.startSec = Math.round(t * 2) / 2;
        if (headFp.data.length < FP_BANDS * 300) {
          for (let k = 0; k < FP_BANDS; k++) headFp.data.push(bands[k]);
        }
        if (!recapMatchInFlight && headFp.data.length >= FP_BANDS * 17 && now - lastRecapMatchCheckTs >= 2000) {
          lastRecapMatchCheckTs = now;
          recapMatchInFlight = true;
          const desc = state.descriptor;
          const prevKey = `${desc.seasonKey}:e${desc.episode - 1}`;
          postToHost('MATCH_RECAP_FP', {
            prevKey,
            currHead: { startSec: headFp.startSec, stepSec: 0.5, bands: FP_BANDS, data: headFp.data },
            opStartSec: ts?.opening ? ts.opening.start : null
          });
        }
      }

      if (inTail) {
        if (tailFp.startSec === null) tailFp.startSec = Math.round(t * 2) / 2;
        tailFp.endSec = Math.round(t * 2) / 2 + 0.5;
        if (tailFp.data.length < FP_BANDS * 380) {
          for (let k = 0; k < FP_BANDS; k++) tailFp.data.push(bands[k]);
        }
      }

      if (needLiveOp || needLiveEd) {
        // Keep rolling 24s buffer (48 frames)
        const expectedT = liveThemeRing.startSec !== null
          ? liveThemeRing.startSec + (liveThemeRing.data.length / FP_BANDS) * 0.5
          : t;
        if (liveThemeRing.startSec === null || Math.abs(t - expectedT) > 2.5) {
          liveThemeRing = { startSec: Math.round(t * 2) / 2, data: [] };
        }
        for (let k = 0; k < FP_BANDS; k++) liveThemeRing.data.push(bands[k]);
        const maxFloats = FP_BANDS * 48;
        if (liveThemeRing.data.length > maxFloats) {
          const dropFrames = (liveThemeRing.data.length - maxFloats) / FP_BANDS;
          liveThemeRing.data.splice(0, dropFrames * FP_BANDS);
          liveThemeRing.startSec = Math.round((liveThemeRing.startSec + dropFrames * 0.5) * 2) / 2;
        }

        if (!themeMatchInFlight && liveThemeRing.data.length >= FP_BANDS * 14 && now - lastThemeMatchCheckTs >= 2000) {
          lastThemeMatchCheckTs = now;
          themeMatchInFlight = true;
          postToHost('MATCH_THEME_FP', {
            seasonKey: state.descriptor?.seasonKey,
            kind: needLiveEd ? 'ed' : 'op',
            liveWindow: { startSec: liveThemeRing.startSec, stepSec: 0.5, data: liveThemeRing.data }
          });
        }
      }
    }, FP_STEP_MS);
  }

  // --- Core Active Playback State Machine ---
  function onTimeUpdate() {
    if (!videoEl) return;
    if (isPreloadFrame) {
      drivePreloadMode();
      return;
    }

    const now = performance.now();
    if (now - lastTickTs < 180) return;
    lastTickTs = now;

    const settings = state.settings;
    if (!settings || !settings.enabled) return;

    const t = videoEl.currentTime;
    const dur = videoEl.duration;
    if (!Number.isFinite(t) || !Number.isFinite(dur) || dur < 120) return;

    // Respect manual backward scrub: if user explicitly scrubbed back into an OP/Recap/ED from after it, don't force-skip again
    const prevT = lastObservedTime;
    lastObservedTime = t;
    if (state.timestamps && prevT - t > 4) {
      const tsCheck = state.timestamps;
      if (tsCheck.opening && prevT >= tsCheck.opening.end - 5 && t >= tsCheck.opening.start - 2 && t < tsCheck.opening.end - 2) {
        guards.opUndone = true;
      }
      if (tsCheck.recap && prevT >= tsCheck.recap.end - 5 && t >= tsCheck.recap.start && t < tsCheck.recap.end - 2) {
        guards.recapUndone = true;
      }
      if (tsCheck.ending && prevT >= tsCheck.ending.end - 5 && t >= tsCheck.ending.start - 2 && t < tsCheck.ending.end - 2) {
        guards.edUndone = true;
      }
    }

    if (Math.abs(dur - durationReported) > 2) {
      durationReported = dur;
      postToHost('VIDEO_METADATA', { duration: dur });
    }

    const ts = state.timestamps;
    if (!ts) {
      if (
        settings.preloadNextEpisode &&
        state.hasNextEpisode &&
        !guards.nextPreloadRequested &&
        t >= dur - Math.max(settings.preloadLeadSeconds, 45) - 60
      ) {
        guards.nextPreloadRequested = true;
        postToHost('TRIGGER_PRELOAD_NEXT', { reason: 'no_timestamps_fallback' });
      }
      return;
    }

    // 1. Trigger Post-OP HLS Segment Prefetch (~22s before OP starts)
    if (
      settings.preloadPostOpening &&
      ts.opening &&
      !guards.postOpPrefetched &&
      !guards.opSkipped &&
      t >= Math.max(0, ts.opening.start - 22) &&
      t < ts.opening.start + 3
    ) {
      guards.postOpPrefetched = true;
      postToMain('PREFETCH_HLS_AT', {
        time: ts.opening.end + (settings.openingEndMargin || 0.15),
        count: 2
      });
    }

    // Also prefetch post-recap immediately if episode starts inside recap
    if (
      settings.preloadPostOpening &&
      ts.recap &&
      !guards.postRecapPrefetched &&
      !guards.recapSkipped &&
      t <= ts.recap.start + 8
    ) {
      const mergeOp = Boolean(ts.recap.mergesIntoOp && settings.skipOpening === 'auto' && ts.opening);
      const target = mergeOp
        ? ts.opening.end + (settings.openingEndMargin || 0.15)
        : ts.recap.end;
      guards.postRecapPrefetched = true;
      if (mergeOp) guards.postOpPrefetched = true;
      postToMain('PREFETCH_HLS_AT', { time: target, count: 2 });
    }

    // 2. Trigger Next-Episode Preloader (~preloadLeadSeconds before ED start, only while actively playing & visible)
    const leadSec = Math.max(15, Math.min(120, Number(settings.preloadLeadSeconds) || 45));
    const preloadAnchor = ts.ending ? ts.ending.start : dur - 95;
    if (
      settings.preloadNextEpisode &&
      state.hasNextEpisode &&
      !guards.nextPreloadRequested &&
      !videoEl.paused &&
      !document.hidden &&
      t >= Math.max(0, preloadAnchor - leadSec) &&
      t < preloadAnchor - 2
    ) {
      guards.nextPreloadRequested = true;
      postToHost('TRIGGER_PRELOAD_NEXT', { anchorSec: preloadAnchor });
    }

    // 3. Start Recap Skip
    if (ts.recap && settings.skipRecap !== 'off' && !guards.recapSkipped && !guards.recapUndone) {
      if (t >= ts.recap.start && t < ts.recap.end - 2.0) {
        const mergeOp = Boolean(ts.recap.mergesIntoOp && settings.skipOpening === 'auto' && ts.opening);
        const target = mergeOp
          ? ts.opening.end + (settings.openingEndMargin || 0.15)
          : ts.recap.end;
        const label = mergeOp ? 'Résumé + Opening passés' : 'Résumé passé';

        if (settings.skipRecap === 'auto') {
          guards.recapSkipped = true;
          if (mergeOp) guards.opSkipped = true;
          executeSeek(target, 'recap', label, t);
          return;
        } else if (guards.activePromptKind !== 'recap') {
          guards.activePromptKind = 'recap';
          postToHost('SHOW_SKIP_PROMPT', {
            kind: 'recap',
            label: mergeOp ? 'Passer résumé + opening' : 'Passer le résumé',
            targetSec: target
          });
        }
      } else if (guards.activePromptKind === 'recap' && t >= ts.recap.end - 1) {
        clearPromptIfActive();
      }
    }

    // 4. Opening (OP) Skip
    if (ts.opening && settings.skipOpening !== 'off' && !guards.opSkipped && !guards.opUndone) {
      const opStart = Math.max(0, ts.opening.start - (settings.openingStartMargin || 0.15));
      if (t >= opStart && t < ts.opening.end - 2.5) {
        const target = ts.opening.end + (settings.openingEndMargin || 0.15);
        if (settings.skipOpening === 'auto') {
          guards.opSkipped = true;
          executeSeek(target, 'opening', 'Opening passé', t);
          return;
        } else if (guards.activePromptKind !== 'opening') {
          guards.activePromptKind = 'opening';
          postToHost('SHOW_SKIP_PROMPT', {
            kind: 'opening',
            label: "Passer l'opening",
            targetSec: target
          });
        }
      } else if (guards.activePromptKind === 'opening' && (t < opStart - 2 || t >= ts.opening.end - 1)) {
        clearPromptIfActive();
      }
    }

    // 5. Ending (ED) & Post-Credits Scene Protection
    if (ts.ending && settings.skipEnding !== 'off' && !guards.edHandled && !guards.edUndone) {
      const edStart = Math.max(0, ts.ending.start - (settings.endingStartMargin || 0.25));
      if (t >= edStart && t < ts.ending.end - 2.5) {
        const hasPostCredits = Boolean(ts.postCredits && settings.protectPostCredits);
        const canAdvance = Boolean(settings.autoNextEpisode && (state.hasNextEpisode || state.hasNextSeason));

        if (hasPostCredits) {
          const target = ts.postCredits.start;
          if (settings.skipEnding === 'auto') {
            guards.edHandled = true;
            saveTailFingerprintIfReady();
            executeSeek(target, 'ending-postcredits', 'Ending passé · Scène post-générique', t);
            return;
          } else if (guards.activePromptKind !== 'ending') {
            guards.activePromptKind = 'ending';
            postToHost('SHOW_SKIP_PROMPT', {
              kind: 'ending-postcredits',
              label: "Passer l'ending (scène post-générique)",
              targetSec: target
            });
          }
        } else {
          if (settings.skipEnding === 'auto') {
            guards.edHandled = true;
            if (canAdvance) {
              triggerNextEpisode('ending_start');
              return;
            } else {
              executeSeek(Math.min(dur - 0.5, ts.ending.end), 'ending', 'Ending passé', t);
              return;
            }
          } else if (guards.activePromptKind !== 'ending') {
            guards.activePromptKind = 'ending';
            postToHost('SHOW_SKIP_PROMPT', {
              kind: 'ending-next',
              label: canAdvance ? 'Épisode suivant' : "Passer l'ending",
              targetSec: canAdvance ? null : ts.ending.end,
              advanceNext: canAdvance
            });
          }
        }
      } else if (guards.activePromptKind === 'ending' && (t < edStart - 2 || t >= ts.ending.end - 1)) {
        clearPromptIfActive();
      }
    }

    // 6. Post-Credits Scene Finished -> Launch Next Episode
    if (ts.postCredits && !guards.postCreditsNextTriggered && settings.autoNextEpisode && (state.hasNextEpisode || state.hasNextSeason)) {
      const postEnd = ts.preview?.start || ts.postCredits.end;
      if (ts.postCredits.explicit && Number.isFinite(postEnd) && postEnd > ts.postCredits.start + 3) {
        if (t >= postEnd) {
          guards.postCreditsNextTriggered = true;
          triggerNextEpisode('post_credits_finished');
          return;
        }
      } else if (!ts.postCredits.explicit && t >= ts.postCredits.start + 4 && dur - t <= 1.2) {
        guards.postCreditsNextTriggered = true;
        triggerNextEpisode('post_credits_heuristic_end');
        return;
      }
    }
  }

  function attachVideo(v) {
    videoEl = v;
    // Disconnect DOM observer as soon as <video> is attached (0% idle DOM observation overhead!)
    if (mo) mo.disconnect();

    v.addEventListener('loadedmetadata', () => {
      if (isPreloadFrame) {
        drivePreloadMode();
        startPreloadSafetyTimeout();
      } else {
        applySavedPlayerPrefs();
        if (Number.isFinite(v.duration) && v.duration > 120) {
          durationReported = v.duration;
          postToHost('VIDEO_METADATA', { duration: v.duration });
        }
      }
    });

    v.addEventListener('canplay', () => {
      if (isPreloadFrame) drivePreloadMode();
      else applySavedPlayerPrefs();
    });

    v.addEventListener('progress', () => {
      if (isPreloadFrame) drivePreloadMode();
    });

    v.addEventListener('timeupdate', onTimeUpdate);

    v.addEventListener('ended', () => {
      if (isPreloadFrame) return;
      stopFingerprintSampler();
      saveTailFingerprintIfReady();
      if (state.settings?.enabled && state.settings?.autoNextEpisode && (state.hasNextEpisode || state.hasNextSeason)) {
        triggerNextEpisode('video_ended');
      }
    });

    v.addEventListener('pause', () => {
      if (!isPreloadFrame) stopFingerprintSampler();
    });

    v.addEventListener('volumechange', () => {
      if (isPreloadFrame || applyingSavedVolume || siteIntroActive) return;
      postToHost('VOLUME_CHANGED', {
        volume: Math.round(v.volume * 1000) / 1000,
        muted: Boolean(v.muted)
      });
    });

    v.addEventListener('play', () => {
      if (!isPreloadFrame) {
        applySavedPlayerPrefs();
        startFingerprintSampler();
        scheduleSilentThemeLearning();
      }
    });

    if (v.readyState >= 1) {
      if (isPreloadFrame) {
        drivePreloadMode();
        startPreloadSafetyTimeout();
      } else {
        applySavedPlayerPrefs();
        if (Number.isFinite(v.duration) && v.duration > 120) {
          durationReported = v.duration;
          postToHost('VIDEO_METADATA', { duration: v.duration });
        }
      }
    }
  }

  // Listen to MAIN-world player events
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.channel !== MAIN_CH || ev.data.dir !== 'from-main') {
      return;
    }
    const { event, payload } = ev.data;
    switch (event) {
      case 'QUALITY_INFO': {
        if (!isPreloadFrame && state.settings?.preserveQuality && state.playerPrefs?.qualityHeight && !qualityApplied) {
          postToMain('SET_QUALITY', { height: state.playerPrefs.qualityHeight });
          qualityApplied = true;
        }
        postToHost('QUALITY_INFO', payload);
        break;
      }
      case 'QUALITY_USER_CHANGED': {
        if (!isPreloadFrame && payload?.height) postToHost('QUALITY_CHANGED', payload);
        break;
      }
      case 'REQUEST_HOST_FULLSCREEN': {
        if (!isPreloadFrame) postToHost('REQUEST_HOST_FULLSCREEN', payload);
        break;
      }
      case 'SITE_INTRO_STATE': {
        siteIntroActive = Boolean(payload?.active);
        break;
      }
      case 'SITE_INTRO_SKIPPED': {
        postToHost('SITE_INTRO_SKIPPED', payload);
        break;
      }
      case 'THEME_FP_EXTRACTED': {
        if (!isPreloadFrame && payload?.fingerprint && state.descriptor?.seasonKey) {
          state.hasThemeFp = { ...(state.hasThemeFp || {}), [payload.kind]: true };
          postToHost('SAVE_THEME_FP', {
            seasonKey: state.descriptor.seasonKey,
            kind: payload.kind,
            fingerprint: payload.fingerprint
          });
        }
        break;
      }
      case 'PREFETCH_RESULT':
      case 'PREFETCH_HIT':
      case 'HLS_PLAYLIST_READY': {
        postToHost(event, payload);
        break;
      }
      default:
        break;
    }
  });

  // Listen to commands from parent host-controller.js
  window.addEventListener('message', (ev) => {
    if (ev.source !== window.top || !ev.data || ev.data.channel !== HOST_CH) {
      return;
    }
    const { command, payload } = ev.data;

    switch (command) {
      case 'INIT_CONFIG': {
        const incomingEpIdx = typeof payload?.episodeIndex === 'number' ? payload.episodeIndex : null;
        if (incomingEpIdx !== null && activeEpisodeIndex !== null && incomingEpIdx !== activeEpisodeIndex) {
          guards = resetGuards();
          lastObservedTime = 0;
        }
        if (incomingEpIdx !== null) activeEpisodeIndex = incomingEpIdx;

        state.settings = payload?.settings || state.settings;
        state.timestamps = payload?.timestamps ?? state.timestamps;
        state.descriptor = payload?.descriptor ?? state.descriptor;
        state.playerPrefs = payload?.playerPrefs ?? state.playerPrefs;
        state.hasNextEpisode = Boolean(payload?.hasNextEpisode);
        state.hasNextSeason = Boolean(payload?.hasNextSeason);
        if (payload?.hasThemeFp) state.hasThemeFp = payload.hasThemeFp;
        if (typeof payload?.preloadTargetStart === 'number') {
          state.preloadTargetStart = payload.preloadTargetStart;
        }

        postToMain('SET_FS_CONFIG', {
          preserveFullscreen: Boolean(state.settings?.preserveFullscreen),
          hostIsFullscreen: Boolean(payload?.hostIsFullscreen),
          skipSiteIntro: state.settings?.skipSiteIntro !== false
        });

        findVideo();
        if (isPreloadFrame) {
          drivePreloadMode();
          startPreloadSafetyTimeout();
        } else {
          applySavedPlayerPrefs();
          startFingerprintSampler();
          scheduleSilentThemeLearning();
        }
        break;
      }

      case 'UPDATE_TIMESTAMPS': {
        const incomingEpIdx = typeof payload?.episodeIndex === 'number' ? payload.episodeIndex : null;
        if (incomingEpIdx !== null && activeEpisodeIndex !== null && incomingEpIdx !== activeEpisodeIndex) {
          guards = resetGuards();
          lastObservedTime = 0;
        }
        if (incomingEpIdx !== null) activeEpisodeIndex = incomingEpIdx;
        if (payload?.descriptor) state.descriptor = payload.descriptor;
        state.timestamps = payload?.timestamps || null;
        if (payload?.hasThemeFp) state.hasThemeFp = payload.hasThemeFp;
        scheduleSilentThemeLearning();
        break;
      }

      case 'UPDATE_SETTINGS': {
        state.settings = payload?.settings || state.settings;
        postToMain('SET_FS_CONFIG', {
          preserveFullscreen: Boolean(state.settings?.preserveFullscreen),
          skipSiteIntro: state.settings?.skipSiteIntro !== false
        });
        break;
      }

      case 'HOST_FULLSCREEN_STATE': {
        postToMain('SET_FS_CONFIG', { hostIsFullscreen: Boolean(payload?.active) });
        if (payload?.fallbackNative) postToMain('FALLBACK_NATIVE_FULLSCREEN', {});
        break;
      }

      case 'ACTIVATE_PRELOADED': {
        isPreloadFrame = false;
        window.name = '';
        if (preloadAbortTimer) {
          clearTimeout(preloadAbortTimer);
          preloadAbortTimer = null;
        }
        guards = resetGuards();
        durationReported = 0;
        qualityApplied = false;
        headFp = { startSec: null, data: [] };
        tailFp = { startSec: null, endSec: null, data: [] };
        liveThemeRing = { startSec: null, data: [] };
        tailSaved = false;
        audioRecapMatched = false;
        themeExtractScheduled = false;

        if (payload?.settings) state.settings = payload.settings;
        if (payload?.timestamps !== undefined) state.timestamps = payload.timestamps;
        if (payload?.descriptor) state.descriptor = payload.descriptor;
        if (payload?.playerPrefs) state.playerPrefs = payload.playerPrefs;
        if (payload?.hasThemeFp) state.hasThemeFp = payload.hasThemeFp;
        state.hasNextEpisode = Boolean(payload?.hasNextEpisode);
        state.hasNextSeason = Boolean(payload?.hasNextSeason);

        postToMain('SET_FS_CONFIG', {
          preserveFullscreen: Boolean(state.settings?.preserveFullscreen),
          hostIsFullscreen: Boolean(payload?.hostIsFullscreen)
        });

        const vol = typeof state.playerPrefs?.volume === 'number' ? state.playerPrefs.volume : 1;
        const muted = Boolean(state.playerPrefs?.muted);
        applyingSavedVolume = true;
        postToMain('SET_VOLUME', { volume: vol, muted });
        if (videoEl) {
          videoEl.muted = muted;
          videoEl.volume = vol;
        }
        setTimeout(() => { applyingSavedVolume = false; }, 400);

        if (state.settings?.preserveQuality && state.playerPrefs?.qualityHeight) {
          postToMain('SET_QUALITY', { height: state.playerPrefs.qualityHeight });
          qualityApplied = true;
        }

        const ct = videoEl ? videoEl.currentTime : 0;
        if (state.timestamps?.recap && ct >= state.timestamps.recap.end - 2) guards.recapSkipped = true;
        if (state.timestamps?.opening && ct >= state.timestamps.opening.end - 2) guards.opSkipped = true;

        postToMain('PLAY', {});
        if (videoEl) videoEl.play().catch(() => {});
        startFingerprintSampler();
        scheduleSilentThemeLearning();

        postToHost('ACTIVATED_OK', {
          currentTime: videoEl ? Math.round(videoEl.currentTime * 100) / 100 : 0,
          duration: videoEl && Number.isFinite(videoEl.duration) ? videoEl.duration : null
        });
        break;
      }

      case 'UNDO_SKIP': {
        const { kind, from } = payload || {};
        if (kind === 'recap') guards.recapUndone = true;
        if (kind === 'opening') guards.opUndone = true;
        if (kind === 'ending' || kind === 'ending-postcredits') guards.edUndone = true;
        if (Number.isFinite(from)) {
          postToMain('SEEK', { time: Math.max(0, from) });
          postToMain('PLAY', {});
        }
        break;
      }

      case 'MANUAL_SKIP': {
        const { kind, targetSec, advanceNext } = payload || {};
        if (advanceNext) {
          guards.edHandled = true;
          triggerNextEpisode('manual_button');
        } else if (Number.isFinite(targetSec)) {
          if (kind === 'recap') guards.recapSkipped = true;
          if (kind === 'opening') guards.opSkipped = true;
          if (kind === 'ending' || kind === 'ending-postcredits') guards.edHandled = true;
          const prev = videoEl ? videoEl.currentTime : 0;
          executeSeek(targetSec, kind || 'manual', 'Saut effectué', prev);
        }
        break;
      }

      case 'RECAP_FP_MATCH_RESULT': {
        recapMatchInFlight = false;
        const match = payload?.match;
        if (!match || audioRecapMatched || guards.recapSkipped || guards.recapUndone) break;
        if (!videoEl || !state.settings?.enabled || state.settings.skipRecap === 'off') break;

        audioRecapMatched = true;
        const targetEnd = match.estimatedRecapEndSec;
        const t = videoEl.currentTime;
        if (targetEnd > t + 3) {
          const op = state.timestamps?.opening;
          const mergeOp = Boolean(op && op.start >= targetEnd && op.start - targetEnd <= 3.5 && state.settings.skipOpening === 'auto');
          const finalTarget = mergeOp ? op.end + (state.settings.openingEndMargin || 0.15) : targetEnd;
          if (state.settings.skipRecap === 'auto') {
            guards.recapSkipped = true;
            if (mergeOp) guards.opSkipped = true;
            executeSeek(finalTarget, 'recap', 'Résumé détecté (audio) passé', t);
          } else {
            guards.activePromptKind = 'recap';
            postToHost('SHOW_SKIP_PROMPT', {
              kind: 'recap',
              label: 'Passer le résumé (audio)',
              targetSec: finalTarget
            });
          }
        }
        break;
      }

      case 'THEME_FP_MATCH_RESULT': {
        themeMatchInFlight = false;
        const { kind, match } = payload || {};
        if (!match || !videoEl || !state.settings?.enabled) break;
        const dur = videoEl.duration;
        const t = videoEl.currentTime;

        if (kind === 'op' && !guards.opSkipped && !guards.opUndone && state.settings.skipOpening !== 'off') {
          const target = Math.min(dur - 10, match.predictedEndSec + (state.settings.openingEndMargin || 0.15));
          if (target > t + 5) {
            if (state.settings.skipOpening === 'auto') {
              guards.opSkipped = true;
              executeSeek(target, 'opening', 'Opening détecté (audio) passé', t);
            } else {
              guards.activePromptKind = 'opening';
              postToHost('SHOW_SKIP_PROMPT', {
                kind: 'opening',
                label: "Passer l'opening (audio)",
                targetSec: target
              });
            }
          }
        } else if (kind === 'ed' && !guards.edHandled && !guards.edUndone && state.settings.skipEnding !== 'off') {
          const remaining = dur - match.predictedEndSec;
          const hasPost = Boolean(state.settings.protectPostCredits && remaining >= 40);
          const canAdvance = Boolean(state.settings.autoNextEpisode && (state.hasNextEpisode || state.hasNextSeason));
          if (state.settings.skipEnding === 'auto') {
            guards.edHandled = true;
            if (hasPost) {
              executeSeek(Math.min(dur - 2, match.predictedEndSec), 'ending-postcredits', 'Ending (audio) · Scène post-générique', t);
            } else if (canAdvance) {
              triggerNextEpisode('audio_ending_detected');
            } else {
              executeSeek(Math.min(dur - 1, match.predictedEndSec), 'ending', 'Ending détecté (audio) passé', t);
            }
          } else {
            guards.activePromptKind = 'ending';
            postToHost('SHOW_SKIP_PROMPT', {
              kind: hasPost ? 'ending-postcredits' : 'ending-next',
              label: hasPost ? "Passer l'ending (post-générique)" : 'Épisode suivant (audio)',
              targetSec: hasPost ? match.predictedEndSec : null,
              advanceNext: !hasPost && canAdvance
            });
          }
        }
        break;
      }

      default:
        break;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (isPreloadFrame || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (k === 'f' && state.settings?.preserveFullscreen) {
      e.preventDefault();
      e.stopPropagation();
      postToHost('REQUEST_HOST_FULLSCREEN', { toggle: true });
    } else if (k === 'u') {
      postToHost('REQUEST_UNDO_KEY', {});
    }
  }, true);

  mo = new MutationObserver(() => {
    if (!videoEl || !videoEl.isConnected) {
      videoEl = null;
      findVideo();
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopFingerprintSampler();
    } else if (!isPreloadFrame && videoEl && !videoEl.paused) {
      startFingerprintSampler();
    }
  });

  window.addEventListener('pagehide', () => {
    mo.disconnect();
    stopFingerprintSampler();
    if (preloadAbortTimer) clearTimeout(preloadAbortTimer);
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
      analyser = null;
    }
  });

  findVideo();
  postToHost('IFRAME_HELLO', { href: location.href });
})();
