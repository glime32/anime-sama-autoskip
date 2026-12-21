/**
 * MAIN-world universal player adapter inside video embed iframes
 * (Vidmoly/ansembed, Uqload, VOE, Earnvids, VK, Video.js, Plyr, hls.js, HTML5 <video>).
 * Runs at document_start ONLY when embedded inside an anime-sama.* top-level page.
 *
 * Design principles for rock-solid playback:
 * - NEVER hijack or mock XMLHttpRequest/fetch segment responses (zero hls.js loader interference).
 * - NEVER attach WebAudio createMediaElementSource() to the live <video> element (zero audio clock stall).
 * - Post-OP HLS prefetch warms Chromium's native HTTP cache via clean read-only fetch().
 * - Offline MPEG-TS -> ADTS AAC -> PCM FFT extraction runs completely detached from live playback.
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

  const CHANNEL = 'AS_PLAYER_MAIN';
  const FP_BANDS = 8;
  const FP_STEP_SEC = 0.5;

  let hlsSegments = []; // [{ url, start, end, duration }]
  let pendingPrefetch = null;
  const prefetchedUrls = new Set();

  let preserveFullscreenEnabled = true;
  let skipSiteIntroEnabled = true;
  let hostIsFullscreen = false;
  let bypassFullscreenHook = false;
  let siteIntroStyleEl = null;

  const origFetch = window.fetch ? window.fetch.bind(window) : null;
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  const origReqFs = Element.prototype.requestFullscreen;
  const origWebkitReqFs = Element.prototype.webkitRequestFullscreen;

  function emitToController(event, payload) {
    window.postMessage({ channel: CHANNEL, dir: 'from-main', event, payload }, '*');
  }

  // --- Vidmoly Anime-Sama 3s logo auto-skip ---
  function syncSiteIntroStyle() {
    if (skipSiteIntroEnabled) {
      if (!siteIntroStyleEl && document.head) {
        siteIntroStyleEl = document.createElement('style');
        siteIntroStyleEl.id = 'asHideSiteIntro';
        siteIntroStyleEl.textContent =
          '.as-intro { opacity: 0 !important; pointer-events: none !important; transition: none !important; }';
        document.head.appendChild(siteIntroStyleEl);
      }
    } else if (siteIntroStyleEl) {
      siteIntroStyleEl.remove();
      siteIntroStyleEl = null;
    }
  }

  function clickSiteIntroSkipNow() {
    if (!skipSiteIntroEnabled) return false;
    const btn = document.querySelector('.as-intro__skip');
    if (btn && typeof btn.click === 'function') {
      btn.click();
      emitToController('SITE_INTRO_SKIPPED', {});
      return true;
    }
    return false;
  }

  window.addEventListener('animeSamaIntroStart', () => {
    emitToController('SITE_INTRO_STATE', { active: true });
    if (!skipSiteIntroEnabled) return;
    syncSiteIntroStyle();
    setTimeout(() => {
      if (!clickSiteIntroSkipNow()) {
        setTimeout(clickSiteIntroSkipNow, 40);
      }
    }, 0);
  });

  window.addEventListener('animeSamaIntroEnd', () => {
    emitToController('SITE_INTRO_STATE', { active: false });
  });

  // --- Passive HLS .m3u8 playlist observation (read-only, never alters responses!) ---
  function parseMediaPlaylist(text, playlistUrl) {
    if (!text || !text.includes('#EXTINF:')) return;
    const lines = text.split(/\r?\n/);
    const segs = [];
    let cursor = 0;
    let pendingDur = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        const m = line.match(/^#EXTINF:([\d.]+)/);
        pendingDur = m ? parseFloat(m[1]) : null;
      } else if (!line.startsWith('#') && pendingDur !== null) {
        try {
          const absUrl = new URL(line, playlistUrl).href;
          segs.push({ url: absUrl, start: cursor, end: cursor + pendingDur, duration: pendingDur });
          cursor += pendingDur;
        } catch {}
        pendingDur = null;
      }
    }

    if (segs.length > 5) {
      hlsSegments = segs;
      emitToController('HLS_PLAYLIST_READY', {
        segmentCount: segs.length,
        totalDuration: Math.round(cursor * 100) / 100
      });
      if (pendingPrefetch) {
        const queued = pendingPrefetch;
        pendingPrefetch = null;
        prefetchSegmentsAt(queued.time, queued.count);
      }
    }
  }

  async function discoverPlaylistFromPerformance() {
    if (!origFetch) return false;
    try {
      const entries = performance.getEntriesByType('resource') || [];
      const m3u8s = entries
        .map((e) => e.name)
        .filter((u) => typeof u === 'string' && /\.m3u8(\?|$)/i.test(u) && !/iframes/i.test(u));

      const mediaUrl = m3u8s.find((u) => !/master\.m3u8/i.test(u));
      if (mediaUrl) {
        const r = await origFetch(mediaUrl);
        if (r.ok) {
          parseMediaPlaylist(await r.text(), r.url || mediaUrl);
          if (hlsSegments.length > 0) return true;
        }
      }

      const masterUrl =
        m3u8s.find((u) => /master\.m3u8/i.test(u)) ||
        getJwPlayer()?.getPlaylistItem?.()?.file ||
        getVideoJsPlayer()?.currentSrc?.();
      if (masterUrl && /\.m3u8(\?|$)/i.test(masterUrl)) {
        const r = await origFetch(masterUrl);
        if (r.ok) {
          const txt = await r.text();
          if (txt.includes('#EXTINF:')) {
            parseMediaPlaylist(txt, r.url || masterUrl);
            return hlsSegments.length > 0;
          }
          const subLine = txt
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l && !l.startsWith('#') && !/iframes/i.test(l));
          if (subLine) {
            const subUrl = new URL(subLine, r.url || masterUrl).href;
            const r2 = await origFetch(subUrl);
            if (r2.ok) {
              parseMediaPlaylist(await r2.text(), r2.url || subUrl);
              return hlsSegments.length > 0;
            }
          }
        }
      }
    } catch {}
    return false;
  }

  // Pure native HTTP cache warming (zero XHR monkey-patching, zero RAM retained!)
  async function prefetchSegmentsAt(targetSec, count = 2) {
    if (!origFetch || !Number.isFinite(targetSec)) return;
    if (hlsSegments.length === 0) await discoverPlaylistFromPerformance();
    if (hlsSegments.length === 0) {
      pendingPrefetch = { time: targetSec, count };
      return;
    }

    const startIdx = hlsSegments.findIndex((s) => s.end > Math.max(0, targetSec - 0.5));
    if (startIdx < 0) return;

    const targets = hlsSegments.slice(startIdx, startIdx + Math.min(count, 2));
    let fetched = 0;
    let totalBytes = 0;

    await Promise.all(
      targets.map(async (seg) => {
        if (prefetchedUrls.has(seg.url)) {
          fetched++;
          return;
        }
        prefetchedUrls.add(seg.url);
        try {
          const resp = await origFetch(seg.url, { cache: 'default' });
          if (!resp.ok) return;
          const buf = await resp.arrayBuffer();
          fetched++;
          totalBytes += buf.byteLength;
          // Immediately let buf be GC'd — Chromium's native HTTP cache now holds the segment!
        } catch {}
      })
    );

    emitToController('PREFETCH_RESULT', {
      ok: fetched > 0,
      targetSec,
      segmentsPrefetched: fetched,
      bytes: totalBytes
    });
  }

  // --- Offline MPEG-TS -> ADTS AAC -> 2 Hz 8-band Hann-FFT Extractor (0 impact on live <video>!) ---
  function extractAdtsAacFromTs(buffer) {
    const bytes = new Uint8Array(buffer);
    const len = bytes.length;
    let offset = 0;
    while (offset + 376 < len && !(bytes[offset] === 0x47 && bytes[offset + 188] === 0x47)) {
      offset++;
    }
    if (offset + 188 >= len) return null;

    let pmtPid = -1;
    let audioPid = -1;
    const chunks = [];
    let totalBytes = 0;

    for (let i = offset; i + 188 <= len; i += 188) {
      if (bytes[i] !== 0x47) continue;
      const pusi = (bytes[i + 1] & 0x40) !== 0;
      const pid = ((bytes[i + 1] & 0x1f) << 8) | bytes[i + 2];
      const afc = (bytes[i + 3] >> 4) & 0x03;
      if ((afc & 0x01) === 0) continue;

      let pos = i + 4;
      if (afc & 0x02) pos += 1 + bytes[pos];
      const end = i + 188;
      if (pos >= end) continue;

      if (pid === 0 && pmtPid < 0 && pusi) {
        const sec = pos + 1 + bytes[pos];
        if (sec + 12 < end && bytes[sec] === 0x00) {
          const secLen = ((bytes[sec + 1] & 0x0f) << 8) | bytes[sec + 2];
          const secEnd = Math.min(end, sec + 3 + secLen - 4);
          for (let p = sec + 8; p + 4 <= secEnd; p += 4) {
            if (((bytes[p] << 8) | bytes[p + 1]) !== 0) {
              pmtPid = ((bytes[p + 2] & 0x1f) << 8) | bytes[p + 3];
              break;
            }
          }
        }
        continue;
      }

      if (pid === pmtPid && audioPid < 0 && pusi) {
        const sec = pos + 1 + bytes[pos];
        if (sec + 12 < end && bytes[sec] === 0x02) {
          const secLen = ((bytes[sec + 1] & 0x0f) << 8) | bytes[sec + 2];
          const progInfoLen = ((bytes[sec + 10] & 0x0f) << 8) | bytes[sec + 11];
          const secEnd = Math.min(end, sec + 3 + secLen - 4);
          let p = sec + 12 + progInfoLen;
          while (p + 5 <= secEnd) {
            const streamType = bytes[p];
            const elemPid = ((bytes[p + 1] & 0x1f) << 8) | bytes[p + 2];
            const esInfoLen = ((bytes[p + 3] & 0x0f) << 8) | bytes[p + 4];
            if (streamType === 0x0f) {
              audioPid = elemPid;
              break;
            }
            p += 5 + esInfoLen;
          }
        }
        continue;
      }

      if (pid === audioPid) {
        let pStart = pos;
        if (
          pusi &&
          pStart + 9 <= end &&
          bytes[pStart] === 0x00 &&
          bytes[pStart + 1] === 0x00 &&
          bytes[pStart + 2] === 0x01
        ) {
          pStart += 9 + bytes[pStart + 8];
        }
        if (pStart < end) {
          const slice = bytes.subarray(pStart, end);
          chunks.push(slice);
          totalBytes += slice.byteLength;
        }
      }
    }

    if (totalBytes < 1024) return null;
    const out = new Uint8Array(totalBytes);
    let cursor = 0;
    for (const c of chunks) {
      out.set(c, cursor);
      cursor += c.byteLength;
    }
    return out.buffer;
  }

  function computePcmFingerprint(audioBuffer, skipSec, takeSec) {
    const N = 1024;
    const sr = audioBuffer.sampleRate || 44100;
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
    const edges = [80, 150, 260, 440, 740, 1200, 2000, 3000, 4200];
    const binHz = sr / N;

    const re = new Float32Array(N);
    const im = new Float32Array(N);
    const hann = new Float32Array(N);
    for (let i = 0; i < N; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));

    const data = [];
    const maxSec = Math.min(audioBuffer.duration - 0.1, skipSec + takeSec);

    for (let t = Math.max(0, skipSec); t <= maxSec; t += FP_STEP_SEC) {
      const startSample = Math.floor(t * sr);
      if (startSample + N > ch0.length) break;

      for (let i = 0; i < N; i++) {
        const s = ch1 ? 0.5 * (ch0[startSample + i] + ch1[startSample + i]) : ch0[startSample + i];
        re[i] = s * hann[i];
        im[i] = 0;
      }

      for (let i = 1, j = 0; i < N; i++) {
        let bit = N >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
          const tr = re[i]; re[i] = re[j]; re[j] = tr;
        }
      }
      for (let len = 2; len <= N; len <<= 1) {
        const ang = (-2 * Math.PI) / len;
        const wRe = Math.cos(ang);
        const wIm = Math.sin(ang);
        for (let i = 0; i < N; i += len) {
          let curRe = 1;
          let curIm = 0;
          const half = len >> 1;
          for (let j = 0; j < half; j++) {
            const uRe = re[i + j];
            const uIm = im[i + j];
            const vRe = re[i + j + half] * curRe - im[i + j + half] * curIm;
            const vIm = re[i + j + half] * curIm + im[i + j + half] * curRe;
            re[i + j] = uRe + vRe;
            im[i + j] = uIm + vIm;
            re[i + j + half] = uRe - vRe;
            im[i + j + half] = uIm - vIm;
            const nRe = curRe * wRe - curIm * wIm;
            curIm = curRe * wIm + curIm * wRe;
            curRe = nRe;
          }
        }
      }

      for (let b = 0; b < FP_BANDS; b++) {
        const lo = Math.max(1, Math.floor(edges[b] / binHz));
        const hi = Math.min(N / 2 - 1, Math.max(lo + 1, Math.ceil(edges[b + 1] / binHz)));
        let sum = 0;
        for (let k = lo; k <= hi; k++) {
          const mag = Math.hypot(re[k], im[k]) / N;
          const db = 20 * Math.log10(Math.max(mag, 1e-6));
          const byte = Math.max(0, Math.min(255, Math.round(((db + 100) / 70) * 255)));
          sum += byte;
        }
        data.push(Math.round(sum / (hi - lo + 1)));
      }
    }

    return data;
  }

  async function extractOfflineAudioFingerprint(startSec, durationSec, maxSegments = 2) {
    if (!origFetch || !Number.isFinite(startSec) || !Number.isFinite(durationSec) || durationSec <= 0) return null;
    if (hlsSegments.length === 0) await discoverPlaylistFromPerformance();
    if (hlsSegments.length === 0) return null;

    const startIdx = hlsSegments.findIndex((s) => s.end > Math.max(0, startSec + 0.1));
    if (startIdx < 0) return null;

    const segs = [];
    for (let i = startIdx; i < hlsSegments.length && segs.length < maxSegments; i++) {
      segs.push(hlsSegments[i]);
      if (hlsSegments[i].end >= startSec + durationSec) break;
    }
    if (segs.length === 0) return null;

    try {
      const aacBuffers = [];
      let totalAac = 0;
      for (const seg of segs) {
        const resp = await origFetch(seg.url, { cache: 'default' });
        if (!resp.ok) return null;
        const tsBuf = await resp.arrayBuffer();
        const aac = extractAdtsAacFromTs(tsBuf);
        if (aac) {
          aacBuffers.push(new Uint8Array(aac));
          totalAac += aac.byteLength;
        }
      }
      if (totalAac < 2048) return null;

      const merged = new Uint8Array(totalAac);
      let pos = 0;
      for (const b of aacBuffers) {
        merged.set(b, pos);
        pos += b.byteLength;
      }

      const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!OfflineCtx) return null;
      const tmpCtx = new OfflineCtx(1, 44100, 44100);
      const decoded = await tmpCtx.decodeAudioData(merged.buffer.slice(0));

      const skipInside = Math.max(0, startSec - segs[0].start);
      const data = computePcmFingerprint(decoded, skipInside, durationSec);
      const minFrames = durationSec <= 12 ? 6 : 12;
      if (data.length < FP_BANDS * minFrames) return null;

      return {
        startSec: Math.round(startSec * 100) / 100,
        endSec: Math.round((startSec + (data.length / FP_BANDS) * FP_STEP_SEC) * 100) / 100,
        stepSec: FP_STEP_SEC,
        bands: FP_BANDS,
        data
      };
    } catch {
      return null;
    }
  }

  // --- Passive read-only .m3u8 listeners (NEVER alters any network request or response!) ---
  if (origFetch) {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input?.url || '';
      const promise = origFetch(input, init);
      if (url && /\.m3u8(\?|$)/i.test(url) && !/iframes/i.test(url)) {
        promise
          .then((resp) => {
            if (!resp || !resp.ok) return;
            resp.clone().text().then((txt) => parseMediaPlaylist(txt, resp.url || url)).catch(() => {});
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      this.__asUrl = typeof url === 'string' ? new URL(url, location.href).href : '';
      this.__asMethod = String(method || 'GET').toUpperCase();
    } catch {
      this.__asUrl = '';
    }
    return origXhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (body) {
    const url = this.__asUrl || '';
    if (this.__asMethod === 'GET' && url && /\.m3u8(\?|$)/i.test(url) && !/iframes/i.test(url)) {
      this.addEventListener(
        'load',
        () => {
          try {
            if (this.status >= 200 && this.status < 300) {
              let txt = null;
              if (this.responseType === '' || this.responseType === 'text') txt = this.responseText;
              else if (this.response instanceof ArrayBuffer) txt = new TextDecoder('utf-8').decode(this.response);
              if (txt) parseMediaPlaylist(txt, this.responseURL || url);
            }
          } catch {}
        },
        { once: true }
      );
    }
    return origXhrSend.call(this, body);
  };

  // --- Fullscreen interception for persistent host-container fullscreen ---
  let pendingFsTarget = null;
  let pendingFsArgs = null;

  function interceptFullscreen(target, origFn, args) {
    if (!preserveFullscreenEnabled || bypassFullscreenHook) {
      return origFn.apply(target, args);
    }
    pendingFsTarget = target;
    pendingFsArgs = args;
    emitToController('REQUEST_HOST_FULLSCREEN', { enter: !hostIsFullscreen });
    return Promise.resolve();
  }

  if (origReqFs) {
    Element.prototype.requestFullscreen = function (...args) {
      return interceptFullscreen(this, origReqFs, args);
    };
  }
  if (origWebkitReqFs) {
    Element.prototype.webkitRequestFullscreen = function (...args) {
      return interceptFullscreen(this, origWebkitReqFs, args);
    };
  }

  // --- Universal Player Detection (JWPlayer 8 / Video.js / Plyr / hls.js / HTML5 <video>) ---
  function getJwPlayer() {
    try {
      if (typeof window.jwplayer === 'function') {
        const p = window.jwplayer();
        if (p && typeof p.getState === 'function') return p;
      }
    } catch {}
    return null;
  }

  function getVideoJsPlayer() {
    try {
      if (typeof window.videojs === 'function' && typeof window.videojs.getAllPlayers === 'function') {
        const list = window.videojs.getAllPlayers();
        if (list && list.length > 0) return list[0];
      }
    } catch {}
    return null;
  }

  function getHlsJsInstance() {
    try {
      if (window.hls && Array.isArray(window.hls.levels)) return window.hls;
      if (window.player?.hls && Array.isArray(window.player.hls.levels)) return window.player.hls;
      const v = document.querySelector('video');
      if (v?.hls && Array.isArray(v.hls.levels)) return v.hls;
    } catch {}
    return null;
  }

  function getPlyrPlayer() {
    try {
      const v = document.querySelector('video');
      if (v?.plyr) return v.plyr;
      if (window.player && typeof window.player.currentTime === 'number' && typeof window.player.play === 'function') {
        return window.player;
      }
    } catch {}
    return null;
  }

  function getVideoEl() {
    return document.querySelector('video');
  }

  function getQualityLevels() {
    const jw = getJwPlayer();
    if (jw && typeof jw.getQualityLevels === 'function') {
      try {
        const levels = jw.getQualityLevels() || [];
        return levels.map((lvl, idx) => ({
          index: idx,
          label: lvl.label || '',
          height: Number(lvl.height) || parseInt(String(lvl.label || '').match(/(\d{3,4})/)?.[1] || '0', 10) || 0,
          bitrate: Number(lvl.bitrate) || 0
        }));
      } catch {}
    }

    const hls = getHlsJsInstance();
    if (hls && Array.isArray(hls.levels) && hls.levels.length > 0) {
      return hls.levels.map((lvl, idx) => ({
        index: idx,
        label: lvl.height ? `${lvl.height}p` : `L${idx}`,
        height: Number(lvl.height) || 0,
        bitrate: Number(lvl.bitrate) || 0
      }));
    }

    const vjs = getVideoJsPlayer();
    if (vjs && typeof vjs.qualityLevels === 'function') {
      try {
        const ql = vjs.qualityLevels();
        const out = [];
        for (let i = 0; i < ql.length; i++) {
          out.push({
            index: i,
            label: ql[i].height ? `${ql[i].height}p` : `L${i}`,
            height: Number(ql[i].height) || 0,
            bitrate: Number(ql[i].bitrate) || 0
          });
        }
        return out;
      } catch {}
    }
    return [];
  }

  function applyQualityHeight(targetHeight) {
    if (!targetHeight || !Number.isFinite(targetHeight)) return false;

    const jw = getJwPlayer();
    if (jw && typeof jw.setCurrentQuality === 'function') {
      const levels = getQualityLevels().filter((l) => l.height > 0);
      if (levels.length > 0) {
        levels.sort((a, b) => Math.abs(a.height - targetHeight) - Math.abs(b.height - targetHeight));
        try { jw.setCurrentQuality(levels[0].index); return true; } catch {}
      }
    }

    const hls = getHlsJsInstance();
    if (hls && Array.isArray(hls.levels) && hls.levels.length > 0) {
      const levels = hls.levels.map((l, idx) => ({ index: idx, height: Number(l.height) || 0 })).filter((l) => l.height > 0);
      if (levels.length > 0) {
        levels.sort((a, b) => Math.abs(a.height - targetHeight) - Math.abs(b.height - targetHeight));
        try { hls.currentLevel = levels[0].index; return true; } catch {}
      }
    }

    const vjs = getVideoJsPlayer();
    if (vjs && typeof vjs.qualityLevels === 'function') {
      try {
        const ql = vjs.qualityLevels();
        let bestIdx = -1;
        let bestDiff = Infinity;
        for (let i = 0; i < ql.length; i++) {
          const h = Number(ql[i].height) || 0;
          if (h > 0 && Math.abs(h - targetHeight) < bestDiff) {
            bestDiff = Math.abs(h - targetHeight);
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) {
          for (let i = 0; i < ql.length; i++) ql[i].enabled = i === bestIdx;
          return true;
        }
      } catch {}
    }

    return false;
  }

  let playerHooked = false;
  function tryHookPlayers() {
    if (playerHooked) return;

    const jw = getJwPlayer();
    if (jw && typeof jw.on === 'function') {
      playerHooked = true;
      const emitLevels = () => {
        const levels = getQualityLevels();
        const curIdx = typeof jw.getCurrentQuality === 'function' ? jw.getCurrentQuality() : -1;
        const cur = levels[curIdx] || null;
        emitToController('QUALITY_INFO', { engine: 'jwplayer', levels, currentIndex: curIdx, currentHeight: cur?.height || null });
      };
      jw.on('levels', emitLevels);
      jw.on('levelsChanged', (ev) => {
        const levels = getQualityLevels();
        const idx = ev?.currentQuality ?? (typeof jw.getCurrentQuality === 'function' ? jw.getCurrentQuality() : -1);
        const lvl = levels[idx] || null;
        if (lvl && lvl.height > 0) {
          emitToController('QUALITY_USER_CHANGED', { height: lvl.height, label: lvl.label });
        }
      });
      jw.on('ready', emitLevels);
      if (jw.getState() && jw.getState() !== 'idle') emitLevels();
      return;
    }

    const hls = getHlsJsInstance();
    if (hls && typeof hls.on === 'function') {
      playerHooked = true;
      const emitHls = () => {
        const levels = getQualityLevels();
        const cur = levels[hls.currentLevel] || null;
        emitToController('QUALITY_INFO', { engine: 'hlsjs', levels, currentIndex: hls.currentLevel, currentHeight: cur?.height || null });
      };
      emitHls();
      hls.on('hlsLevelSwitched', (_e, data) => {
        const levels = getQualityLevels();
        const lvl = levels[data?.level];
        if (lvl && lvl.height > 0 && !hls.autoLevelEnabled) {
          emitToController('QUALITY_USER_CHANGED', { height: lvl.height, label: lvl.label });
        }
      });
    }
  }

  let hookTries = 0;
  const hookTimer = setInterval(() => {
    tryHookPlayers();
    if (playerHooked || ++hookTries > 30) clearInterval(hookTimer);
  }, 400);

  window.addEventListener('message', async (ev) => {
    if (ev.source !== window || !ev.data || ev.data.channel !== CHANNEL || ev.data.dir !== 'to-main') {
      return;
    }
    const { action, payload } = ev.data;
    const jw = getJwPlayer();
    const vjs = getVideoJsPlayer();
    const plyr = getPlyrPlayer();
    const video = getVideoEl();

    switch (action) {
      case 'SEEK': {
        const t = Number(payload?.time);
        if (!Number.isFinite(t) || t < 0) break;
        const wasPlaying = video ? !video.paused : true;
        if (jw && typeof jw.seek === 'function') {
          try { jw.seek(t); } catch { if (video) video.currentTime = t; }
        } else if (vjs && typeof vjs.currentTime === 'function') {
          try { vjs.currentTime(t); } catch { if (video) video.currentTime = t; }
        } else if (plyr) {
          try { plyr.currentTime = t; } catch { if (video) video.currentTime = t; }
        } else if (video) {
          video.currentTime = t;
        }
        if (wasPlaying && payload?.keepPlaying !== false) {
          setTimeout(() => {
            const v = getVideoEl();
            if (v && v.paused && !document.querySelector('.as-intro:not(.is-leaving)')) {
              if (jw && typeof jw.play === 'function') {
                try { jw.play(true); return; } catch {}
              }
              v.play().catch(() => {});
            }
          }, 350);
        }
        break;
      }

      case 'PLAY': {
        if (jw && typeof jw.play === 'function') {
          try { jw.play(true); break; } catch {}
        }
        if (vjs && typeof vjs.play === 'function') {
          try { vjs.play(); break; } catch {}
        }
        if (plyr && typeof plyr.play === 'function') {
          try { plyr.play(); break; } catch {}
        }
        if (video) video.play().catch(() => {});
        break;
      }

      case 'PAUSE': {
        if (jw && typeof jw.pause === 'function') {
          try { jw.pause(true); break; } catch {}
        }
        if (vjs && typeof vjs.pause === 'function') {
          try { vjs.pause(); break; } catch {}
        }
        if (plyr && typeof plyr.pause === 'function') {
          try { plyr.pause(); break; } catch {}
        }
        if (video) video.pause();
        break;
      }

      case 'SET_VOLUME': {
        const vol = payload?.volume;
        const muted = payload?.muted;
        if (typeof vol === 'number' && Number.isFinite(vol)) {
          const clamped = Math.max(0, Math.min(1, vol));
          if (jw && typeof jw.setVolume === 'function') {
            try { jw.setVolume(Math.round(clamped * 100)); } catch {}
          }
          if (vjs && typeof vjs.volume === 'function') {
            try { vjs.volume(clamped); } catch {}
          }
          if (video) video.volume = clamped;
        }
        if (typeof muted === 'boolean') {
          if (jw && typeof jw.setMute === 'function') {
            try { jw.setMute(muted); } catch {}
          }
          if (vjs && typeof vjs.muted === 'function') {
            try { vjs.muted(muted); } catch {}
          }
          if (video) video.muted = muted;
        }
        break;
      }

      case 'SET_QUALITY': {
        applyQualityHeight(Number(payload?.height));
        break;
      }

      case 'PREFETCH_HLS_AT': {
        prefetchSegmentsAt(Number(payload?.time), Number(payload?.count) || 2);
        break;
      }

      case 'EXTRACT_THEME_FP': {
        const { kind, startSec, endSec, tag } = payload || {};
        const takeDur =
          kind === 'intermission'
            ? Math.min(12, Math.max(4, Number.isFinite(endSec - startSec) ? endSec - startSec : 8))
            : kind === 'preview'
              ? Math.min(16, Math.max(6, Number.isFinite(endSec - startSec) ? endSec - startSec : 14))
              : 20;
        const fp = await extractOfflineAudioFingerprint(startSec, takeDur, 2);
        if (fp) {
          emitToController('THEME_FP_EXTRACTED', {
            kind,
            fingerprint: {
              tag: tag || `${kind}-${Math.round(endSec - startSec)}`,
              stepSec: fp.stepSec,
              bands: fp.bands,
              offsetFromThemeStart: 0,
              themeDuration: Math.round((endSec - startSec) * 100) / 100,
              data: fp.data
            }
          });
        }
        break;
      }

      case 'SCAN_OFFLINE_THEME_WINDOW': {
        const { kind, startSec, durationSec, maxSegments } = payload || {};
        const fp = await extractOfflineAudioFingerprint(startSec, durationSec, maxSegments || 3);
        if (fp) {
          emitToController('OFFLINE_THEME_WINDOW_EXTRACTED', { kind, fingerprint: fp });
        }
        break;
      }

      case 'VERIFY_CANDIDATES_AUDIO': {
        const { kind, candidates } = payload || {};
        if (!Array.isArray(candidates) || candidates.length === 0) break;
        const samples = await Promise.all(
          candidates.slice(0, 3).map(async (c) => {
            const fp = await extractOfflineAudioFingerprint(Math.max(0, c.start - 2), 18, 2);
            return fp ? { candidate: c, fingerprint: fp } : null;
          })
        );
        const valid = samples.filter(Boolean);
        if (valid.length > 0) {
          emitToController('CANDIDATE_FPS_EXTRACTED', { kind, samples: valid });
        }
        break;
      }

      case 'EXTRACT_RECAP_RANGE_FP': {
        const { role, startSec, durationSec, maxSegments } = payload || {};
        const fp = await extractOfflineAudioFingerprint(startSec, durationSec, maxSegments || 4);
        if (fp) {
          emitToController('RECAP_RANGE_FP_EXTRACTED', { role, fingerprint: fp });
        }
        break;
      }

      case 'EXTRACT_INTERMISSION_RECAP': {
        const { index, preStart, preDuration, postStart, postDuration } = payload || {};
        const [preTail, postHead] = await Promise.all([
          extractOfflineAudioFingerprint(preStart, preDuration, 3),
          extractOfflineAudioFingerprint(postStart, postDuration, 3)
        ]);
        if (preTail && postHead) {
          emitToController('INTERMISSION_RECAP_FP_EXTRACTED', { index, preTail, postHead });
        }
        break;
      }

      case 'SET_FS_CONFIG': {
        if (typeof payload?.preserveFullscreen === 'boolean') {
          preserveFullscreenEnabled = payload.preserveFullscreen;
        }
        if (typeof payload?.hostIsFullscreen === 'boolean') {
          hostIsFullscreen = payload.hostIsFullscreen;
        }
        if (typeof payload?.skipSiteIntro === 'boolean') {
          skipSiteIntroEnabled = payload.skipSiteIntro;
          syncSiteIntroStyle();
          if (skipSiteIntroEnabled) clickSiteIntroSkipNow();
        }
        break;
      }

      case 'DISMISS_RESUME_PROMPT': {
        const noBtn = document.getElementById('resume-no');
        if (noBtn) noBtn.click();
        else document.getElementById('resume-overlay')?.remove();
        break;
      }

      case 'FALLBACK_NATIVE_FULLSCREEN': {
        if (pendingFsTarget && origReqFs) {
          bypassFullscreenHook = true;
          try { origReqFs.apply(pendingFsTarget, pendingFsArgs || []); } catch {} finally {
            bypassFullscreenHook = false;
            pendingFsTarget = null;
            pendingFsArgs = null;
          }
        }
        break;
      }

      default:
        break;
    }
  });

  window.addEventListener('pagehide', () => {
    clearInterval(hookTimer);
    prefetchedUrls.clear();
    hlsSegments = [];
    pendingPrefetch = null;
  });
})();
