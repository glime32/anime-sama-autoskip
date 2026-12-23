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

  // avoid : les lecteurs qui viennent de lâcher sur cet épisode ; -1 s'il n'en reste aucun autre
  function pickBestPlayerForEpisode(epIdx, preferredHostName, fallbackPlayerIdx, avoid = []) {
    const { playerSelect } = getSelects();
    if (!playerSelect) return 0;
    const count = playerSelect.options.length;

    // 1. Try matching preferred player host name (e.g. "Vidmoly", "Uqload")
    if (preferredHostName) {
      const target = preferredHostName.toLowerCase();
      for (let k = 0; k < count; k++) {
        const raw = getRawLink(k, epIdx);
        if (!raw || avoid.includes(k)) continue;
        const info = getHostInfoForLink(raw);
        if (!info.dead && info.name && info.name.toLowerCase() === target) {
          return k;
        }
      }
    }

    // 2. Try fallback player index if working
    if (fallbackPlayerIdx >= 0 && fallbackPlayerIdx < count && !avoid.includes(fallbackPlayerIdx)) {
      const raw = getRawLink(fallbackPlayerIdx, epIdx);
      const info = getHostInfoForLink(raw);
      if (raw && !info.dead) return fallbackPlayerIdx;
    }

    // 3. First working player
    for (let k = 0; k < count; k++) {
      const raw = getRawLink(k, epIdx);
      const info = getHostInfoForLink(raw);
      if (raw && !info.dead && !avoid.includes(k)) return k;
    }

    return avoid.length ? -1 : Math.max(0, fallbackPlayerIdx);
  }

  // token : celui d'une autre page que celle-ci
  function resolveRawLink(rawUrl, token = null) {
    return new Promise((resolve) => {
      if (!rawUrl || typeof rawUrl !== 'string') {
        resolve(null);
        return;
      }
      if (!rawUrl.startsWith('lien:')) {
        resolve(rawUrl.replace(/vidmoly\.(to|net)/g, 'vidmoly.biz'));
        return;
      }
      if (token === null && typeof window.resoudreLien === 'function') {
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
      const jeton = token ?? (window.epsJeton || '');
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

  // La saison suivante, lue dans sa page (gardée : son jeton vaut 24 h)
  const seasons = new Map();
  async function readNextSeason() {
    const next = window.ctSaisonSuivante;
    if (!next?.url) return null;
    if (seasons.has(next.url)) return seasons.get(next.url);
    const html = await (await fetch(next.url, { credentials: 'same-origin' })).text();
    const json = (pattern, fallback) => {
      try { return JSON.parse(html.match(pattern)[1]); } catch { return fallback; }
    };
    const lists = [...html.matchAll(/var eps\d+\s*=\s*(\[[^\]]*\])/g)].map((m) => {
      try { return JSON.parse(m[1].replace(/,\s*\]$/, ']')); } catch { return []; }
    });
    const pathname = new URL(next.url, location.href).pathname;
    const total = Math.max(0, ...lists.map((l) => l.length));
    // Films et épisodes aux noms spéciaux (« 12.5 », « OAV ») : seule la vraie page sait les ranger
    const calls = html.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '').match(/\b(?:creerListe|newSPF?|finirListe)\s*\([^)]*\)/g) || [];
    const season = {
      pathname, name: next.nom || '', lists, total, meta: json(/epsMeta\s*=\s*(\{.*?\});/, {}),
      token: html.match(/epsJeton\s*=\s*["']([^"']+)/)?.[1] || '', next: json(/ctSaisonSuivante\s*=\s*(\{.*?\});/, null),
      plain: total > 0 && !/\/films?\d*\//i.test(pathname) && calls.every((c) => /^finirListe\s*\(\s*1\s*\)$/.test(c))
    };
    seasons.set(next.url, season);
    return season;
  }

  // Un épisode de cette saison-là, chez son lecteur préféré s'il y est
  async function resolveInSeason(season, epIdx, preferredHostName, avoid = []) {
    window.epsMeta = Object.assign(window.epsMeta || {}, season.meta);
    const able = season.lists.map((l, k) => ({ k, raw: l[epIdx], ...getHostInfoForLink(l[epIdx]) })).filter((x) => x.raw && !x.dead && !avoid.includes(x.k));
    const pick = able.find((x) => x.name?.toLowerCase() === preferredHostName?.toLowerCase()) || able[0];
    const url = pick && (await resolveRawLink(pick.raw, season.token));
    return url ? { url, playerIndex: pick.k, playerName: pick.name, playerHost: pick.host } : null;
  }

  async function nextSeasonSources(count) {
    const season = await readNextSeason();
    if (!season) return null;
    const sources = {};
    for (let i = 0; i < Math.min(count, season.total); i++) {
      const light = await resolveInSeason(season, i, 'Uqload');
      if (/uqload/i.test(light?.playerName || '')) sources[i] = [{ name: light.playerName, url: light.url }];
    }
    return { pathname: season.pathname, sources };
  }

  // La page devient celle de la saison suivante, sans se recharger : la vidéo en cours et le plein écran restent.
  // Le site redessine lui-même sa grille, ses lecteurs et ses liens à partir de ces listes ; seules ses fonctions qui ont
  // retenu l'ancienne adresse sont remplacées.
  function becomeSeason(season, epIdx, playerIdx) {
    const { epSelect, playerSelect } = getSelects();
    const old = document.getElementById('avOeuvre');
    const wasNamed = old?.textContent || '';
    season.lists.forEach((l, k) => { window[`eps${k + 1}`] = l; });
    for (let k = season.lists.length + 1; window[`eps${k}`]; k++) window[`eps${k}`] = undefined;
    window.epsJeton = season.token;
    window.ctSaisonSuivante = season.next;

    history.replaceState(null, '', season.pathname);
    if (old) old.textContent = season.name;
    if (wasNamed) document.title = document.title.replace(wasNamed, season.name);
    const menu = document.querySelector('.ct-select-saison select');
    if (menu) menu.value = season.pathname;
    const link = document.getElementById('ctSaisonSuivante');
    if (link) link.hidden = true;

    const option = (text) => Object.assign(document.createElement('option'), { text });
    epSelect.replaceChildren(...Array.from({ length: season.total }, (_, i) => option(`Episode ${i + 1}`)));
    playerSelect.replaceChildren(...season.lists.map((_, k) => option(`Lecteur ${k + 1}`)));

    const go = (i) => {
      if (i < 0 || i >= epSelect.options.length) return;
      epSelect.selectedIndex = i;
      window.refreshVariables();
    };
    const boundaries = window.updateNavBoundaries;
    Object.assign(window, {
      addHistorique: () => remember(season),
      updateUIAfterLoad: () => {},
      setCorrectEpisode: async () => {},
      nextEp: () => go(epSelect.selectedIndex + 1),
      lastEp: () => go(epSelect.options.length - 1),
      refreshVariables() {
        remember(season);
        window.setPlayerSrc(window[`eps${playerSelect.selectedIndex + 1}`]?.[epSelect.selectedIndex]);
        window.updateNavBoundaries();
      },
      updateNavBoundaries(...args) {
        boundaries.apply(this, args);
        const last = epSelect.selectedIndex >= epSelect.options.length - 1;
        document.querySelectorAll('#nextEpisode, #lastEpisode').forEach((b) => window.setBtnDisabled(b, last));
      }
    });
    window.updateNavBoundaries.__asWrapped = true;
    return syncUiAfterSwap(epIdx, playerIdx);
  }

  // Son historique sur le site : la même ligne que si la page de la saison était ouverte
  function remember({ pathname, name }) {
    const { epSelect } = getSelects();
    const ep = epSelect.options[epSelect.selectedIndex]?.text;
    if (!ep) return;
    const [, , slug, , lang = 'vostfr'] = pathname.split('/');
    const image = document.getElementById('imgOeuvre')?.src || '';
    localStorage.setItem(`savedEpName${pathname}`, JSON.stringify(ep));
    localStorage.setItem(`savedEpNb${pathname}`, String(epSelect.selectedIndex));
    window.asHisto?.enregistrer?.({
      nom: document.getElementById('titreOeuvre')?.innerHTML || '', url: pathname, type: name, ep, num: epSelect.selectedIndex,
      img: /^https?:\/\//.test(image) && image.length <= 500 ? image : `https://raw.githubusercontent.com/Anime-Sama/IMG/img/contenu/${slug}.jpg`,
      lang: lang.toUpperCase().replace(/^VF\d$/, 'VF')
    });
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
          const avoid = payload?.avoid || [];
          if (payload?.nextSeason) {
            const season = await readNextSeason();
            const found = season && (await resolveInSeason(season, epIdx, prefHost, avoid));
            reply(reqId, {
              ok: Boolean(found), ...found, episodeIndex: epIdx, episodeLabel: `Episode ${epIdx + 1}`,
              season: season && { pathname: season.pathname, total: season.total, plain: season.plain }
            });
            break;
          }
          const playerIdx = pickBestPlayerForEpisode(epIdx, prefHost, fallbackIdx, avoid);
          const raw = playerIdx < 0 ? null : getRawLink(playerIdx, epIdx);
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
          const ok = payload?.nextSeason
            ? becomeSeason(await readNextSeason(), payload.episodeIndex, payload.playerIndex)
            : syncUiAfterSwap(payload?.episodeIndex, payload?.playerIndex);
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
        case 'GO_TO': {
          const { epSelect } = getSelects();
          const ok = Boolean(epSelect?.options[payload?.episodeIndex]) && typeof window.selectEpisode === 'function';
          if (ok) {
            epSelect.selectedIndex = payload.episodeIndex;
            window.selectEpisode();
          }
          reply(reqId, { ok });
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
