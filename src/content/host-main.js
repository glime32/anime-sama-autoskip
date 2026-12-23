/**
 * MAIN-world bridge on anime-sama.* episode pages.
 * Safely reads Anime-Sama's episode arrays, resolves next-episode links via
 * native resoudreLien(), and synchronizes Anime-Sama UI/history upon instant iframe swap.
 */
(() => {
  'use strict';

  const CHANNEL = 'AS_HOST_BRIDGE';

  function getSelects() {
    return {
      epSelect: document.getElementById('selectEpisodes'),
      playerSelect: document.getElementById('selectLecteurs')
    };
  }

  function getRawLink(playerIdx, epIdx) {
    const arr = window['eps' + (playerIdx + 1)];
    if (!Array.isArray(arr)) return null;
    return arr[epIdx] || null;
  }

  function getHostInfoForLink(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return { host: null, name: null, dead: true };
    const infos = window.lecteursInfos || {};
    const meta = window.epsMeta || {};

    let hostname = null;
    let dead = false;

    if (rawUrl.startsWith('lien:')) {
      const mt = meta[rawUrl.slice(5)];
      if (mt && mt[0]) {
        hostname = String(mt[0]).toLowerCase().replace(/^www\./, '');
        if (mt[1] === 1 || mt[1] === 2) dead = true;
      }
    } else {
      try {
        hostname = new URL(rawUrl, location.href).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        hostname = null;
      }
    }

    let info = null;
    if (hostname) {
      const parts = hostname.split('.');
      for (let i = 0; i < parts.length - 1; i++) {
        const d = parts.slice(i).join('.');
        if (infos[d]) {
          info = infos[d];
          break;
        }
      }
    }

    if (info && info.mort) dead = true;
    const name = info?.nom || (hostname ? hostname.split('.').slice(-2, -1)[0] : null);
    return { host: hostname, name, dead };
  }

  function pickBestPlayerForEpisode(epIdx, preferredHostName, fallbackPlayerIdx) {
    const { playerSelect } = getSelects();
    if (!playerSelect) return 0;
    const count = playerSelect.options.length;

    // 1. Try matching preferred player host name (e.g. "Vidmoly", "Uqload")
    if (preferredHostName) {
      const target = preferredHostName.toLowerCase();
      for (let k = 0; k < count; k++) {
        const raw = getRawLink(k, epIdx);
        if (!raw) continue;
        const info = getHostInfoForLink(raw);
        if (!info.dead && info.name && info.name.toLowerCase() === target) {
          return k;
        }
      }
    }

    // 2. Try fallback player index if working
    if (fallbackPlayerIdx >= 0 && fallbackPlayerIdx < count) {
      const raw = getRawLink(fallbackPlayerIdx, epIdx);
      const info = getHostInfoForLink(raw);
      if (raw && !info.dead) return fallbackPlayerIdx;
    }

    // 3. First working player
    for (let k = 0; k < count; k++) {
      const raw = getRawLink(k, epIdx);
      const info = getHostInfoForLink(raw);
      if (raw && !info.dead) return k;
    }

    return Math.max(0, fallbackPlayerIdx);
  }

  function resolveRawLink(rawUrl) {
    return new Promise((resolve) => {
      if (!rawUrl || typeof rawUrl !== 'string') {
        resolve(null);
        return;
      }
      if (!rawUrl.startsWith('lien:')) {
        resolve(rawUrl.replace(/vidmoly\.(to|net)/g, 'vidmoly.biz'));
        return;
      }
      if (typeof window.resoudreLien === 'function') {
        try {
          window.resoudreLien(rawUrl, (realUrl) => {
            resolve(realUrl ? realUrl.replace(/vidmoly\.(to|net)/g, 'vidmoly.biz') : null);
          });
          return;
        } catch {
          // fall through to direct fetch
        }
      }
      const id = rawUrl.slice(5);
      const jeton = window.epsJeton || '';
      fetch('/api/lien.php?j=' + encodeURIComponent(jeton) + '&l=' + encodeURIComponent(id), {
        credentials: 'same-origin'
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => resolve(d && d.u ? d.u.replace(/vidmoly\.(to|net)/g, 'vidmoly.biz') : null))
        .catch(() => resolve(null));
    });
  }

  // Lecteurs où l'épisode existe en version légère : Uqload d'abord, Vidmoly (1080p seulement) jamais
  async function lightSources(epIdx) {
    const { playerSelect } = getSelects();
    const found = [];
    for (let k = 0; k < (playerSelect?.options.length || 0); k++) {
      const raw = getRawLink(k, epIdx);
      if (!raw) continue;
      const info = getHostInfoForLink(raw);
      if (info.dead || /vidmoly/i.test(info.name || '')) continue;
      found.push({ raw, name: info.name, uqload: /uqload/i.test(info.name || '') });
    }
    const best = found.filter((f) => f.uqload);
    const out = [];
    for (const f of best.length ? best : found.slice(0, 2)) {
      const url = await resolveRawLink(f.raw);
      if (url) out.push({ name: f.name, url });
    }
    return out;
  }

  // Premiers épisodes de la saison suivante, lus dans sa page
  async function nextSeasonSources(count) {
    const next = window.ctSaisonSuivante;
    if (!next?.url) return null;
    const html = await (await fetch(next.url, { credentials: 'same-origin' })).text();
    const token = html.match(/epsJeton\s*=\s*["']([^"']+)/)?.[1];
    const meta = JSON.parse(html.match(/epsMeta\s*=\s*(\{.*?\});/)?.[1] || '{}');
    const lists = [...html.matchAll(/var eps\d+\s*=\s*(\[[^\]]*\])/g)].map((m) => {
      try { return JSON.parse(m[1].replace(/,\s*\]$/, ']')); } catch { return []; }
    });
    const sources = {};
    for (let i = 0; i < count; i++) {
      const raw = lists.map((l) => l[i]).find((r) => typeof r === 'string' && /uqload/i.test(meta[r.slice(5)]?.[0] || r));
      if (!raw) continue;
      const url = raw.startsWith('lien:')
        ? (await (await fetch(`/api/lien.php?j=${encodeURIComponent(token || '')}&l=${encodeURIComponent(raw.slice(5))}`, { credentials: 'same-origin' })).json())?.u
        : raw;
      if (url) sources[i] = [{ name: 'Uqload', url }];
    }
    return { pathname: new URL(next.url, location.href).pathname, sources };
  }

  function buildSnapshot() {
    const { epSelect, playerSelect } = getSelects();
    if (!epSelect || !epSelect.options || epSelect.options.length === 0) {
      return { ready: false };
    }
    const epIdx = Math.max(0, epSelect.selectedIndex);
    const totalEpisodes = epSelect.options.length;
    const epLabel = epSelect.options[epIdx]?.text || `Episode ${epIdx + 1}`;
    const nextEpLabel = epIdx + 1 < totalEpisodes ? epSelect.options[epIdx + 1]?.text || null : null;

    const playerIdx = playerSelect ? Math.max(0, playerSelect.selectedIndex) : 0;
    const rawLink = getRawLink(playerIdx, epIdx);
    const hostInfo = getHostInfoForLink(rawLink);
    const titleEl = document.getElementById('titreOeuvre');

    const nextSeason = window.ctSaisonSuivante
      ? { nom: window.ctSaisonSuivante.nom || '', url: window.ctSaisonSuivante.url || '' }
      : null;

    const iframe = document.getElementById('playerDF');

    return {
      ready: true,
      pathname: location.pathname,
      title: titleEl ? titleEl.textContent.trim() : '',
      episodeIndex: epIdx,
      totalEpisodes,
      episodeLabel: epLabel,
      nextEpisodeLabel: nextEpLabel,
      hasNextEpisode: epIdx + 1 < totalEpisodes,
      playerIndex: playerIdx,
      playerName: hostInfo.name || null,
      playerHost: hostInfo.host || null,
      playerDead: hostInfo.dead,
      iframeSrc: iframe ? iframe.getAttribute('src') || '' : '',
      nextSeason
    };
  }

  function syncUiAfterSwap(epIdx, playerIdx) {
    const { epSelect, playerSelect } = getSelects();
    if (!epSelect || epIdx < 0 || epIdx >= epSelect.options.length) return false;

    epSelect.selectedIndex = epIdx;
    if (playerSelect && playerIdx >= 0 && playerIdx < playerSelect.options.length) {
      playerSelect.selectedIndex = playerIdx;
    }

    const epName = epSelect.options[epIdx].text;
    const path = location.pathname;
    try {
      localStorage.setItem('savedEpName' + path, JSON.stringify(epName));
      localStorage.setItem('savedEpNb' + path, String(epIdx));
    } catch {
      // ignore storage quota errors
    }

    const savedId = document.getElementById('savedEpisodeId');
    if (savedId) savedId.textContent = epName;

    try {
      if (typeof window.addHistorique === 'function') window.addHistorique();
    } catch {
      // ignore
    }
    try {
      if (typeof window.updateNavBoundaries === 'function') window.updateNavBoundaries();
    } catch {
      // ignore
    }
    return true;
  }

  function applyPreferredPlayer(preferredHostName) {
    const { epSelect, playerSelect } = getSelects();
    if (!epSelect || !playerSelect || !preferredHostName) return false;
    const epIdx = Math.max(0, epSelect.selectedIndex);
    const currIdx = Math.max(0, playerSelect.selectedIndex);
    const bestIdx = pickBestPlayerForEpisode(epIdx, preferredHostName, currIdx);
    if (bestIdx !== currIdx) {
      playerSelect.selectedIndex = bestIdx;
      if (typeof window.selectLecteur === 'function') {
        window.selectLecteur();
      }
      return true;
    }
    return false;
  }

  function reply(reqId, payload) {
    window.postMessage({ channel: CHANNEL, dir: 'from-main', reqId, payload }, '*');
  }

  function emit(event, payload) {
    window.postMessage({ channel: CHANNEL, dir: 'event', event, payload }, '*');
  }

  window.addEventListener('message', async (ev) => {
    if (ev.source !== window || !ev.data || ev.data.channel !== CHANNEL || ev.data.dir !== 'to-main') {
      return;
    }
    const { reqId, action, payload } = ev.data;

    try {
      switch (action) {
        case 'WAIT_PAGE_READY': {
          // Wait for Anime-Sama's async account/history restore (window.asHisto.pret)
          // so we read the REAL restored episode (e.g. Episode 9) instead of transient Episode 1!
          if (window.asHisto && window.asHisto.pret) {
            await Promise.race([
              Promise.resolve(window.asHisto.pret).catch(() => {}),
              new Promise((r) => setTimeout(r, 2500))
            ]);
            // Give setCorrectEpisode() a micro-tick after asHisto.pret resolves to update #selectEpisodes
            await new Promise((r) => setTimeout(r, 80));
          }
          reply(reqId, buildSnapshot());
          break;
        }
        case 'GET_SNAPSHOT': {
          reply(reqId, buildSnapshot());
          break;
        }
        case 'RESOLVE_EPISODE': {
          const epIdx = payload?.episodeIndex;
          const prefHost = payload?.preferredHostName || null;
          const fallbackIdx = payload?.fallbackPlayerIndex ?? 0;
          const playerIdx = pickBestPlayerForEpisode(epIdx, prefHost, fallbackIdx);
          const raw = getRawLink(playerIdx, epIdx);
          const info = getHostInfoForLink(raw);
          const url = await resolveRawLink(raw);
          const { epSelect } = getSelects();
          const epLabel = epSelect?.options?.[epIdx]?.text || `Episode ${epIdx + 1}`;
          reply(reqId, {
            ok: Boolean(url),
            url,
            episodeIndex: epIdx,
            episodeLabel: epLabel,
            playerIndex: playerIdx,
            playerName: info.name,
            playerHost: info.host
          });
          break;
        }
        case 'LIGHT_SOURCES': {
          const sources = {};
          for (const i of payload?.indexes || []) sources[i] = await lightSources(i);
          reply(reqId, { ok: true, sources });
          break;
        }
        case 'NEXT_SEASON_SOURCES': {
          reply(reqId, { ok: true, season: await nextSeasonSources(payload?.count || 2) });
          break;
        }
        case 'SYNC_UI_AFTER_SWAP': {
          const ok = syncUiAfterSwap(payload?.episodeIndex, payload?.playerIndex);
          reply(reqId, { ok, snapshot: buildSnapshot() });
          break;
        }
        case 'ADVANCE_NORMAL': {
          const { epSelect, playerSelect } = getSelects();
          if (!epSelect) {
            reply(reqId, { ok: false });
            break;
          }
          const nextIdx = epSelect.selectedIndex + 1;
          if (nextIdx < epSelect.options.length) {
            const prefHost = payload?.preferredHostName || null;
            if (playerSelect && prefHost) {
              const bestIdx = pickBestPlayerForEpisode(nextIdx, prefHost, playerSelect.selectedIndex);
              playerSelect.selectedIndex = bestIdx;
            }
            epSelect.selectedIndex = nextIdx;
            if (typeof window.selectEpisode === 'function') {
              window.selectEpisode();
            } else if (typeof window.nextEp === 'function') {
              window.nextEp();
            }
            reply(reqId, { ok: true, mode: 'episode', snapshot: buildSnapshot() });
          } else {
            reply(reqId, { ok: false, reason: 'end_of_season' });
          }
          break;
        }
        case 'APPLY_PREFERRED_PLAYER': {
          const changed = applyPreferredPlayer(payload?.preferredHostName);
          reply(reqId, { ok: true, changed, snapshot: buildSnapshot() });
          break;
        }
        default:
          reply(reqId, { ok: false, error: 'unknown_action' });
      }
    } catch (err) {
      reply(reqId, { ok: false, error: String(err?.message || err) });
    }
  });

  // Hook updateNavBoundaries & select changes to emit episode/player changes instantly
  function hookPageEvents() {
    const { epSelect, playerSelect } = getSelects();
    if (epSelect) {
      epSelect.addEventListener('change', () => {
        setTimeout(() => emit('STATE_CHANGED', buildSnapshot()), 50);
      });
    }
    if (playerSelect) {
      playerSelect.addEventListener('change', () => {
        setTimeout(() => emit('PLAYER_CHANGED', buildSnapshot()), 50);
      });
    }
    if (typeof window.updateNavBoundaries === 'function' && !window.updateNavBoundaries.__asWrapped) {
      const orig = window.updateNavBoundaries;
      const wrapped = function (...args) {
        const r = orig.apply(this, args);
        emit('STATE_CHANGED', buildSnapshot());
        return r;
      };
      wrapped.__asWrapped = true;
      window.updateNavBoundaries = wrapped;
    }
    if (typeof window.placerLecteur === 'function' && !window.placerLecteur.__asWrapped) {
      const orig = window.placerLecteur;
      const wrapped = function (...args) {
        const r = orig.apply(this, args);
        emit('STATE_CHANGED', buildSnapshot());
        return r;
      };
      wrapped.__asWrapped = true;
      window.placerLecteur = wrapped;
    }
    if (typeof window.updateUIAfterLoad === 'function' && !window.updateUIAfterLoad.__asWrapped) {
      const orig = window.updateUIAfterLoad;
      const wrapped = function (...args) {
        const r = orig.apply(this, args);
        emit('STATE_CHANGED', buildSnapshot());
        return r;
      };
      wrapped.__asWrapped = true;
      window.updateUIAfterLoad = wrapped;
    }
  }

  hookPageEvents();
  setTimeout(hookPageEvents, 600);
})();
