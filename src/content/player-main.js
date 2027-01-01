/**
 * MAIN-world universal player adapter inside video embed iframes
 * (Vidmoly/ansembed, Uqload, VOE, Earnvids, VK, Video.js, Plyr, hls.js, HTML5 <video>).
 * Runs at document_start ONLY when embedded inside an anime-sama.* top-level page.
 *
 * Design principles for rock-solid playback:
 * - NEVER hijack or mock XMLHttpRequest/fetch segment responses (zero hls.js loader interference).
 * - NEVER attach WebAudio createMediaElementSource() to the live <video> element (zero audio clock stall).
 * - Post-OP HLS prefetch warms Chromium's native HTTP cache via clean read-only fetch().
 * - Audio fingerprints come from the segments the player downloads anyway (copied, never altered).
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
  const { FP_RATE, FP_SIZE, FP_HOP, FP_FPS, fingerprint } = globalThis.asFingerprint;

  let hlsSegments = []; // [{ url, start, end, duration }]
  let pendingPrefetch = null;
  let prefetchChain = Promise.resolve();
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

  // --- Boutons du lecteur ---
  // Un épisode préchargé attend en pause : le lecteur y affiche −10, pause et +10, et ne les cache plus quand la
  // lecture repart toute seule (gênant surtout en tablette). Sans geste de sa part, on les cache nous-mêmes.
  let touchedAt = -Infinity;
  for (const type of ['pointermove', 'pointerdown', 'touchstart']) {
    window.addEventListener(type, (e) => { if (e.isTrusted) touchedAt = performance.now(); }, { capture: true, passive: true });
  }
  function hideControls() {
    const video = document.querySelector('video');
    if (!video || video.paused || performance.now() - touchedAt < 2600) return;
    const left = document.querySelectorAll('.anime-pause-overlay.is-visible');
    left.forEach((el) => {
      el.classList.remove('is-visible');
      el.setAttribute('aria-hidden', 'true');
    });
    const root = getJwPlayer()?.getContainer?.();
    const jwShown = Boolean(root && !root.classList.contains('jw-flag-user-inactive'));
    if (jwShown) root.classList.add('jw-flag-user-inactive');
    if (left.length || jwShown) emitToController('NOTE', { type: 'boutons_caches', detail: { calque: left.length, jw: jwShown } });
  }
  function hideControlsSoon() {
    for (const ms of [0, 300, 1200, 2800]) setTimeout(hideControls, ms);
  }
  document.addEventListener('playing', hideControlsSoon, true);

  // --- tout caché en plein écran : la vidéo et ses sous-titres restent seuls, quoi que le lecteur affiche ensuite.
  // Les parents de la vidéo restent visibles : c'est à eux que vont le clavier et les clics. Les boutons des autres
  // extensions sont souvent posés hors de body.
  const SUBS = '.jw-captions, .vjs-text-track-display, .plyr__captions';
  const NU = `html[data-as-nu], html[data-as-nu] * { cursor: none !important; }
    html[data-as-nu] *:not(video, ${SUBS}, :is(${SUBS}) *, :has(video, ${SUBS})) { visibility: hidden !important; opacity: 0 !important; transition: none !important; }
    html[data-as-nu] :has(video)::before, html[data-as-nu] :has(video)::after { opacity: 0 !important; }
    html[data-as-nu] video::-webkit-media-controls { display: none !important; }`;
  let bareSheet = null;
  function setBare(on) {
    if (on && !bareSheet) {
      bareSheet = new CSSStyleSheet();
      bareSheet.replaceSync(NU);
    }
    if (on && !document.adoptedStyleSheets.includes(bareSheet)) document.adoptedStyleSheets.push(bareSheet);
    document.documentElement.toggleAttribute('data-as-nu', on);
    // Un bouton caché garderait le clavier un instant, puis le perdrait
    const a = document.activeElement;
    if (on && a && !a.contains(getVideoEl())) a.blur();
  }
  // Rien ne doit apparaître avant le premier ordre de la page : cadre qui change d'adresse pendant que tout est caché, ou
  // épisode suivant mis à l'écran avant d'avoir fini de charger
  if (['as-nu', 'as-preload-frame'].includes(window.name)) setBare(true);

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

  // Certains lecteurs (VOE) redonnent des jetons neufs à chaque lecture de la playlist : le même morceau change
  // d'adresse. On le reconnaît à son chemin, et on reprend les jetons du lecteur, sinon ce qu'on met au chaud ne sert à rien.
  const pathOf = (url) => { try { return new URL(url).pathname; } catch { return url; } };
  let distinctPaths = false;
  function segmentIndex(url) {
    const exact = hlsSegments.findIndex((s) => s.url === url);
    if (exact >= 0 || !distinctPaths) return exact;
    const path = pathOf(url);
    const idx = hlsSegments.findIndex((s) => s.path === path);
    if (idx < 0) return idx;
    const theirs = new URL(url);
    const { search } = new URL(hlsSegments[idx].url);
    if (hlsSegments.every((s) => s.url.endsWith(search))) for (const s of hlsSegments) s.url = theirs.origin + s.path + theirs.search;
    return idx;
  }

  // --- refus du serveur : 502 quand il est en panne (3x18, 23/12), 403 sur les morceaux quand le lien est périmé (12 h chez
  // Vidmoly, 4 h chez Uqload ; la playlist, elle, répond encore). La date est dans l'adresse : s = début, e = durée.
  function linkDates(url) {
    try {
      const q = new URL(url).searchParams;
      const [since, lasts] = [Number(q.get('s')), Number(q.get('e'))];
      return since > 1e9 ? { depuis: since * 1000, fin: lasts > 0 ? (since + lasts) * 1000 : null } : {};
    } catch { return {}; }
  }
  const linkAge = (url) => { const { depuis } = linkDates(url); return depuis ? Math.round((Date.now() - depuis) / 60000) : null; };
  const isVideoUrl = (url) => segmentIndex(url) >= 0 || (/\.m3u8(\?|$)/i.test(url) && !/iframes/i.test(url));
  const asked = (url) => { if (/\.m3u8(\?|$)/i.test(url) && !/iframes/i.test(url)) emitToController('ASKED', { url }); };
  function refused(url, http) {
    if (url && isVideoUrl(url)) emitToController('REFUSED', { http, url });
  }

  // --- Passive HLS .m3u8 playlist observation (read-only, never alters responses!) ---
  function parseMediaPlaylist(text, playlistUrl) {
    if (!text || !text.includes('#EXTINF:')) return;
    const lines = text.split(/\r?\n/);
    const segs = [];
    let cursor = 0;
    let pendingDur = null;
    let header = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXT-X-MAP:')) {
        try { header = new URL(line.match(/URI="([^"]+)"/)[1], playlistUrl).href; } catch {}
      } else if (line.startsWith('#EXTINF:')) {
        const m = line.match(/^#EXTINF:([\d.]+)/);
        pendingDur = m ? parseFloat(m[1]) : null;
      } else if (!line.startsWith('#') && pendingDur !== null) {
        try {
          const absUrl = new URL(line, playlistUrl).href;
          segs.push({ url: absUrl, path: pathOf(absUrl), start: cursor, end: cursor + pendingDur, duration: pendingDur });
          cursor += pendingDur;
        } catch {}
        pendingDur = null;
      }
    }

    if (segs.length <= 5) return;
    if (header) openMp4(segs, cursor, header);
    else useSegments(segs, cursor);
  }

  function useSegments(segs, length) {
    // Changement de qualité : même épisode, même horloge. Le calage n'est refait que pour une autre vidéo.
    if (Math.abs(length - playlistLength) > 5) ptsBase = null;
    playlistLength = length;
    hlsSegments = segs;
    emitToController('LINK', linkDates(segs[0].url));
    distinctPaths = new Set(segs.map((s) => s.path)).size === segs.length;
    heardSegments.clear();
    realStarts.clear();
    if (!sound) lastPcm = null;
    if (pendingPrefetch !== null) {
      const queued = pendingPrefetch;
      pendingPrefetch = null;
      prefetchSegmentsAt(queued);
    }
  }

  // Morceaux MP4 (VOE, certains épisodes) : son et image dans deux playlists, chacune avec son en-tête
  let sound = null;
  const early = [];
  async function openMp4(segs, length, headerUrl) {
    try {
      const init = new Uint8Array(await (await origFetch(headerUrl)).arrayBuffer());
      const names = new TextDecoder('latin1').decode(init);
      if (names.includes('vide')) return useSegments(segs, length);
      if (!names.includes('soun') || sound) return undefined;
      const { start } = findBox(init, ['moov', 'trak', 'mdia', 'mdhd']);
      const timescale = new DataView(init.buffer).getUint32(start + (init[start] ? 20 : 12));
      sound = { segs, init, timescale, base: null, heard: new Set() };
      for (const [url, bytes] of early.splice(0)) hearMp4(url, bytes);
    } catch {}
    return undefined;
  }
  function findBox(bytes, [name, ...rest], from = 0, to = bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let at = from; at + 8 <= to;) {
      const size = view.getUint32(at) || to - at;
      if (size < 8) return null;
      if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === name) {
        return rest.length ? findBox(bytes, rest, at + 8, Math.min(to, at + size)) : { start: at + 8, end: at + size };
      }
      at += size;
    }
    return null;
  }
  function hearMp4(url, bytes) {
    if (!sound) {
      // L'en-tête n'est pas encore lu. Le son pèse peu : au-delà de 800 ko, c'est de l'image.
      if (early.length < 8 && bytes.length < 800000) early.push([url, bytes.slice()]);
      return;
    }
    const path = pathOf(url);
    const idx = sound.segs.findIndex((s) => s.path === path);
    const time = idx >= 0 && !sound.heard.has(idx) ? findBox(bytes, ['moof', 'traf', 'tfdt']) : null;
    if (!time) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const at = (bytes[time.start] ? Number(view.getBigUint64(time.start + 4)) : view.getUint32(time.start + 4)) / sound.timescale;
    sound.heard.add(idx);
    sound.base ??= at - sound.segs[idx].start;
    const startSec = at - sound.base;
    const file = new Uint8Array(sound.init.length + bytes.length);
    file.set(sound.init);
    file.set(bytes, sound.init.length);
    listenChain = listenChain.then(() => fingerprintSegment(idx, startSec, file.buffer)).catch(() => {});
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

  // Met l'arrivée d'un saut dans le cache du navigateur. Les segments sont coupés aux images clés : leur vrai
  // début s'écarte de 0 à 4 s de la playlist. On prend donc aussi celui d'avant quand la cible est près du bord.
  async function prefetchSegmentsAt(targetSec) {
    if (!origFetch || !Number.isFinite(targetSec)) return;
    if (hlsSegments.length === 0) await discoverPlaylistFromPerformance();
    if (hlsSegments.length === 0) {
      pendingPrefetch = targetSec;
      return;
    }
    let drift = 0;
    let nearest = Infinity;
    for (const [idx, start] of realStarts) {
      const away = Math.abs(hlsSegments[idx].start - targetSec);
      if (away < nearest) {
        nearest = away;
        drift = start - hlsSegments[idx].start;
      }
    }
    const at = Math.max(0, targetSec - drift);
    const main = hlsSegments.findIndex((s) => s.end > at);
    if (main < 0) return;
    const wanted = [main];
    if (main > 0 && at - hlsSegments[main].start < 4) wanted.push(main - 1);
    if (hlsSegments[main].end - at < 6 && main + 1 < hlsSegments.length) wanted.push(main + 1);

    const urls = wanted.map((idx) => hlsSegments[idx].url);
    if (sound) urls.push(...sound.segs.filter((s) => s.end > at - 1 && s.start < at + 12).map((s) => s.url));

    const started = performance.now();
    let bytes = 0;
    let got = 0;
    let http = 200;
    let bad = null;
    const began = heardSegments.size + prefetchedUrls.size + realStarts.size > 0;
    for (const url of urls) {
      if (!prefetchedUrls.has(url)) {
        try {
          const resp = await origFetch(url, { cache: 'default', priority: 'low' });
          http = resp.status;
          if (!resp.ok) {
            bad = url;
            continue;
          }
          // Lu au fil de l'eau et jeté : seul le cache du navigateur doit le garder, pas la mémoire (10 à 20 Mo par morceau)
          const reader = resp.body.getReader();
          for (let part = await reader.read(); !part.done; part = await reader.read()) bytes += part.value.length;
          prefetchedUrls.add(url);
        } catch {
          http = 0;
          bad = url;
          continue;
        }
      }
      got++;
    }
    emitToController('PREFETCH_RESULT', { vers: targetSec, segments: `${got}/${urls.length}`, Mo: bytes / 1e6, ms: Math.round(performance.now() - started), http, lien_min: linkAge(urls[0]), sur: began || http >= 400, url: bad });
  }

  const heardSegments = new Set();
  // Vrai début de chaque segment entendu, dans l'horloge du lecteur
  const realStarts = new Map();
  let playlistLength = 0;
  let ptsBase = null;
  let lastPcm = null;
  let listenChain = Promise.resolve();

  // La playlist avance d'environ 1,6 s de moins que le lecteur : seul l'horodatage du flux
  // donne la vraie position (hls.js cale son horloge sur le premier segment reçu).
  function hearSegment(url, buffer) {
    if (/\.(m4s|mp4|m4a)$/i.test(pathOf(url))) return hearMp4(url, new Uint8Array(buffer));
    const idx = segmentIndex(url);
    if (idx < 0 || heardSegments.has(idx)) return;
    const audio = extractAdtsAacFromTs(buffer);
    if (!audio || audio.pts === null) return;
    heardSegments.add(idx);
    if (ptsBase === null) ptsBase = audio.pts - hlsSegments[idx].start;
    const startSec = audio.pts - ptsBase;
    realStarts.set(idx, startSec);
    listenChain = listenChain.then(() => fingerprintSegment(idx, startSec, audio.data)).catch(() => {});
  }

  // Épisode déjà mesuré : rien à y reconnaître, le son n'est pas analysé
  let listening = true;
  async function fingerprintSegment(idx, startSec, aac) {
    if (!listening) return;
    const ctx = new OfflineAudioContext(1, 1, FP_RATE);
    const decoded = await ctx.decodeAudioData(aac);
    const left = decoded.getChannelData(0);
    const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;
    // Fin du segment précédent, pour ne pas laisser de trou à la jointure
    const before = lastPcm?.idx === idx - 1 ? lastPcm.pcm.subarray(-(FP_SIZE + FP_HOP)) : new Float32Array(0);
    const pcm = new Float32Array(before.length + left.length);
    pcm.set(before);
    for (let i = 0; i < left.length; i++) pcm[before.length + i] = (left[i] + right[i]) / 2;
    lastPcm = { idx, pcm };

    // Par tranches, pour ne jamais bloquer la page du lecteur
    const words = [0];
    const slice = 24;
    const total = Math.floor((pcm.length - FP_SIZE) / FP_HOP) + 1;
    for (let f = 0; f + 1 < total; f += slice) {
      const part = pcm.subarray(f * FP_HOP, Math.min(pcm.length, (f + slice) * FP_HOP + FP_SIZE));
      words.push(...fingerprint(part).subarray(1));
      await new Promise((r) => setTimeout(r));
    }
    emitToController('AUDIO_WORDS', {
      startSec: Math.round((startSec - before.length / FP_RATE) * 1000) / 1000,
      endSec: startSec + left.length / FP_RATE,
      words
    });
  }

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
    let pts = null;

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
          if (pts === null && bytes[pStart + 7] & 0x80) {
            const p = pStart + 9;
            pts =
              ((bytes[p] & 0x0e) * 0x20000000 +
                (bytes[p + 1] << 22) +
                ((bytes[p + 2] & 0xfe) << 14) +
                (bytes[p + 3] << 7) +
                (bytes[p + 4] >> 1)) /
              90000;
          }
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
    return { data: out.buffer, pts };
  }

  // --- Passive read-only .m3u8 listeners (NEVER alters any network request or response!) ---
  if (origFetch) {
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input?.url || '';
      asked(url);
      const promise = origFetch(input, init);
      promise.then((resp) => { if (resp.status >= 400) refused(url, resp.status); }, (e) => { if (e?.name !== 'AbortError') refused(url, 0); });
      if (segmentIndex(url) >= 0) {
        promise
          .then((resp) => resp.ok && resp.clone().arrayBuffer().then((buf) => hearSegment(url, buf)))
          .catch(() => {});
      }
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
    if (this.__asUrl) asked(this.__asUrl);
    if (!this.__asHeard) {
      this.__asHeard = true;
      // Posé avant l'écouteur de hls.js, qui vide ensuite le tampon en le passant à son worker
      this.addEventListener('readystatechange', () => {
        if (this.readyState !== 4 || this.status < 200 || this.status >= 300) return;
        if (this.responseType !== 'arraybuffer' || !this.response) return;
        try { hearSegment(this.__asUrl, this.response); } catch {}
      });
      this.addEventListener('load', () => { if (this.status >= 400) refused(this.__asUrl, this.status); });
      for (const type of ['error', 'timeout']) this.addEventListener(type, () => refused(this.__asUrl, 0));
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

  // --- plein écran : la page du site le tient, pour qu'il survive au changement de lecteur. Celui-ci doit croire qu'il y
  // est : sans ça, son bouton garde un état faux, et le clic suivant ne fait rien ou fait sortir (23/12, n° 32).
  let pendingFsTarget = null;
  let pendingFsArgs = null;
  const doc = Document.prototype;
  const realElement = Object.getOwnPropertyDescriptor(doc, 'fullscreenElement')?.get;
  const origExitFs = doc.exitFullscreen;
  const fsTarget = () => (pendingFsTarget?.isConnected ? pendingFsTarget : document.querySelector('.jwplayer, .video-js, .plyr') || document.querySelector('video')?.parentElement || document.documentElement);

  function setHostFullscreen(active) {
    if (active === hostIsFullscreen) return;
    hostIsFullscreen = active;
    if (!preserveFullscreenEnabled || realElement?.call(document)) return;
    for (const type of ['fullscreenchange', 'webkitfullscreenchange']) fsTarget().dispatchEvent(new Event(type, { bubbles: true }));
  }

  if (realElement) {
    const seen = function () { return realElement.call(this) || (this === document && preserveFullscreenEnabled && hostIsFullscreen ? fsTarget() : null); };
    for (const name of ['fullscreenElement', 'webkitFullscreenElement', 'webkitCurrentFullScreenElement']) Object.defineProperty(doc, name, { configurable: true, get: seen });
    for (const name of ['fullscreen', 'webkitIsFullScreen']) Object.defineProperty(doc, name, { configurable: true, get() { return Boolean(seen.call(this)); } });
    const leave = function () {
      if (this !== document || realElement.call(this) || !preserveFullscreenEnabled || !hostIsFullscreen) return origExitFs.call(this);
      emitToController('REQUEST_HOST_FULLSCREEN', { enter: false });
      return Promise.resolve();
    };
    for (const name of ['exitFullscreen', 'webkitExitFullscreen', 'webkitCancelFullScreen']) if (name in doc) doc[name] = leave;
  }

  function interceptFullscreen(target, origFn, args) {
    if (!preserveFullscreenEnabled || bypassFullscreenHook) {
      return origFn.apply(target, args);
    }
    pendingFsTarget = target;
    pendingFsArgs = args;
    emitToController('REQUEST_HOST_FULLSCREEN', { enter: true });
    return Promise.resolve();
  }

  if (origReqFs) {
    Element.prototype.requestFullscreen = function (...args) {
      return interceptFullscreen(this, origReqFs, args);
    };
  }
  if (origWebkitReqFs) {
    for (const name of ['webkitRequestFullscreen', 'webkitRequestFullScreen']) {
      Element.prototype[name] = function (...args) {
        return interceptFullscreen(this, origWebkitReqFs, args);
      };
    }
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

  // Sa hauteur à lui, ou 0. Un lecteur commence souvent par sa version SD (Uqload : 360 pendant 6 s) : s'il a mieux, on le
  // lui demande tout de suite. Une fois par vidéo : après, le menu du lecteur est à lui.
  let wantedHeight = null;
  let settled = '';
  let settledAt = -Infinity;
  function settleQuality() {
    const levels = getQualityLevels().filter((l) => l.height > 0);
    const key = `${wantedHeight}:${levels.map((l) => l.height)}`;
    if (wantedHeight === null || !levels.length || key === settled) return;
    const fine = levels.filter((l) => l.height >= 720);
    const from = fine.length ? fine : levels;
    const target = wantedHeight || (fine.length && fine.length < levels.length ? Infinity : 0);
    settled = key;
    if (!target) return;
    const { index } = target === Infinity
      ? from.reduce((a, b) => (b.height > a.height ? b : a))
      : from.reduce((a, b) => (Math.abs(b.height - target) < Math.abs(a.height - target) ? b : a));

    const jw = getJwPlayer();
    const hls = getHlsJsInstance();
    const vjs = getVideoJsPlayer();
    settledAt = performance.now();
    try {
      if (typeof jw?.setCurrentQuality === 'function') {
        if (jw.getCurrentQuality?.() !== index) jw.setCurrentQuality(index);
      } else if (hls?.levels?.length) {
        if (hls.autoLevelEnabled || hls.currentLevel !== index) hls.currentLevel = index;
      } else if (typeof vjs?.qualityLevels === 'function') {
        const ql = vjs.qualityLevels();
        for (let i = 0; i < ql.length; i++) ql[i].enabled = i === index;
      }
    } catch {}
  }
  // Notre propre réglage n'est pas son choix : il ne doit pas être retenu
  const changedByHim = () => performance.now() - settledAt > 2000;

  // Le lecteur renonce pour de bon (une playlist qui ne vient pas en 10 s lui suffit) et ne réessaie jamais
  const gaveUp = (engine) => (e) => emitToController('PLAYER_ERROR', { lecteur: engine, code: e?.code ?? e?.details ?? null, texte: String(e?.message || e?.type || '').slice(0, 120) });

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
        settleQuality();
      };
      jw.on('levels', emitLevels);
      jw.on('levelsChanged', (ev) => {
        const levels = getQualityLevels();
        const idx = ev?.currentQuality ?? (typeof jw.getCurrentQuality === 'function' ? jw.getCurrentQuality() : -1);
        const lvl = levels[idx] || null;
        if (lvl && lvl.height > 0 && changedByHim()) {
          emitToController('QUALITY_USER_CHANGED', { height: lvl.height, label: lvl.label });
        }
      });
      jw.on('ready', emitLevels);
      jw.on('error', gaveUp('jwplayer'));
      jw.on('setupError', gaveUp('jwplayer'));
      if (jw.getState() === 'error') gaveUp('jwplayer')();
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
        settleQuality();
      };
      emitHls();
      hls.on('hlsManifestParsed', emitHls);
      hls.on('hlsError', (_e, data) => { if (data?.fatal) gaveUp('hlsjs')(data); });
      hls.on('hlsLevelSwitched', (_e, data) => {
        const levels = getQualityLevels();
        const lvl = levels[data?.level];
        if (lvl && lvl.height > 0 && !hls.autoLevelEnabled && changedByHim()) {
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
        // Deuxième essai : le lecteur n'a pas obéi, on parle à la vidéo elle-même
        if (payload?.direct && video) {
          video.currentTime = t;
        } else if (jw && typeof jw.seek === 'function') {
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

      case 'BARE': {
        setBare(Boolean(payload?.on));
        break;
      }

      case 'SET_VOLUME': {
        const vol = payload?.volume;
        const muted = payload?.muted;
        const clamped = Math.max(0, Math.min(1, vol));
        // JW Player remet le son dès qu'on règle son volume, même au même : sans geste, le navigateur arrête alors la vidéo
        if (typeof vol === 'number' && Number.isFinite(vol) && !(video && Math.abs(video.volume - clamped) < 0.005)) {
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
        wantedHeight = Number(payload?.height) || 0;
        settleQuality();
        break;
      }

      case 'PREFETCH_HLS_AT': {
        prefetchChain = prefetchChain.then(() => prefetchSegmentsAt(Number(payload?.time))).catch(() => {});
        break;
      }

      case 'HIDE_CONTROLS': {
        hideControlsSoon();
        break;
      }

      case 'SET_FS_CONFIG': {
        if (typeof payload?.preserveFullscreen === 'boolean') {
          preserveFullscreenEnabled = payload.preserveFullscreen;
        }
        if (typeof payload?.hostIsFullscreen === 'boolean') {
          setHostFullscreen(payload.hostIsFullscreen);
        }
        if (typeof payload?.listen === 'boolean') listening = payload.listen;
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
        else document.querySelector('#resume-overlay, .uqrs')?.remove();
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
    lastPcm = null;
    pendingPrefetch = null;
  });
})();
