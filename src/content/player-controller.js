/**
 * ISOLATED-world controller inside video player iframes embedded in anime-sama.*.
 *
 * Manages:
 * - Preload mode (warm buffer -> pre-seek past t=0 recap/OP -> pause -> 0% GPU/CPU until swap)
 * - Active mode skip state machine:
 *     Start Recap, Opening, Mid-episode Intermission (Eyecatch), Ending, Post-Credits protection, Preview
 * - Post-OP native HTTP cache prefetch & Next-Episode preload trigger
 * - 100% OFFLINE audio fingerprinting (never touches live <video> with WebAudio -> zero stutter/black screen!)
 * - Mouse activity relay so persistent fullscreen button hides completely when mouse is still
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
    hasThemeFp: { op: false, ed: false, intermission: false, preview: false },
    preloadTargetStart: 0,
    preloadPostOpTarget: 0
  };

  let guards = resetGuards();
  let lastTickTs = 0;
  let lastObservedTime = 0;
  let applyingSavedVolume = false;
  let siteIntroActive = false;
  let activeEpisodeIndex = null;
  let qualityApplied = false;
  let durationReported = 0;
  let endingGuardUntil = 0;
  let autoDismissResumeUntil = 0;
  let receivedInitConfig = false;
  let helloRetryTimer = null;

  // Offline audio fingerprint flags (zero live WebAudio!)
  let themeExtractScheduled = false;
  let offlineRecapHeadRequested = false;
  let offlineRecapTailRequested = false;
  let audioRecapMatched = false;
  let offlineOpScanRequested = false;
  let offlineEdScanRequested = false;
  let offlineMidScanRequested = false;
  let offlinePreviewScanRequested = false;
  let opConflictVerified = false;
  let edConflictVerified = false;

  function resetGuards() {
    return {
      recapSkipped: false,
      recapUndone: false,
      opSkipped: false,
      opUndone: false,
      postOpRecapSkipped: false,
      postOpRecapUndone: false,
      intermissionSkipped: new Set(),
      intermissionUndone: new Set(),
      intermissionPrefetched: new Set(),
      intermissionRecapChecked: new Set(),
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

  function requestOfflineTailFingerprint() {
    if (offlineRecapTailRequested || isPreloadFrame || !state.settings?.audioRecapDetection) return;
    const dur = videoEl?.duration;
    if (!Number.isFinite(dur) || dur < 300) return;
    const desc = state.descriptor;
    if (!desc?.seasonKey || !Number.isInteger(desc.episode)) return;
    offlineRecapTailRequested = true;
    const tailEnd = state.timestamps?.ending ? state.timestamps.ending.start : dur - 95;
    const tailStart = Math.max(0, tailEnd - 90);
    postToMain('EXTRACT_RECAP_RANGE_FP', {
      role: 'tail',
      startSec: tailStart,
      durationSec: Math.min(90, tailEnd - tailStart),
      maxSegments: 6
    });
  }

  function requestOfflineHeadRecapCheck() {
    if (offlineRecapHeadRequested || isPreloadFrame || !state.settings?.audioRecapDetection) return;
    if (state.timestamps?.recap || audioRecapMatched || guards.recapSkipped || guards.recapUndone) return;
    const desc = state.descriptor;
    if (!desc?.seasonKey || !Number.isInteger(desc.episode) || desc.episode <= 1) return;
    offlineRecapHeadRequested = true;
    // Extract first 60s offline from HLS segments (0 impact on live playback!)
    postToMain('EXTRACT_RECAP_RANGE_FP', {
      role: 'head',
      startSec: 0,
      durationSec: 60,
      maxSegments: 5
    });
  }

  function triggerNextEpisode(reason) {
    if (guards.nextEpisodeTriggered || isPreloadFrame) return;
    guards.nextEpisodeTriggered = true;
    requestOfflineTailFingerprint();
    clearPromptIfActive();
    postToHost('REQUEST_NEXT_EPISODE', { reason });
  }

  function executeSeek(targetSec, kind, label, prevTime, extra = {}) {
    clearPromptIfActive();
    postToMain('SEEK', { time: targetSec, keepPlaying: true });
    postToHost('SKIP_EXECUTED', {
      kind,
      label,
      from: Math.round(prevTime * 100) / 100,
      to: Math.round(targetSec * 100) / 100,
      ...extra
    });
  }

  function getBufferedAhead(v) {
    if (!v) return 0;
    let ahead = 0;
    try {
      const ct = v.currentTime;
      for (let i = 0; i < v.buffered.length; i++) {
        const s = v.buffered.start(i);
        const e = v.buffered.end(i);
        if (ct >= s - 1 && ct <= e + 0.5) {
          ahead = Math.max(ahead, e - ct);
        }
      }
    } catch {}
    return ahead;
  }

  function scheduleSilentThemeLearning() {
    if (isPreloadFrame || themeExtractScheduled || !state.settings?.audioThemeDetection) return;
    const ts = state.timestamps;
    if (!ts || !state.descriptor?.seasonKey) return;

    const needOp = Boolean(ts.opening && !state.hasThemeFp?.op);
    const needEd = Boolean(ts.ending && !state.hasThemeFp?.ed);
    const firstIm = Array.isArray(ts.intermissions) && ts.intermissions.length > 0 ? ts.intermissions[0] : null;
    const needMid = Boolean(firstIm && !state.hasThemeFp?.intermission);
    const needPrev = Boolean(ts.preview && !ts.preview.estimated && !state.hasThemeFp?.preview);
    if (!needOp && !needEd && !needMid && !needPrev) return;

    themeExtractScheduled = true;
    const jobs = [];
    if (needOp && ts.opening) {
      jobs.push({ kind: 'op', startSec: ts.opening.start, endSec: ts.opening.end });
    }
    if (needMid && firstIm) {
      jobs.push({ kind: 'intermission', startSec: firstIm.start, endSec: firstIm.end });
    }
    if (needEd && ts.ending) {
      jobs.push({ kind: 'ed', startSec: ts.ending.start, endSec: ts.ending.end });
    }
    if (needPrev && ts.preview) {
      jobs.push({ kind: 'preview', startSec: ts.preview.start, endSec: ts.preview.end || ts.preview.start + 25 });
    }

    // Run one polite background job at a time only when the live video buffer is healthy (>=8s ahead)
    // so live HLS playback NEVER contends for bandwidth!
    const runNextJob = (idx) => {
      if (idx >= jobs.length || isPreloadFrame) return;
      if (document.hidden || (videoEl && !videoEl.paused && getBufferedAhead(videoEl) < 8)) {
        setTimeout(() => runNextJob(idx), 4000);
        return;
      }
      const j = jobs[idx];
      postToMain('EXTRACT_THEME_FP', {
        kind: j.kind,
        startSec: j.startSec,
        endSec: j.endSec,
        tag: `ep${state.descriptor?.episode || 1}`
      });
      setTimeout(() => runNextJob(idx + 1), 4500);
    };

    setTimeout(() => runNextJob(0), 10000);
  }

  function scheduleOfflineThemeFallbacks() {
    if (isPreloadFrame || !state.settings?.audioThemeDetection || !state.descriptor?.seasonKey) return;
    const ts = state.timestamps;
    if (!ts) return;

    // 1. Tie-break conflicting DB OP candidates mathematically using locally saved season OP music!
    if (
      !opConflictVerified &&
      state.hasThemeFp?.op &&
      Array.isArray(ts.meta?.opConflictCandidates) &&
      ts.meta.opConflictCandidates.length >= 2
    ) {
      opConflictVerified = true;
      postToMain('VERIFY_CANDIDATES_AUDIO', {
        kind: 'op',
        candidates: ts.meta.opConflictCandidates
      });
    }

    // 2. Tie-break conflicting DB ED candidates using locally saved season ED music!
    if (
      !edConflictVerified &&
      state.hasThemeFp?.ed &&
      Array.isArray(ts.meta?.edConflictCandidates) &&
      ts.meta.edConflictCandidates.length >= 2
    ) {
      edConflictVerified = true;
      postToMain('VERIFY_CANDIDATES_AUDIO', {
        kind: 'ed',
        candidates: ts.meta.edConflictCandidates
      });
    }

    // 3. Missing OP in DB -> scan opening region offline with locally saved season OP music!
    if (!ts.opening && state.hasThemeFp?.op && !offlineOpScanRequested) {
      offlineOpScanRequested = true;
      postToMain('SCAN_OFFLINE_THEME_WINDOW', { kind: 'op', startSec: 0, durationSec: 120, maxSegments: 6 });
    }

    // 4. Missing Intermission in DB -> scan candidate Canon->Canon mid-episode split using locally saved eyecatch jingle!
    if (
      (!ts.intermissions || ts.intermissions.length === 0) &&
      state.hasThemeFp?.intermission &&
      !offlineMidScanRequested &&
      Array.isArray(ts.meta?.candidateMidSplits) &&
      ts.meta.candidateMidSplits.length > 0
    ) {
      offlineMidScanRequested = true;
      const splitSec = ts.meta.candidateMidSplits[0];
      postToMain('SCAN_OFFLINE_THEME_WINDOW', {
        kind: 'intermission',
        startSec: Math.max(0, splitSec - 14),
        durationSec: 18,
        maxSegments: 3
      });
    }
  }

  // --- Preload Mode Lifecycle ---
  let preloadSeekDone = false;
  let preloadSeekAt = 0;
  let preloadSeekRetried = false;
  let preloadPostSkipPrefetched = false;
  let preloadAbortTimer = null;

  function drivePreloadMode() {
    if (!isPreloadFrame || !videoEl || guards.preloadReadySent) return;

    if (document.getElementById('resume-overlay')) {
      postToMain('DISMISS_RESUME_PROMPT', {});
    }

    if (!videoEl.muted || videoEl.volume !== 0) {
      videoEl.muted = true;
      videoEl.volume = 0;
      postToMain('SET_VOLUME', { volume: 0, muted: true });
    }

    const targetStart = Math.max(0, Number(state.preloadTargetStart) || 0);
    const postOpTarget = Math.max(0, Number(state.preloadPostOpTarget) || 0);

    // Immediately warm HTTP cache right at the post-skip landing point so the skip has ZERO loading time!
    if (!preloadPostSkipPrefetched && state.settings?.preloadPostOpening) {
      if (targetStart > 2) {
        preloadPostSkipPrefetched = true;
        postToMain('PREFETCH_HLS_AT', { time: targetStart, count: 2 });
      } else if (postOpTarget > 5) {
        preloadPostSkipPrefetched = true;
        postToMain('PREFETCH_HLS_AT', { time: postOpTarget, count: 2 });
      }
    }

    if (videoEl.readyState < 2 && videoEl.paused) {
      postToMain('PLAY', {});
    }

    // Wait until site intro is dismissed & metadata is ready so JWPlayer honors the seek!
    if (videoEl.readyState >= 1 && !siteIntroActive && targetStart > 2) {
      if (!preloadSeekDone) {
        preloadSeekDone = true;
        preloadSeekAt = performance.now();
        postToMain('SEEK', { time: targetStart, keepPlaying: true });
        return;
      }
      if (!preloadSeekRetried && performance.now() - preloadSeekAt > 1800 && videoEl.currentTime < targetStart - 12) {
        preloadSeekRetried = true;
        postToMain('SEEK', { time: targetStart, keepPlaying: true });
        return;
      }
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
    if (videoEl.readyState >= 3 && bufferedAhead >= 6 && atTarget) {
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
    }, 18000);
  }

  // --- Core Active Playback State Machine ---
  function onTimeUpdate() {
    if (!videoEl) return;
    if (isPreloadFrame) {
      drivePreloadMode();
      return;
    }

    const now = performance.now();
    const tQuick = videoEl.currentTime;
    const edNear = state.timestamps?.ending && Math.abs(tQuick - state.timestamps.ending.start) <= 2.5;
    if (!edNear && now - lastTickTs < 200) return;
    lastTickTs = now;

    const settings = state.settings;
    if (!settings || !settings.enabled) return;

    const t = videoEl.currentTime;
    const dur = videoEl.duration;
    if (!Number.isFinite(t) || !Number.isFinite(dur) || dur < 120) return;

    if (Math.abs(dur - durationReported) > 2) {
      durationReported = dur;
      postToHost('VIDEO_METADATA', { duration: dur });
    }

    // Auto-dismiss Vidmoly's "#resume-overlay" on auto-transitioned episodes so a stale saved position never interferes
    if (autoDismissResumeUntil > now && document.getElementById('resume-overlay')) {
      postToMain('DISMISS_RESUME_PROMPT', {});
    }

    // Never seek while Vidmoly's site intro overlay is active or before decoder has frames ready!
    if (siteIntroActive || videoEl.readyState < 2) return;

    // Respect manual backward scrub: if user explicitly dragged back into a skipped segment, don't force-skip again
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
      if (tsCheck.postOpRecap && prevT >= tsCheck.postOpRecap.end - 5 && t >= tsCheck.postOpRecap.start - 2 && t < tsCheck.postOpRecap.end - 2) {
        guards.postOpRecapUndone = true;
      }
      if (tsCheck.ending && prevT >= tsCheck.ending.end - 5 && t >= tsCheck.ending.start - 2 && t < tsCheck.ending.end - 2) {
        guards.edUndone = true;
      }
      if (Array.isArray(tsCheck.intermissions)) {
        tsCheck.intermissions.forEach((im, idx) => {
          const imEnd = im.recapEnd && settings.skipRecap === 'auto' ? im.recapEnd : im.end;
          if (prevT >= imEnd - 2 && t >= im.start - 2 && t < imEnd - 1) {
            guards.intermissionUndone.add(idx);
          }
        });
      }
    }

    const ts = state.timestamps;
    if (!ts) {
      if (
        settings.preloadNextEpisode &&
        state.hasNextEpisode &&
        !guards.nextPreloadRequested &&
        !videoEl.paused &&
        !document.hidden &&
        t >= dur - Math.max(settings.preloadLeadSeconds, 45) - 60
      ) {
        guards.nextPreloadRequested = true;
        postToHost('TRIGGER_PRELOAD_NEXT', { reason: 'no_timestamps_fallback' });
      }
      return;
    }

    // Compute the true post-OP canon target (extends past postOpRecap when skipRecap is auto!)
    const mergePostOpRecap = Boolean(ts.postOpRecap && settings.skipRecap === 'auto');
    const opSkipTarget = ts.opening
      ? (mergePostOpRecap ? ts.postOpRecap.end + 0.1 : ts.opening.end + (settings.openingEndMargin || 0.15))
      : null;

    // 1. Trigger Post-OP Native HTTP Cache Prefetch right from episode start (if OP <= 3min) or 45s before late OP!
    const opPrefetchFrom = ts.opening && ts.opening.start <= 180 ? 0 : Math.max(0, (ts.opening?.start || 0) - 45);
    if (
      settings.preloadPostOpening &&
      ts.opening &&
      !guards.postOpPrefetched &&
      !guards.opSkipped &&
      t >= opPrefetchFrom &&
      t < ts.opening.start + 3
    ) {
      guards.postOpPrefetched = true;
      postToMain('PREFETCH_HLS_AT', {
        time: opSkipTarget,
        count: 2
      });
    }

    // If DB lacks ED timestamps and local ED audio fingerprint exists, scan ending window offline ~4 min before end
    if (!ts.ending && state.hasThemeFp?.ed && settings.audioThemeDetection && !offlineEdScanRequested && t >= dur - 270) {
      offlineEdScanRequested = true;
      postToMain('SCAN_OFFLINE_THEME_WINDOW', {
        kind: 'ed',
        startSec: Math.max(0, dur - 210),
        durationSec: 150,
        maxSegments: 8
      });
    }

    // If episode has post-credits without an explicit DB Preview chapter and local Preview audio fingerprint exists,
    // scan the last 45s offline to pinpoint the exact start of "Prochain épisode" without risking cutting post-credits!
    if (
      ts.postCredits &&
      (!ts.preview || ts.preview.estimated) &&
      state.hasThemeFp?.preview &&
      settings.audioThemeDetection &&
      !offlinePreviewScanRequested &&
      t >= Math.max(ts.postCredits.start - 30, dur - 90)
    ) {
      offlinePreviewScanRequested = true;
      postToMain('SCAN_OFFLINE_THEME_WINDOW', {
        kind: 'preview',
        startSec: Math.max(ts.postCredits.start + 4, dur - 45),
        durationSec: 45,
        maxSegments: 4
      });
    }

    if (
      settings.preloadPostOpening &&
      ts.recap &&
      !guards.postRecapPrefetched &&
      !guards.recapSkipped &&
      t <= ts.recap.start + 8
    ) {
      const mergeOp = Boolean(ts.recap.mergesIntoOp && settings.skipOpening === 'auto' && ts.opening);
      const target = mergeOp ? opSkipTarget : ts.recap.end;
      guards.postRecapPrefetched = true;
      if (mergeOp) guards.postOpPrefetched = true;
      postToMain('PREFETCH_HLS_AT', { time: target, count: 2 });
    }

    // 2. Trigger Next-Episode Preloader (~preloadLeadSeconds before ED start, only while playing & visible)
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

    // Save offline tail fingerprint ~25s before ED (for Ep N+1 recap matching if needed)
    if (!offlineRecapTailRequested && !videoEl.paused && t >= preloadAnchor - 25 && t < preloadAnchor) {
      requestOfflineTailFingerprint();
    }

    // Avoid firing auto-skips while video is paused at t=0 before user hits Play
    if (videoEl.paused && t < 1.5) return;

    // 3. Start Recap Skip (merges seamlessly with Opening + Post-OP Recap when contiguous!)
    if (ts.recap && settings.skipRecap !== 'off' && !guards.recapSkipped && !guards.recapUndone) {
      if (t >= ts.recap.start && t < ts.recap.end - 2.0) {
        const mergeOp = Boolean(ts.recap.mergesIntoOp && settings.skipOpening === 'auto' && ts.opening);
        const target = mergeOp ? opSkipTarget : ts.recap.end;
        const label = mergeOp
          ? (mergePostOpRecap ? 'Résumé + Opening + Résumé passés' : 'Résumé + Opening passés')
          : 'Résumé passé';

        if (settings.skipRecap === 'auto') {
          guards.recapSkipped = true;
          if (mergeOp) {
            guards.opSkipped = true;
            if (mergePostOpRecap) guards.postOpRecapSkipped = true;
          }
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

    // 4. Opening (OP) Skip (extends past postOpRecap in 1 jump when skipRecap is auto!)
    if (ts.opening && settings.skipOpening !== 'off' && !guards.opSkipped && !guards.opUndone) {
      const opStart = Math.max(0, ts.opening.start - (settings.openingStartMargin || 0.15));
      if (t >= opStart && t < ts.opening.end - 2.5) {
        const target = opSkipTarget;
        const label = mergePostOpRecap ? 'Opening + Résumé passés' : 'Opening passé';
        if (settings.skipOpening === 'auto') {
          guards.opSkipped = true;
          if (mergePostOpRecap) guards.postOpRecapSkipped = true;
          executeSeek(target, 'opening', label, t);
          return;
        } else if (guards.activePromptKind !== 'opening') {
          guards.activePromptKind = 'opening';
          postToHost('SHOW_SKIP_PROMPT', {
            kind: 'opening',
            label: mergePostOpRecap ? "Passer l'opening + résumé" : "Passer l'opening",
            targetSec: target
          });
        }
      } else if (guards.activePromptKind === 'opening' && (t < opStart - 2 || t >= ts.opening.end - 1)) {
        clearPromptIfActive();
      }
    }

    // 4b. Standalone Post-Opening Recap Skip (when user watched OP manually or entered directly after OP)
    if (ts.postOpRecap && settings.skipRecap !== 'off' && !guards.postOpRecapSkipped && !guards.postOpRecapUndone) {
      if (t >= ts.postOpRecap.start - 0.2 && t < ts.postOpRecap.end - 2.0) {
        const target = ts.postOpRecap.end + 0.1;
        if (settings.skipRecap === 'auto') {
          guards.postOpRecapSkipped = true;
          executeSeek(target, 'post-op-recap', 'Résumé post-opening passé', t);
          return;
        } else if (guards.activePromptKind !== 'post-op-recap') {
          guards.activePromptKind = 'post-op-recap';
          postToHost('SHOW_SKIP_PROMPT', {
            kind: 'post-op-recap',
            label: 'Passer le résumé',
            targetSec: target
          });
        }
      } else if (guards.activePromptKind === 'post-op-recap' && t >= ts.postOpRecap.end - 1) {
        clearPromptIfActive();
      }
    }

    // 5. Mid-Episode Intermission / Eyecatch Skip (+ Post-Interlude Recap merge & offline audio repeat check)
    if (Array.isArray(ts.intermissions) && ts.intermissions.length > 0 && settings.skipIntermission !== 'off') {
      let inAnyIntermission = false;
      for (let i = 0; i < ts.intermissions.length; i++) {
        const im = ts.intermissions[i];
        if (guards.intermissionSkipped.has(i) || guards.intermissionUndone.has(i)) continue;

        const mergeInterRecap = Boolean(im.recapEnd && settings.skipRecap === 'auto');
        const effectiveEnd = mergeInterRecap ? im.recapEnd : im.end;

        // ~18s before intermission: check offline audio repeat if DB didn't mark post-interlude recap, or prefetch target
        if (t >= Math.max(0, im.start - 20) && t < im.start - 2 && !videoEl.paused) {
          if (!im.recapEnd && settings.audioRecapDetection && settings.skipRecap === 'auto' && !guards.intermissionRecapChecked.has(i)) {
            guards.intermissionRecapChecked.add(i);
            guards.intermissionPrefetched.add(i);
            postToMain('EXTRACT_INTERMISSION_RECAP', {
              index: i,
              preStart: Math.max(0, im.start - 20),
              preDuration: Math.min(20, im.start),
              postStart: im.end,
              postDuration: 22
            });
          } else if (settings.preloadPostOpening && !guards.intermissionPrefetched.has(i)) {
            guards.intermissionPrefetched.add(i);
            postToMain('PREFETCH_HLS_AT', { time: effectiveEnd + 0.1, count: 2 });
          }
        }

        if (t >= im.start - 0.15 && t < effectiveEnd - 1.2) {
          inAnyIntermission = true;
          const target = effectiveEnd + 0.1;
          const label = mergeInterRecap ? 'Intermission + Résumé passés' : 'Intermission passée';
          if (settings.skipIntermission === 'auto') {
            guards.intermissionSkipped.add(i);
            executeSeek(target, 'intermission', label, t, { intermissionIndex: i });
            return;
          } else if (guards.activePromptKind !== `intermission-${i}`) {
            guards.activePromptKind = `intermission-${i}`;
            postToHost('SHOW_SKIP_PROMPT', {
              kind: 'intermission',
              intermissionIndex: i,
              label: mergeInterRecap ? "Passer l'intermission + résumé" : "Passer l'intermission",
              targetSec: target
            });
          }
          break;
        }
      }
      if (!inAnyIntermission && String(guards.activePromptKind || '').startsWith('intermission-')) {
        clearPromptIfActive();
      }
    }

    // Safety guard: never fire Ending or Post-Credits jumps during the first 4s after an auto-transition!
    const episodeSettled = now >= endingGuardUntil;

    // 6. Ending (ED) & Post-Credits Scene Protection
    if (episodeSettled && ts.ending && settings.skipEnding !== 'off' && !guards.edHandled && !guards.edUndone) {
      const edStart = Math.max(0, ts.ending.start - Math.max(0.4, settings.endingStartMargin || 0.4));
      if (t >= edStart && t < ts.ending.end - 2.5) {
        const hasPostCredits = Boolean(ts.postCredits && settings.protectPostCredits);
        const canAdvance = Boolean(settings.autoNextEpisode && (state.hasNextEpisode || state.hasNextSeason));

        if (hasPostCredits) {
          const target = ts.postCredits.start;
          if (settings.skipEnding === 'auto') {
            guards.edHandled = true;
            requestOfflineTailFingerprint();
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

    // 7. Next-Episode Preview ("Prochain épisode") Skip & Post-Credits Scene Finished -> Launch Next Episode
    if (
      episodeSettled &&
      !guards.postCreditsNextTriggered &&
      settings.autoNextEpisode &&
      settings.skipEnding !== 'off' &&
      (state.hasNextEpisode || state.hasNextSeason)
    ) {
      const hasUsablePreview = Boolean(
        ts.preview &&
        Number.isFinite(ts.preview.start) &&
        (!ts.preview.estimated || state.hasNextEpisode)
      );
      if (hasUsablePreview && t >= ts.preview.start - 0.2) {
        guards.postCreditsNextTriggered = true;
        triggerNextEpisode('preview_start');
        return;
      }
      if (ts.postCredits) {
        if (ts.postCredits.explicit && Number.isFinite(ts.postCredits.end) && ts.postCredits.end > ts.postCredits.start + 3) {
          if (t >= ts.postCredits.end) {
            guards.postCreditsNextTriggered = true;
            triggerNextEpisode('post_credits_finished');
            return;
          }
        } else if (!ts.postCredits.explicit && !hasUsablePreview && t >= ts.postCredits.start + 4 && dur - t <= 1.2) {
          guards.postCreditsNextTriggered = true;
          triggerNextEpisode('post_credits_heuristic_end');
          return;
        }
      }
    }
  }

  function attachVideo(v) {
    videoEl = v;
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
      requestOfflineTailFingerprint();
      if (state.settings?.enabled && state.settings?.autoNextEpisode && (state.hasNextEpisode || state.hasNextSeason)) {
        triggerNextEpisode('video_ended');
      }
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
        scheduleSilentThemeLearning();
        scheduleOfflineThemeFallbacks();
        if (v.currentTime < 25) {
          setTimeout(requestOfflineHeadRecapCheck, 1200);
        }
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

  // Relay throttled mouse movement to host so corner fullscreen button hides automatically on idle
  let lastMouseRelayTs = 0;
  document.addEventListener(
    'mousemove',
    () => {
      if (isPreloadFrame) return;
      const now = performance.now();
      if (now - lastMouseRelayTs < 350) return;
      lastMouseRelayTs = now;
      postToHost('USER_MOUSE_ACTIVE', {});
    },
    { passive: true }
  );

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
        if (!siteIntroActive && isPreloadFrame) {
          drivePreloadMode();
        }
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
      case 'OFFLINE_THEME_WINDOW_EXTRACTED': {
        if (isPreloadFrame || !payload?.fingerprint || !state.descriptor?.seasonKey) break;
        postToHost('MATCH_THEME_FP', {
          seasonKey: state.descriptor.seasonKey,
          kind: payload.kind,
          liveWindow: payload.fingerprint,
          scanFullWindow: true
        });
        break;
      }
      case 'CANDIDATE_FPS_EXTRACTED': {
        if (isPreloadFrame || !payload?.samples || !state.descriptor?.seasonKey) break;
        postToHost('VERIFY_CANDIDATES', {
          seasonKey: state.descriptor.seasonKey,
          kind: payload.kind,
          samples: payload.samples
        });
        break;
      }
      case 'RECAP_RANGE_FP_EXTRACTED': {
        if (isPreloadFrame || !payload?.fingerprint || !state.descriptor?.seasonKey) break;
        const desc = state.descriptor;
        if (payload.role === 'tail') {
          postToHost('SAVE_RECAP_FP', {
            key: `${desc.seasonKey}:e${desc.episode}`,
            fingerprint: payload.fingerprint
          });
        } else if (payload.role === 'head' && desc.episode > 1) {
          postToHost('MATCH_RECAP_FP', {
            prevKey: `${desc.seasonKey}:e${desc.episode - 1}`,
            currHead: payload.fingerprint,
            opStartSec: state.timestamps?.opening ? state.timestamps.opening.start : null
          });
        }
        break;
      }
      case 'INTERMISSION_RECAP_FP_EXTRACTED': {
        if (isPreloadFrame || !payload?.preTail || !payload?.postHead) break;
        const im = state.timestamps?.intermissions?.[payload.index];
        if (!im || im.recapEnd) break;
        postToHost('MATCH_INTERMISSION_RECAP', {
          index: payload.index,
          preTail: payload.preTail,
          postHead: payload.postHead,
          intermissionEndSec: im.end
        });
        break;
      }
      case 'PREFETCH_RESULT':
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
    if (ev.source !== window.top || !ev.data || ev.data.channel !== HOST_CH) return;
    const { command, payload } = ev.data;

    switch (command) {
      case 'INIT_CONFIG': {
        receivedInitConfig = true;
        if (helloRetryTimer) {
          clearInterval(helloRetryTimer);
          helloRetryTimer = null;
        }
        const incomingEpIdx = typeof payload?.episodeIndex === 'number' ? payload.episodeIndex : null;
        if (incomingEpIdx !== null && activeEpisodeIndex !== null && incomingEpIdx !== activeEpisodeIndex) {
          guards = resetGuards();
          lastObservedTime = 0;
          offlineRecapHeadRequested = false;
          offlineRecapTailRequested = false;
          audioRecapMatched = false;
          offlineOpScanRequested = false;
          offlineEdScanRequested = false;
          offlineMidScanRequested = false;
          offlinePreviewScanRequested = false;
          opConflictVerified = false;
          edConflictVerified = false;
        }
        if (incomingEpIdx !== null) activeEpisodeIndex = incomingEpIdx;
        if (payload?.autoTransitioned) {
          endingGuardUntil = performance.now() + 4000;
          autoDismissResumeUntil = performance.now() + 8000;
          if (document.getElementById('resume-overlay')) {
            postToMain('DISMISS_RESUME_PROMPT', {});
          }
        }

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
        if (typeof payload?.preloadPostOpTarget === 'number') {
          state.preloadPostOpTarget = payload.preloadPostOpTarget;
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
          scheduleSilentThemeLearning();
          scheduleOfflineThemeFallbacks();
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
        scheduleOfflineThemeFallbacks();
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
        receivedInitConfig = true;
        if (helloRetryTimer) {
          clearInterval(helloRetryTimer);
          helloRetryTimer = null;
        }
        isPreloadFrame = false;
        window.name = '';
        if (preloadAbortTimer) {
          clearTimeout(preloadAbortTimer);
          preloadAbortTimer = null;
        }
        guards = resetGuards();
        lastObservedTime = 0;
        durationReported = 0;
        qualityApplied = false;
        themeExtractScheduled = false;
        offlineRecapHeadRequested = false;
        offlineRecapTailRequested = false;
        audioRecapMatched = false;
        offlineOpScanRequested = false;
        offlineEdScanRequested = false;
        offlineMidScanRequested = false;
        offlinePreviewScanRequested = false;
        opConflictVerified = false;
        edConflictVerified = false;
        endingGuardUntil = performance.now() + 4000;
        autoDismissResumeUntil = performance.now() + 8000;

        if (typeof payload?.episodeIndex === 'number') activeEpisodeIndex = payload.episodeIndex;
        if (typeof payload?.preloadTargetStart === 'number') state.preloadTargetStart = payload.preloadTargetStart;
        if (payload?.settings) state.settings = payload.settings;
        if (payload?.timestamps !== undefined) state.timestamps = payload.timestamps;
        if (payload?.descriptor) state.descriptor = payload.descriptor;
        if (payload?.playerPrefs) state.playerPrefs = payload.playerPrefs;
        if (payload?.hasThemeFp) state.hasThemeFp = payload.hasThemeFp;
        state.hasNextEpisode = Boolean(payload?.hasNextEpisode);
        state.hasNextSeason = Boolean(payload?.hasNextSeason);

        if (document.getElementById('resume-overlay')) {
          postToMain('DISMISS_RESUME_PROMPT', {});
        }

        postToMain('SET_FS_CONFIG', {
          preserveFullscreen: Boolean(state.settings?.preserveFullscreen),
          hostIsFullscreen: Boolean(payload?.hostIsFullscreen),
          skipSiteIntro: state.settings?.skipSiteIntro !== false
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

        // Sanity check: if preloaded video somehow landed far past expected start (e.g. near ending), snap back to targetStart!
        const expectedStart = Math.max(0, Number(state.preloadTargetStart) || 0);
        let ct = videoEl ? videoEl.currentTime : 0;
        if (videoEl && ct > Math.max(300, expectedStart + 60)) {
          postToMain('SEEK', { time: expectedStart, keepPlaying: true });
          ct = expectedStart;
        }

        if (state.timestamps?.recap && ct >= state.timestamps.recap.end - 2 && ct <= state.timestamps.recap.end + 120) {
          guards.recapSkipped = true;
        }
        if (state.timestamps?.opening && ct >= state.timestamps.opening.end - 2 && ct <= state.timestamps.opening.end + 120) {
          guards.opSkipped = true;
        }
        if (state.timestamps?.postOpRecap && ct >= state.timestamps.postOpRecap.end - 2 && ct <= state.timestamps.postOpRecap.end + 120) {
          guards.postOpRecapSkipped = true;
        }

        postToMain('PLAY', {});
        if (videoEl) videoEl.play().catch(() => {});
        scheduleSilentThemeLearning();
        scheduleOfflineThemeFallbacks();

        postToHost('ACTIVATED_OK', {
          currentTime: videoEl ? Math.round(ct * 100) / 100 : 0,
          duration: videoEl && Number.isFinite(videoEl.duration) ? videoEl.duration : null
        });
        break;
      }

      case 'UNDO_SKIP': {
        const { kind, from, intermissionIndex } = payload || {};
        if (kind === 'recap') guards.recapUndone = true;
        if (kind === 'opening') guards.opUndone = true;
        if (kind === 'post-op-recap') guards.postOpRecapUndone = true;
        if (kind === 'ending' || kind === 'ending-postcredits') guards.edUndone = true;
        if (kind === 'intermission' && Number.isInteger(intermissionIndex)) {
          guards.intermissionUndone.add(intermissionIndex);
        }
        if (Number.isFinite(from)) {
          postToMain('SEEK', { time: Math.max(0, from), keepPlaying: true });
        }
        break;
      }

      case 'MANUAL_SKIP': {
        const { kind, targetSec, advanceNext, intermissionIndex } = payload || {};
        if (advanceNext) {
          guards.edHandled = true;
          triggerNextEpisode('manual_button');
        } else if (Number.isFinite(targetSec)) {
          if (kind === 'recap') guards.recapSkipped = true;
          if (kind === 'opening') guards.opSkipped = true;
          if (kind === 'ending' || kind === 'ending-postcredits') guards.edHandled = true;
          if (kind === 'intermission' && Number.isInteger(intermissionIndex)) {
            guards.intermissionSkipped.add(intermissionIndex);
          }
          const prev = videoEl ? videoEl.currentTime : 0;
          executeSeek(targetSec, kind || 'manual', 'Saut effectué', prev, { intermissionIndex });
        }
        break;
      }

      case 'RECAP_FP_MATCH_RESULT': {
        const match = payload?.match;
        if (!match || audioRecapMatched || guards.recapSkipped || guards.recapUndone) break;
        if (!videoEl || !state.settings?.enabled || state.settings.skipRecap === 'off') break;

        audioRecapMatched = true;
        const targetEnd = match.estimatedRecapEndSec;
        const t = videoEl.currentTime;
        if (targetEnd > t + 3 && t < targetEnd - 2) {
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
        const { kind, match } = payload || {};
        if (!match || !state.timestamps) break;
        if (kind === 'intermission' && (!state.timestamps.intermissions || state.timestamps.intermissions.length === 0)) {
          state.timestamps.intermissions = [
            {
              start: match.detectedStartSec,
              end: match.predictedEndSec,
              source: 'audio-local'
            }
          ];
        } else if (kind === 'op' && !state.timestamps.opening) {
          state.timestamps.opening = {
            start: match.detectedStartSec,
            end: match.predictedEndSec,
            source: 'audio-local',
            confidence: match.confidence
          };
        } else if (kind === 'ed' && !state.timestamps.ending) {
          state.timestamps.ending = {
            start: match.detectedStartSec,
            end: match.predictedEndSec,
            source: 'audio-local',
            confidence: match.confidence
          };
        } else if (kind === 'preview' && (!state.timestamps.preview || state.timestamps.preview.estimated)) {
          state.timestamps.preview = {
            start: match.detectedStartSec,
            end: match.predictedEndSec,
            source: 'audio-local',
            estimated: false
          };
        }
        break;
      }

      case 'CANDIDATES_VERIFIED': {
        const { kind, winner } = payload || {};
        if (!winner?.candidate || !state.timestamps) break;
        if (kind === 'op' && !guards.opSkipped) {
          state.timestamps.opening = {
            start: winner.candidate.start,
            end: winner.candidate.end,
            source: `${winner.candidate.source}(audio-verified)`,
            confidence: winner.confidence
          };
          if (state.settings?.preloadPostOpening) {
            guards.postOpPrefetched = true;
            postToMain('PREFETCH_HLS_AT', {
              time: winner.candidate.end + (state.settings.openingEndMargin || 0.15),
              count: 2
            });
          }
        } else if (kind === 'ed' && !guards.edHandled) {
          state.timestamps.ending = {
            start: winner.candidate.start,
            end: winner.candidate.end,
            source: `${winner.candidate.source}(audio-verified)`,
            confidence: winner.confidence
          };
        }
        break;
      }

      case 'INTERMISSION_RECAP_MATCH_RESULT': {
        const idx = payload?.index;
        const match = payload?.match;
        if (!match || !Number.isInteger(idx)) break;
        const im = state.timestamps?.intermissions?.[idx];
        if (!im || im.recapEnd) break;
        if (match.estimatedRecapEndSec > im.end + 2 && match.estimatedRecapEndSec <= im.end + 40) {
          im.recapEnd = Math.round(match.estimatedRecapEndSec * 100) / 100;
          im.recapSource = 'audio';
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

  window.addEventListener('pagehide', () => {
    if (mo) mo.disconnect();
    if (preloadAbortTimer) clearTimeout(preloadAbortTimer);
    if (helloRetryTimer) clearInterval(helloRetryTimer);
  });

  findVideo();
  postToHost('IFRAME_HELLO', { href: location.href });
  // Retry IFRAME_HELLO briefly in case this iframe initialized slightly before host-controller.js registered its listener
  let helloAttempts = 0;
  helloRetryTimer = setInterval(() => {
    if (receivedInitConfig || ++helloAttempts >= 12) {
      clearInterval(helloRetryTimer);
      helloRetryTimer = null;
      return;
    }
    postToHost('IFRAME_HELLO', { href: location.href });
  }, 500);
})();
