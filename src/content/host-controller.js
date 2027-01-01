/**
 * ISOLATED-world orchestrator on anime-sama.* episode pages.
 *
 * Coordinates:
 * - Episode & season detection + timestamp fetching via Service Worker
 * - Persistent Fullscreen Container (.ct-lecteur) surviving episode swaps
 * - Warm Preloader Iframe (#asPreloadFrame) & atomic instant episode swap
 * - Minimalist dark HUD (undo toast, optional manual skip pill, discreet toolbar chip)
 * - Player host, language, volume, and quality persistence
 */
(() => {
  'use strict';

  // Après une mise à jour, l'extension remet ses scripts dans la page ouverte : l'ancien
  // s'efface dès que le nouveau s'annonce.
  const life = new AbortController();
  const listen = (target, type, fn, opts = {}) => target.addEventListener(type, fn, { ...opts, signal: life.signal });
  // Tout était caché : la 2.7.10 l'oublie en s'effaçant
  let bare = Boolean(document.querySelector('.ct-lecteur.as-nu'));
  document.dispatchEvent(new Event('as-autoskip-releve'));
  listen(document, 'as-autoskip-releve', () => {
    life.abort();
    contextInvalidated = true;
    destroyPreloader();
    dropRescue();
    for (const el of [hudRoot, nextBannerEl, cornerFsBtn, missBtn, bareBtn, statusChipEl, kindEl]) el?.remove();
  });

  const HOST_BRIDGE = 'AS_HOST_BRIDGE_2';
  const IFRAME_CH = 'AS_IFRAME_HOST';

  const MSG = {
    GET_SETTINGS: 'AS_GET_SETTINGS',
    SAVE_SETTINGS: 'AS_SAVE_SETTINGS',
    GET_PLAYER_PREFS: 'AS_GET_PLAYER_PREFS',
    SAVE_PLAYER_PREFS: 'AS_SAVE_PLAYER_PREFS',
    FETCH_TIMESTAMPS: 'AS_FETCH_TIMESTAMPS',
    EPISODE_KIND: 'AS_EPISODE_KIND',
    PREFETCH_SEASON: 'AS_PREFETCH_SEASON',
    NOTE_AUDIO: 'AS_NOTE_AUDIO',
    PREPARE: 'AS_PREPARE',
    HOLD: 'AS_HOLD',
    PROBE: 'AS_PROBE',
    WATCHED: 'AS_WATCHED',
    WRONG: 'AS_WRONG',
    DECIDED: 'AS_DECIDED',
    SAVE_SEASON_OFFSET: 'AS_SAVE_SEASON_OFFSET',
    UPDATE_TAB_STATUS: 'AS_UPDATE_TAB_STATUS',
    PING_TAB_STATUS: 'AS_PING_TAB_STATUS',
    TRIGGER_ACTION: 'AS_TRIGGER_ACTION'
  };

  // Only run on episode pages that contain a video player frame
  if (!document.getElementById('selectEpisodes') && !document.getElementById('playerDF')) {
    return;
  }

  let settings = null;
  let playerPrefs = null;
  let snapshot = null;
  let currentDescriptor = null;
  let currentTimestamps = null;
  let currentAudioKinds = [];
  let currentSeasonCachedCount = 0;
  let currentSeasonOffset = 0;
  const seasonPrefetchTriggered = new Set();
  let lastKnownDuration = null;
  let activeFrameId = null;
  let outgoingIframeEl = null;
  let episodeLoadSeq = 0;
  let advanceInProgress = false;
  let suppressStateChangeUntil = 0;
  let pendingAutoTransition = false;
  let contextInvalidated = false;

  // Next-episode warm preloader state
  let preloadState = null;
  // { episodeIndex, playerIndex, episodeLabel, url, iframe, frameId, ready, timestamps, descriptor }

  // Undo & overlay HUD state
  let lastUndo = null;
  let undoTimer = null;
  let hudRoot = null;
  let toastEl = null;
  let promptEl = null;
  let sdEl = null;
  let nextBannerEl = null;
  let nextBannerTimer = null;
  let cornerFsBtn = null;
  let missBtn = null;
  let missTimer = null;
  let bareBtn = null;
  let statusChipEl = null;
  let mouseIdleTimer = null;

  function markMouseActive() {
    const container = getPlayerContainer();
    if (!container) return;
    container.classList.add('as-user-active');
    if (mouseIdleTimer) clearTimeout(mouseIdleTimer);
    mouseIdleTimer = setTimeout(() => {
      container.classList.remove('as-user-active');
    }, 2000);
  }

  // Pending host-main bridge RPCs
  let reqSeq = 1;
  const pendingMainReqs = new Map();

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '--:--';
    const s = Math.round(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? '0' : ''}${r}`;
  }

  function callMain(action, payload = {}, patience = 4000) {
    return new Promise((resolve) => {
      const reqId = reqSeq++;
      const timer = setTimeout(() => {
        pendingMainReqs.delete(reqId);
        resolve(null);
      }, patience);
      pendingMainReqs.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      window.postMessage({ channel: HOST_BRIDGE, dir: 'to-main', reqId, action, payload }, '*');
    });
  }

  // Coupé de l'extension par une mise à jour. Le script de fond remet le neuf dans la page (renew.js) ; d'ici là, l'épisode
  // en cours garde ses passages, et rien ne lui est demandé.
  const orphan = () => contextInvalidated || !chrome.runtime?.id;
  function markContextInvalidated() {
    contextInvalidated = true;
  }

  function sendRuntime(msg) {
    return new Promise((resolve) => {
      if (contextInvalidated || !chrome.runtime?.id) {
        markContextInvalidated();
        resolve(null);
        return;
      }
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          const errMsg = chrome.runtime.lastError?.message || '';
          if (errMsg) {
            if (/context invalidated/i.test(errMsg)) markContextInvalidated();
            resolve(null);
          } else {
            resolve(resp || null);
          }
        });
      } catch (err) {
        if (/context invalidated/i.test(String(err?.message || err))) {
          markContextInvalidated();
        }
        resolve(null);
      }
    });
  }

  function getPlayerContainer() {
    return document.querySelector('.ct-lecteur') || document.getElementById('playerDF')?.parentElement || null;
  }

  function getActiveIframe() {
    return document.getElementById('playerDF');
  }

  function isHostFullscreen() {
    const c = getPlayerContainer();
    return Boolean(c && document.fullscreenElement === c);
  }

  function sendToIframe(iframe, command, payload = {}) {
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage({ channel: IFRAME_CH, command, payload, bare: isBare() }, '*');
    } catch {
      // ignore cross-origin transient state
    }
  }

  // --- Minimalist Dark HUD Overlay inside .ct-lecteur (visible in fullscreen too!) ---
  function ensureHud() {
    const container = getPlayerContainer();
    if (!container) return;
    container.classList.add('as-fs-container');

    if (!hudRoot || !hudRoot.isConnected) {
      hudRoot = document.createElement('div');
      hudRoot.id = 'asHudRoot';
      hudRoot.className = 'as-hud-root';

      toastEl = document.createElement('div');
      toastEl.className = 'as-pill as-toast';
      toastEl.hidden = true;

      promptEl = document.createElement('div');
      promptEl.className = 'as-pill as-prompt';
      promptEl.hidden = true;

      sdEl = document.createElement('div');
      sdEl.className = 'as-pill as-sd';
      sdEl.hidden = true;

      hudRoot.appendChild(sdEl);
      hudRoot.appendChild(promptEl);
      hudRoot.appendChild(toastEl);
      container.appendChild(hudRoot);
    }

    if (!nextBannerEl || !nextBannerEl.isConnected) {
      nextBannerEl = document.createElement('div');
      nextBannerEl.id = 'asNextBanner';
      nextBannerEl.className = 'as-next-banner';
      nextBannerEl.hidden = true;
      container.appendChild(nextBannerEl);
    }

    if (!cornerFsBtn || !cornerFsBtn.isConnected) {
      cornerFsBtn = document.createElement('button');
      cornerFsBtn.type = 'button';
      cornerFsBtn.id = 'asCornerFsBtn';
      cornerFsBtn.className = 'as-corner-fs';
      cornerFsBtn.title = 'Plein écran persistant (F)';
      cornerFsBtn.setAttribute('aria-label', 'Plein écran persistant');
      cornerFsBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>' +
        '</svg>';
      cornerFsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleHostFullscreen(true);
      });
      listen(container, 'mousemove', markMouseActive, { passive: true });
      listen(container, 'mouseleave', () => {
        if (mouseIdleTimer) clearTimeout(mouseIdleTimer);
        container.classList.remove('as-user-active');
      });
      container.appendChild(cornerFsBtn);
      missBtn?.remove();
      missBtn = document.createElement('button');
      missBtn.type = 'button';
      missBtn.id = 'asMissBtn';
      missBtn.className = 'as-corner-fs as-corner-miss';
      missBtn.title = 'Un saut raté ou manquant : noter cet instant';
      missBtn.textContent = 'Raté';
      missBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        reportMiss();
      });
      container.appendChild(missBtn);
      bareBtn?.remove();
      bareBtn = document.createElement('button');
      bareBtn.type = 'button';
      bareBtn.id = 'asBareBtn';
      bareBtn.className = 'as-corner-fs as-corner-bare';
      bareBtn.title = 'Ne garder que l’image (H pour tout remontrer)';
      bareBtn.setAttribute('aria-label', 'Ne garder que l’image');
      bareBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/>' +
        '</svg>';
      bareBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleBare();
      });
      container.appendChild(bareBtn);
    }

    // Discreet status chip next to player controls (outside video surface)
    if (!statusChipEl || !statusChipEl.isConnected) {
      const anchor = document.getElementById('ctLecteurInfos') || document.querySelector('.ct-barre-lecteur') || container.parentElement;
      if (anchor) {
        statusChipEl = document.createElement('div');
        statusChipEl.id = 'asStatusChip';
        statusChipEl.className = 'as-status-chip';
        statusChipEl.innerHTML =
          '<span class="as-dot"></span>' +
          '<span class="as-chip-text">AutoSkip</span>' +
          '<button type="button" class="as-chip-fs" title="Plein écran persistant (F)">Plein écran</button>';
        statusChipEl.querySelector('.as-chip-fs').addEventListener('click', () => {
          toggleHostFullscreen(true);
        });
        anchor.appendChild(statusChipEl);
      }
    }
  }

  function updateStatusChip() {
    ensureHud();
    if (!statusChipEl) return;
    const dot = statusChipEl.querySelector('.as-dot');
    const txt = statusChipEl.querySelector('.as-chip-text');
    if (settings && settings.enabled === false) {
      dot.dataset.state = 'off';
      txt.textContent = 'AutoSkip en pause';
      return;
    }

    // Les mêmes couleurs que sur la barre du lecteur : la pastille lui sert de légende
    const parts = [];
    const add = (text, kind) => {
      const part = document.createElement('span');
      part.textContent = text;
      if (kind && settings?.showBands !== false) part.style.color = globalThis.asPassages.TINTS[kind];
      parts.push(' · ', part);
    };
    if (currentTimestamps?.recap) add(`Rés ${formatTime(currentTimestamps.recap.end)}`, 'recap');
    if (currentTimestamps?.opening) add(`OP ${formatTime(currentTimestamps.opening.start)}`, 'opening');
    if (currentTimestamps?.intermissions?.length) add(`Mid ${formatTime(currentTimestamps.intermissions[0].start)}`, 'eyecatch');
    if (currentTimestamps?.ending) add(`ED ${formatTime(currentTimestamps.ending.start)}`, 'ending');
    if (currentTimestamps?.postCredits) add('Post-générique');
    if (preloadState?.ready) add('Suivant prêt');

    dot.dataset.state = parts.length > 0 ? 'active' : 'idle';
    txt.replaceChildren('AutoSkip', ...(parts.length ? parts : [' · Analyse…']));
  }

  function reportMiss() {
    clearTimeout(missTimer);
    giveKeyboard();
    sendToActiveIframe('REPORT');
    // Pas de réponse : le lecteur lui-même est peut-être ce qui rate
    missTimer = setTimeout(() => {
      say('rate', { lecteur_sans_reponse: true, plein_ecran: isHostFullscreen() }, 'alerte');
      showNextEpisodeBanner('Noté', 'Dis juste « raté » à Claude', 'RATÉ');
    }, 1000);
  }

  function buildTabStatusPayload() {
    return {
      active: true,
      url: location.href,
      descriptor: currentDescriptor,
      timestamps: currentTimestamps,
      seasonOffsetSec: currentSeasonOffset,
      seasonCachedCount: currentSeasonCachedCount,
      totalEpisodes: snapshot?.totalEpisodes || null,
      audioKinds: currentAudioKinds,
      playerName: snapshot?.playerName || null,
      preloadReady: Boolean(preloadState?.ready),
      preloadEpisode: preloadState?.episodeLabel || null,
      hostFullscreen: isHostFullscreen()
    };
  }

  // Canon, filler… à côté de « VF ». Aucune source n'en parle : un petit « pas d'info ». Un site ne répond pas : rien.
  const KINDS = {
    canon: ['Canon', 'à voir', 'Vient du manga.'],
    anime: ['Anime canon', 'à voir', 'Inventé pour l’anime, mais fait partie de l’histoire.'],
    mixte: ['Mixte', 'à voir', 'Une partie vient du manga, le reste est ajouté.'],
    filler: ['Filler', 'tu peux le sauter', 'N’est pas dans le manga : rien à rattraper si tu le passes.'],
    resume: ['Épisode résumé', 'tu peux le sauter', 'Rejoue des scènes des épisodes d’avant.'],
    inconnu: ['pas d’info', '', '']
  };
  let kindEl = null;
  let kindOf = null;
  async function showKind() {
    if (!snapshot?.ready || settings?.showEpisodeKind === false) return kindEl?.remove();
    const key = `${snapshot.pathname}:${snapshot.episodeIndex}`;
    if (kindOf === key) return undefined;
    kindOf = key;
    kindEl?.remove();
    const { pathname, title, episodeIndex, episodeLabel, totalEpisodes } = snapshot;
    const { found } = (await sendRuntime({ type: MSG.EPISODE_KIND, payload: { pathname, title, episodeIndex, episodeLabel, totalEpisodes } })) || {};
    const row = document.querySelector('.ct-langues');
    if (kindOf !== key || !found || !row) return undefined;
    const [name, advice, why] = KINDS[found.kind];
    kindEl = document.createElement('span');
    kindEl.className = 'as-kind';
    kindEl.dataset.kind = found.kind;
    kindEl.title = found.kind !== 'inconnu' ? `${why} Épisode ${found.number} de la série, d’après ${found.from}.`
      : found.listed ? 'MyAnimeList ne le signale pas comme filler, mais aucun site n’écrit s’il suit le manga.'
        : 'Ni animefillerlist.com ni MyAnimeList ne parlent de cet épisode.';
    kindEl.append(advice, Object.assign(document.createElement('small'), { textContent: name }));
    row.append(kindEl);
    return undefined;
  }

  function publishTabStatus() {
    updateStatusChip();
    showKind();
    sendRuntime({
      type: MSG.UPDATE_TAB_STATUS,
      status: buildTabStatusPayload()
    });
  }

  function showNextEpisodeBanner(titleText, subText = '', kickerText = 'ÉPISODE SUIVANT', ms = 3200) {
    ensureHud();
    if (!nextBannerEl) return;
    nextBannerEl.innerHTML = '';
    const kicker = document.createElement('div');
    kicker.className = 'as-next-kicker';
    kicker.textContent = kickerText;

    const title = document.createElement('div');
    title.className = 'as-next-title';
    title.textContent = titleText;

    nextBannerEl.appendChild(kicker);
    nextBannerEl.appendChild(title);

    if (subText) {
      const sub = document.createElement('div');
      sub.className = 'as-next-sub';
      sub.textContent = subText;
      nextBannerEl.appendChild(sub);
    }

    nextBannerEl.hidden = false;
    nextBannerEl.classList.remove('is-hiding');
    if (nextBannerTimer) clearTimeout(nextBannerTimer);
    nextBannerTimer = setTimeout(() => {
      nextBannerEl.classList.add('is-hiding');
      setTimeout(() => {
        if (nextBannerEl) nextBannerEl.hidden = true;
      }, 260);
    }, ms);
  }

  function showUndoToast(label, undoInfo) {
    ensureHud();
    if (!toastEl || !settings?.showUndoToast) return;
    lastUndo = undoInfo;

    toastEl.innerHTML = '';
    const span = document.createElement('span');
    span.className = 'as-pill-label';
    span.textContent = label;
    toastEl.appendChild(span);

    if (undoInfo && Number.isFinite(undoInfo.from)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'as-pill-btn';
      btn.textContent = 'Revenir (U)';
      btn.addEventListener('click', () => performUndo());
      toastEl.appendChild(btn);
    }

    toastEl.hidden = false;
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      toastEl.hidden = true;
      lastUndo = null;
    }, Math.max(2, Number(settings.undoDurationSeconds) || 5) * 1000);
  }

  function performUndo() {
    if (!lastUndo) return;
    const undo = lastUndo;
    lastUndo = null;
    if (toastEl) toastEl.hidden = true;
    if (undoTimer) clearTimeout(undoTimer);
    sendToIframe(getActiveIframe(), 'UNDO_SKIP', undo);
  }

  function showSkipPrompt(data) {
    ensureHud();
    if (!promptEl) return;
    promptEl.innerHTML = '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'as-pill-btn as-pill-primary';
    btn.append(data.label || 'Passer', Object.assign(document.createElement('kbd'), { textContent: 'S' }));
    btn.addEventListener('click', () => {
      promptEl.hidden = true;
      sendToIframe(getActiveIframe(), 'MANUAL_SKIP', data);
      giveKeyboard();
    });
    promptEl.appendChild(btn);
    promptEl.hidden = false;
  }

  function hideSkipPrompt() {
    if (promptEl) promptEl.hidden = true;
  }

  // Il ne reste que du SD : on ne le prend jamais seul. La vidéo reste comme elle est, il choisit.
  function offerSd(sd, text, take) {
    ensureHud();
    if (!sdEl) return;
    if (nextBannerEl) nextBannerEl.hidden = true;
    const btn = Object.assign(document.createElement('button'), { type: 'button', className: 'as-pill-btn', textContent: 'Lire en SD' });
    btn.addEventListener('click', () => {
      hideSd();
      say('sd_accepte', { chez: sd.playerName });
      take(sd.playerIndex);
    });
    sdEl.replaceChildren(Object.assign(document.createElement('span'), { className: 'as-pill-label', textContent: text }), btn);
    sdEl.hidden = false;
    say('sd_propose', { chez: sd.playerName });
  }
  function hideSd() {
    if (sdEl) sdEl.hidden = true;
  }

  // --- Persistent Host-Container Fullscreen ---
  // Une sortie qu'il n'a pas demandée (une pub qui ouvre une page, une boîte du navigateur) : on y retourne, une fois
  const screen = { wanted: false, since: 0, retried: false };
  async function toggleHostFullscreen(forceToggle = false, explicitEnter = null) {
    const container = getPlayerContainer();
    if (!container) return false;
    const currentlyFs = document.fullscreenElement === container;
    const wantEnter = forceToggle ? !currentlyFs : explicitEnter !== null ? explicitEnter : !currentlyFs;

    try {
      if (wantEnter && !currentlyFs) {
        if (document.fullscreenElement) {
          await document.exitFullscreen().catch(() => {});
        }
        Object.assign(screen, { wanted: true, since: Date.now(), retried: false });
        await container.requestFullscreen();
        return true;
      } else if (!wantEnter && currentlyFs) {
        screen.wanted = false;
        await document.exitFullscreen();
        return true;
      }
      return currentlyFs;
    } catch {
      return false;
    }
  }

  // --- plus rien sur l'image, quoi qu'il arrive : épisode suivant, secours, mise à jour et page de la saison suivante
  // compris. H fait tout revenir, et sortir du plein écran plus d'une minute aussi (CAC2). Chaque ordre
  // envoyé à un lecteur lui dit s'il doit se cacher.
  const isBare = () => Boolean(bare && document.fullscreenElement && [getPlayerContainer(), getActiveIframe()].includes(document.fullscreenElement));
  function applyBare() {
    const iframe = getActiveIframe();
    getPlayerContainer()?.classList.toggle('as-nu', isBare());
    if (iframe) iframe.name = isBare() ? 'as-nu' : '';
    for (const frame of [iframe, preloadState?.iframe, rescuePre?.iframe]) sendToIframe(frame, 'BARE');
  }
  function toggleBare() {
    if (!document.fullscreenElement) return;
    bare = !bare;
    applyBare();
    say('tout_cache', { actif: bare });
    giveKeyboard();
  }

  let left = Infinity;
  listen(document, 'fullscreenchange', () => {
    const active = isHostFullscreen();
    if (active) {
      if (Date.now() - left > 60000) bare = false;
      left = Infinity;
    }
    const container = getPlayerContainer();
    if (container) container.classList.toggle('as-is-fullscreen', active);
    applyBare();
    sendToIframe(getActiveIframe(), 'HOST_FULLSCREEN_STATE', { active });
    for (const pre of [preloadState, rescuePre]) if (pre) sendToIframe(pre.iframe, 'HOST_FULLSCREEN_STATE', { active });
    const ms = Date.now() - screen.since;
    if (active) say('plein_ecran', { reprise: screen.retried });
    else {
      // Échap sort sans prévenir la page. Mais on n'appuie pas sur Échap dans les 2,5 s, et Échap ne prend pas le focus.
      const asked = !screen.wanted;
      setTimeout(() => {
        const away = document.hidden || !document.hasFocus();
        const thrown = !asked && (ms < 2500 || away);
        say('plein_ecran_quitte', { apres_ms: ms, demande: asked, focus_perdu: away, chasse: thrown, defile: Math.round(scrollY) }, thrown ? 'alerte' : 'noter');
        if (thrown && !screen.retried && !document.fullscreenElement) {
          screen.retried = true;
          backToFullscreen();
        } else if (!thrown && !document.fullscreenElement) left = Date.now() - 150;
      }, 150);
    }
    publishTabStatus();
  });

  // --- clavier : l'ancien lecteur part avec lui, et flèches et espace n'arrivent plus nulle part. On le donne au nouveau,
  // sauf s'il est en train d'écrire quelque part.
  const writing = () => {
    const a = document.activeElement;
    return Boolean(a && (a.isContentEditable || a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(button|checkbox|radio|submit)$/.test(a.type))));
  };
  function giveKeyboard(iframe = getActiveIframe()) {
    if (!iframe || writing()) return;
    iframe.focus({ preventScroll: true });
    sendToIframe(iframe, 'TAKE_KEYBOARD');
  }
  let playersSeen = 0;
  // Il a cliqué ailleurs dans la page, ou sur « Suivant » : ces touches-là restent pour la vidéo, tant qu'elle est à l'écran
  const VIDEO_KEYS = [' ', 'ArrowLeft', 'ArrowRight'];
  function passKey(e) {
    const a = document.activeElement;
    if (!VIDEO_KEYS.includes(e.key) || !(a === document.body || !a || a.closest('.ct-nav, #ctGrille, .ct-lecteur'))) return false;
    const r = getActiveIframe()?.getBoundingClientRect();
    if (!r || r.bottom < innerHeight * 0.25 || r.top > innerHeight * 0.75) return false;
    e.preventDefault();
    e.stopPropagation();
    sendToActiveIframe('KEY', { key: e.key });
    return true;
  }

  // --- Warm Next-Episode Preloader ---
  function destroyPreloader() {
    if (preloadState?.iframe && preloadState.iframe.isConnected) {
      preloadState.iframe.remove();
    }
    clearTimeout(preloadState?.timer);
    preloadState = null;
    updateStatusChip();
  }

  // Où commencer l'épisode préchargé : après ce qui serait sauté dès les premières secondes.
  // L'arrivée du saut suivant (souvent l'après-opening) est gardée au chaud pour qu'il ne charge rien.
  function landing(ts) {
    // Une base seule ne suffit pas pour commencer plus loin que 0:00 : le lecteur jugera à l'oreille
    const ear = { kinds: currentAudioKinds, until: Infinity, waiting: Boolean(ts?.meta?.partial) };
    const { start, next } = globalThis.asPassages.landing(globalThis.asPassages.buildPassages(ts, settings, ear));
    return { preloadTargetStart: start, preloadPostOpTarget: next };
  }

  function preloadConfig(pre) {
    return {
      episodeIndex: pre.episodeIndex,
      settings,
      timestamps: pre.timestamps,
      descriptor: pre.descriptor,
      playerPrefs,
      audioKinds: currentAudioKinds,
      hasNextEpisode: pre.episodeIndex + 1 < (pre.season?.total ?? (snapshot?.totalEpisodes || 0)),
      hasNextSeason: Boolean(settings?.autoNextSeason && snapshot?.nextSeason?.url),
      preloadTargetStart: pre.preloadTargetStart,
      preloadPostOpTarget: pre.preloadPostOpTarget || 0,
      hostIsFullscreen: isHostFullscreen()
    };
  }

  // Un lecteur qui vient de lâcher est rechargé une fois ; ensuite on passe aux autres, une fois chacun. Jamais de boucle.
  const worn = (tries) => [...new Set(tries)].filter((p) => tries.filter((x) => x === p).length >= (p === tries[0] ? 2 : 1));
  let nextTries = { key: '', list: [] };

  function addHiddenFrame(url, id = 'asPreloadFrame') {
    const iframe = document.createElement('iframe');
    iframe.id = id;
    iframe.name = 'as-preload-frame';
    iframe.className = 'as-preload-frame';
    iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture');
    iframe.setAttribute('allowfullscreen', '');
    iframe.src = url;
    return iframe;
  }
  // La page du lecteur elle-même peut ne pas répondre : personne ne s'annonce
  function watchHello(pre) {
    pre.timer = setTimeout(() => { if (!pre.frameId) preparationFailed(pre, 'page_muette'); }, 10000);
  }
  // Ce que le serveur vidéo répond vraiment : un refus arrive dans la page sans son code. 403 : lien périmé, un neuf
  // suffit. 502 ou silence : il est en panne, un lien neuf n'y ferait rien, on passe à un autre lecteur.
  async function serverSays(url) {
    if (!url) return { http: null, down: false };
    const answer = await Promise.race([sendRuntime({ type: MSG.PROBE, url }), new Promise((r) => setTimeout(r, 1500))]);
    const http = answer?.http ?? 0;
    return { http, down: http === 0 || http >= 500 };
  }
  async function preparationFailed(pre, reason, url) {
    if ((pre.rescue ? rescuePre : preloadState) !== pre) return;
    clearTimeout(pre.timer);
    if (pre.failed) return;
    pre.failed = true;
    const { http, down } = await serverSays(url);
    if ((pre.rescue ? rescuePre : preloadState) !== pre) return;
    const tries = pre.rescue ? rescue.tries : nextTries.list;
    if (down && !tries.length) tries.push(pre.playerIndex);
    tries.push(pre.playerIndex);
    say('lecteur_muet', { http, quoi: pre.rescue ? 'secours' : 'suite', raison: reason, chez: pre.playerName, essai: tries.length }, 'alerte');
    if (pre.rescue) {
      dropRescue();
      tryRescue();
    } else {
      destroyPreloader();
      startPreloadingNextEpisode();
    }
  }

  // --- secours : le lecteur en cours a lâché, ou son serveur commence à refuser. Un autre est préparé caché, à la même
  // seconde. Il prend sa place dès que l'ancien s'arrête : plein écran, son et position restent.
  // quiet : l'ancien joue encore sur sa réserve ; le remplaçant attend, rien ne se voit.
  let rescue = { key: '', tries: [], busy: false, quiet: false, done: 0, at: 0, paused: false };
  let rescuePre = null;
  const episodeKey = () => `${snapshot?.pathname}:${snapshot?.episodeIndex}`;
  function dropRescue() {
    clearTimeout(rescuePre?.timer);
    rescuePre?.iframe.remove();
    rescuePre = null;
    rescue.busy = false;
  }
  async function startRescue({ at = 0, paused = false, reason, url, quiet = false } = {}) {
    if (!settings?.enabled || !snapshot?.ready) return undefined;
    if (rescue.key !== episodeKey() || (rescue.done && Date.now() - rescue.done > 300000)) {
      dropRescue();
      rescue = { key: episodeKey(), tries: [], busy: false, quiet, done: 0 };
    }
    if (quiet && (rescue.busy || rescuePre)) return undefined;
    Object.assign(rescue, { at, paused, quiet });
    say('secours', { raison: reason, a: Math.round(at), discret: quiet, pret: Boolean(rescuePre?.ready), essai: rescue.tries.length + 1, plein_ecran: isHostFullscreen() }, 'alerte');
    if (rescuePre?.ready) return endRescue(rescuePre);
    if (rescue.busy) return rescueBanner();
    rescue.busy = true;
    const mine = rescue;
    if (navigator.onLine) {
      const { http, down } = await serverSays(url);
      if (rescue !== mine || !mine.busy) return undefined;
      say('serveur', { http, en_panne: down });
      if (down && !mine.tries.length) mine.tries.push(snapshot.playerIndex);
      mine.tries.push(snapshot.playerIndex);
      return tryRescue();
    }
    mine.tries.push(snapshot.playerIndex);
    if (!quiet) showNextEpisodeBanner('Plus de connexion', 'Ça repart dès qu’elle revient', 'LECTURE COUPÉE', 8000);
    const { key } = rescue;
    return listen(window, 'online', () => { if (rescue.busy && rescue.key === key && !rescuePre) tryRescue(); }, { once: true });
  }
  function rescueBanner() {
    if (!rescue.quiet) showNextEpisodeBanner(`Reprise à ${formatTime(rescue.at)}`, rescue.tries.length < 2 ? 'Le lecteur est relancé' : 'Un autre lecteur prend la suite', 'LECTEUR EN PANNE', 9000);
  }
  function fresh(url) {
    const u = new URL(url);
    u.searchParams.set('neuf', Date.now().toString(36));
    return u.href;
  }
  async function tryRescue(pick = -1) {
    const { key, at, tries } = rescue;
    rescue.busy = true;
    const from = snapshot;
    rescueBanner();
    const resolved = await callMain('RESOLVE_EPISODE', {
      episodeIndex: from.episodeIndex, preferredHostName: tries.length < 2 ? from.playerName : playerPrefs?.preferredHost,
      fallbackPlayerIndex: from.playerIndex, avoid: worn(tries), keep: from.playerIndex, pick
    }, 15000);
    if (!rescue.busy || rescue.key !== key) return;
    const container = getPlayerContainer();
    if (!resolved?.ok || !resolved.url || !container) {
      rescue.busy = false;
      say('secours_epuise', { essais: tries.length, discret: rescue.quiet }, 'erreur');
      if (!rescue.quiet) noPlayerLeft(resolved?.sd);
      return;
    }
    // Une adresse un peu différente, sinon le navigateur ressort la page gardée, avec son lien mort
    const url = resolved.playerIndex === tries[0] ? fresh(resolved.url) : resolved.url;
    const pre = {
      rescue: true, episodeIndex: from.episodeIndex, playerIndex: resolved.playerIndex, playerName: resolved.playerName,
      unsure: resolved.hd === null && pick < 0 && resolved.playerIndex !== from.playerIndex,
      episodeLabel: from.episodeLabel, url, iframe: addHiddenFrame(url, 'asRescueFrame'), frameId: null, ready: false,
      timestamps: currentTimestamps, partial: !currentTimestamps, descriptor: currentDescriptor, season: null,
      preloadTargetStart: at > 1 ? at : landing(currentTimestamps).preloadTargetStart, preloadPostOpTarget: 0
    };
    rescuePre = pre;
    container.appendChild(pre.iframe);
    watchHello(pre);
  }
  // Plus aucun lecteur pour cet épisode. S'il en était au générique de fin et que le suivant est prêt, on y va.
  function noPlayerLeft(sd) {
    const ending = currentTimestamps?.ending;
    if (ending && rescue.at >= ending.start - 5 && preloadState?.ready) {
      say('passage_a_la_suite', { raison: 'aucun_lecteur', a: rescue.at, prete: true, plein_ecran: isHostFullscreen() });
      advanceToNextEpisode();
    } else if (sd) offerSd(sd, `Plus de lecteur HD, reste ${sd.playerName}`, tryRescue);
    else showNextEpisodeBanner('Aucun lecteur ne répond', 'Vérifie le Wi-Fi, puis recharge la page', 'LECTEUR EN PANNE', 15000);
  }
  function rescueReady(pre) {
    rescue.busy = false;
    if (rescue.quiet) say('secours_pret', { chez: pre.playerName, a: Math.round(pre.preloadTargetStart) });
    else endRescue(pre);
  }
  function endRescue(pre) {
    if (rescue.at > 1) pre.preloadTargetStart = rescue.at;
    say('secours_reussi', { chez: pre.playerName, a: Math.round(pre.preloadTargetStart), essais: rescue.tries.length, plein_ecran: isHostFullscreen() });
    swapTo(pre, { paused: rescue.paused, kicker: 'LECTEUR RELANCÉ', title: `Reprise à ${formatTime(pre.preloadTargetStart)}`, note: pre.playerName ? `Sur ${pre.playerName}` : '' });
    Object.assign(rescue, { busy: false, quiet: false, done: Date.now() });
  }

  async function startPreloadingNextEpisode() {
    if (!settings?.enabled || !settings?.preloadNextEpisode || !snapshot?.ready) return;
    // Dernier épisode : la suite est le premier de la saison d'après
    const nextSeason = !snapshot.hasNextEpisode;
    if (nextSeason && !(settings.autoNextSeason && snapshot.nextSeason?.url)) return;
    const from = snapshot;
    const nextIdx = nextSeason ? 0 : from.episodeIndex + 1;
    if (preloadState && preloadState.episodeIndex === nextIdx) return;

    destroyPreloader();
    if (nextTries.key !== episodeKey()) nextTries = { key: episodeKey(), list: [] };
    const tries = nextTries.list;

    // 1. Resolve next episode embed URL + fetch its timestamps in parallel!
    const prefHost = settings.preservePlayer ? (playerPrefs?.preferredHost || from.playerName) : null;
    const resolving = callMain('RESOLVE_EPISODE', {
      episodeIndex: nextIdx, nextSeason, preferredHostName: prefHost, fallbackPlayerIndex: from.playerIndex, avoid: worn(tries)
    }, nextSeason ? 15000 : 4000);
    const season = nextSeason ? (await resolving)?.season : null;
    if (nextSeason && !season) return;
    const request = {
      pathname: season?.pathname || from.pathname,
      title: from.title,
      episodeIndex: nextIdx,
      episodeLabel: (!season && from.nextEpisodeLabel) || `Episode ${nextIdx + 1}`,
      totalEpisodes: season?.total ?? (from.totalEpisodes || 0),
      ahead: true
    };
    const [resolved, tsResp] = await Promise.all([resolving, sendRuntime({ type: MSG.FETCH_TIMESTAMPS, payload: request })]);

    if (!resolved?.ok || !resolved.url) {
      if (tries.length) say('suite_sans_lecteur', { essais: tries.length }, 'erreur');
      return;
    }
    // Ensure user didn't already change episode while resolving
    if (!snapshot || snapshot.episodeIndex !== from.episodeIndex || snapshot.pathname !== from.pathname) return;

    const nextTimestamps = tsResp?.ok ? tsResp.fused : null;
    const nextDescriptor = tsResp?.ok ? tsResp.descriptor : null;

    const container = getPlayerContainer();
    if (!container) return;

    if (preloadState || life.signal.aborted) return;
    if (tries.includes(resolved.playerIndex)) resolved.url = fresh(resolved.url);
    const iframe = addHiddenFrame(resolved.url);
    preloadState = {
      episodeIndex: nextIdx,
      playerIndex: resolved.playerIndex,
      episodeLabel: resolved.episodeLabel,
      playerName: resolved.playerName,
      unsure: resolved.hd === null,
      url: resolved.url,
      iframe,
      frameId: null,
      ready: false,
      timestamps: nextTimestamps,
      partial: Boolean(tsResp?.partial),
      descriptor: nextDescriptor,
      season,
      request,
      ...landing(nextTimestamps)
    };

    container.appendChild(iframe);
    watchHello(preloadState);
    say('precharge_la_suite', { chez: resolved.playerName, essai: tries.length + 1, suite: nextDescriptor?.episode, saison_suivante: Boolean(season), depart: preloadState.preloadTargetStart, au_chaud: preloadState.preloadPostOpTarget, mesuree: Boolean(nextTimestamps?.meta?.analysed) });
    publishTabStatus();
  }

  function sendToActiveIframe(command, payload = {}) {
    const active = getActiveIframe();
    if (!active) return;
    if (outgoingIframeEl && active === outgoingIframeEl) return;
    sendToIframe(active, command, payload);
  }

  // Le suivant a été préparé avant la fin de celui-ci : ce qu'il en a vu depuis décide si ses répétitions sont sautées
  const watched = { key: '', ranges: [] };
  function noteWatched({ listenKey, episode, ranges }) {
    const key = `${listenKey}:${episode}`;
    if (watched.key !== key) Object.assign(watched, { key, ranges: [] });
    watched.ranges.push(...ranges);
  }
  function judgeSeen(pre) {
    const here = (pre.timestamps?.repeats || []).filter((r) => pre.descriptor?.listenKey && watched.key === `${globalThis.asViewing.originKey(pre.descriptor.listenKey, r.from)}:${r.from.ep}`);
    const missed = here.filter((r) => r.seen && !globalThis.asViewing.presumedSeen(watched.ranges, r.from.at, r.from.at + r.end - r.start));
    if (!missed.length) return;
    for (const r of missed) r.seen = false;
    Object.assign(pre, landing(pre.timestamps));
    say('original_pas_vu', { passages: missed.map((r) => `${r.kind} ${r.start}→${r.end}`), depart: pre.preloadTargetStart });
  }

  // Échange les cadres sur place : le nouveau joue tout de suite, le plein écran reste
  async function swapTo(pre, { paused = false, kicker, title, note } = {}) {
    clearTimeout(pre.timer);
    hideSd();
    if (pre.rescue) rescuePre = null;
    else {
      preloadState = null;
      dropRescue();
      judgeSeen(pre);
    }

    const oldIframe = getActiveIframe();
    const newIframe = pre.iframe;
    const nextEpLabel = pre.episodeLabel || `Episode ${pre.episodeIndex + 1}`;
    const descTitle = pre.descriptor?.title || currentDescriptor?.title || snapshot.title || '';
    const seasonPrefix = pre.descriptor?.season ? `S${pre.descriptor.season} · ` : '';

    // Un secours reste le même épisode ; la suite, jamais : sans fiche, elle n'en a pas, plutôt que celle d'avant
    currentDescriptor = pre.descriptor || (pre.rescue ? currentDescriptor : null);
    currentTimestamps = pre.timestamps || null;
    activeFrameId = pre.frameId;
    outgoingIframeEl = null;
    pendingAutoTransition = false;
    suppressStateChangeUntil = Date.now() + 1800;

    // Update snapshot BEFORE SYNC_UI_AFTER_SWAP so updateNavBoundaries's STATE_CHANGED never wipes timestamps!
    const totalEpisodes = pre.season?.total ?? (snapshot.totalEpisodes || 0);
    snapshot = {
      ...snapshot,
      ...(pre.season ? { pathname: pre.season.pathname, nextSeason: null } : {}),
      totalEpisodes,
      episodeIndex: pre.episodeIndex,
      playerIndex: pre.playerIndex,
      episodeLabel: nextEpLabel,
      nextEpisodeLabel: null,
      hasNextEpisode: pre.episodeIndex + 1 < totalEpisodes,
      iframeSrc: pre.url || snapshot.iframeSrc
    };

    // 1. Start playback FIRST (synchronously, zero await before unmute+play!)
    sendToIframe(newIframe, 'ACTIVATE_PRELOADED', {
      episodeIndex: pre.episodeIndex,
      preloadTargetStart: pre.preloadTargetStart,
      autoTransitioned: true,
      paused,
      settings,
      timestamps: currentTimestamps,
      descriptor: currentDescriptor,
      playerPrefs,
      audioKinds: currentAudioKinds,
      hasNextEpisode: snapshot.hasNextEpisode,
      hasNextSeason: Boolean(settings?.autoNextSeason && snapshot?.nextSeason?.url),
      hostIsFullscreen: isHostFullscreen()
    });

    // 2. Swap visibility in-place WITHOUT moving newIframe in DOM (zero reload, keeps fullscreen!)
    if (oldIframe && oldIframe !== newIframe && oldIframe.parentNode) {
      oldIframe.remove();
    }
    newIframe.classList.remove('as-preload-frame');
    newIframe.id = 'playerDF';
    newIframe.name = isBare() ? 'as-nu' : '';
    newIframe.style.cssText = 'display:block;width:100%;aspect-ratio:16/9;min-height:200px;border:0';
    giveKeyboard(newIframe);

    // 3. Clear, unmistakable episode transition banner (works in normal & fullscreen!)
    const skipNote = pre.ready && pre.preloadTargetStart > 5
      ? `Début direct à ${formatTime(pre.preloadTargetStart)} (générique / résumé passé)`
      : 'Lancement…';
    if (kicker) showNextEpisodeBanner(title, note, kicker);
    else showNextEpisodeBanner(`${descTitle ? descTitle + ' — ' : ''}${seasonPrefix}${nextEpLabel}`, skipNote);

    // 4. Sync Anime-Sama selects, localStorage, grid & history asynchronously right after playback started
    const syncRes = await callMain('SYNC_UI_AFTER_SWAP', {
      episodeIndex: pre.episodeIndex,
      playerIndex: pre.playerIndex,
      nextSeason: Boolean(pre.season)
    });
    if (syncRes?.snapshot?.ready) {
      snapshot = syncRes.snapshot;
    }
    publishTabStatus();
    // If preloader had missed timestamps transiently, fetch them immediately now!
    if (!currentTimestamps || pre.partial) {
      loadTimestampsForCurrent(null);
    }
  }

  // pick : le lecteur SD qu'il vient d'accepter pour la suite
  async function advanceToNextEpisode(pick = -1) {
    if (!snapshot || advanceInProgress || life.signal.aborted) return;
    // Toujours pas remplacé : la suite partirait sans un seul passage. La page se recharge, déjà sur l'épisode suivant.
    if (orphan()) {
      if (snapshot.hasNextEpisode) leaveTo(location.href, { episodeIndex: snapshot.episodeIndex + 1, player: snapshot.playerName });
      else if (settings?.autoNextSeason && snapshot.nextSeason?.url) openNextSeason();
      return;
    }
    advanceInProgress = true;
    hideSkipPrompt();

    try {
      // Case A: Next episode exists in current season AND warm preloader is ready -> ZERO-DELAY ATOMIC SWAP!
      const wanted = preloadState?.season
        ? !snapshot.hasNextEpisode && preloadState.season.plain
        : snapshot.hasNextEpisode && preloadState?.episodeIndex === snapshot.episodeIndex + 1;
      if (wanted && preloadState.iframe?.isConnected) {
        const pre = preloadState;
        // Ce qu'on sait déjà des lecteurs muets de cet épisode sert au secours
        if (nextTries.list.length) rescue = { key: `${pre.request.pathname}:${pre.episodeIndex}`, tries: [...nextTries.list], busy: false, done: 0 };
        await swapTo(pre);
        return;
      }

      const nextSeason = !snapshot.hasNextEpisode;
      if (pick < 0 && (!nextSeason || (settings?.autoNextSeason && snapshot.nextSeason?.url))) {
        const only = await callMain('ONLY_SD', { episodeIndex: nextSeason ? 0 : snapshot.episodeIndex + 1, nextSeason });
        if (only?.sd) {
          offerSd(only.sd, `La suite n’est qu’en SD, sur ${only.sd.playerName}`, advanceToNextEpisode);
          return;
        }
      }

      // Case B: Next episode exists in current season (preloader not ready) -> disarm old iframe & advance cleanly!
      if (snapshot.hasNextEpisode) {
        const nextLabel = snapshot.nextEpisodeLabel || `Episode ${snapshot.episodeIndex + 2}`;
        const descTitle = currentDescriptor?.title || snapshot.title || '';
        const seasonPrefix = currentDescriptor?.season ? `S${currentDescriptor.season} · ` : '';
        showNextEpisodeBanner(`${descTitle ? descTitle + ' — ' : ''}${seasonPrefix}${nextLabel}`, 'Chargement…');

        // Immediately disarm outgoing Episode N iframe so Ep N+1 timestamps can NEVER fire on Ep N's timeline!
        const outgoingIframe = getActiveIframe();
        if (outgoingIframe) {
          sendToIframe(outgoingIframe, 'UPDATE_TIMESTAMPS', {
            episodeIndex: snapshot.episodeIndex,
            timestamps: null
          });
        }
        outgoingIframeEl = outgoingIframe || null;
        currentTimestamps = null;
        currentDescriptor = null;
        pendingAutoTransition = true;

        destroyPreloader();
        const prefHost = settings?.preservePlayer ? (playerPrefs?.preferredHost || snapshot.playerName) : null;
        const adv = await callMain('ADVANCE_NORMAL', { preferredHostName: prefHost, pick });
        if (adv?.ok && adv.snapshot?.ready) {
          await onEpisodeContextChanged(adv.snapshot);
          return;
        }
      }

      // Case C: End of season -> the next season's page (the site already picked the language it has)
      if (settings?.autoNextSeason && snapshot?.nextSeason?.url) openNextSeason();
    } finally {
      setTimeout(() => {
        advanceInProgress = false;
      }, 800);
    }
  }

  // --- vraie page de la saison suivante (film, épisodes aux noms spéciaux) : elle doit savoir qu'elle a une lecture à lancer

  const HANDOVER = 'as_suite';
  let startUntil = 0;
  const openNextSeason = () => leaveTo(snapshot.nextSeason.url);
  function leaveTo(href, order = {}) {
    const target = new URL(href, location.href);
    destroyPreloader();
    say('nouvelle_page', { plein_ecran: isHostFullscreen() });
    const { volume, muted } = playerPrefs || {};
    try {
      sessionStorage.setItem(HANDOVER, JSON.stringify({ path: target.pathname, when: Date.now(), fullscreen: isHostFullscreen(), bare: isBare(), volume, muted, ...order }));
    } catch {}
    // La page doit renaître déjà sur le bon épisode : changer son cadre pendant qu'elle se recharge laisse parfois l'ancien
    if (Number.isInteger(order.episodeIndex)) {
      try {
        localStorage.setItem(`savedEpNb${target.pathname}`, String(order.episodeIndex));
        localStorage.setItem(`savedEpName${target.pathname}`, JSON.stringify(snapshot.nextEpisodeLabel || `Episode ${order.episodeIndex + 1}`));
      } catch {}
    }
    if (target.pathname === location.pathname) location.reload();
    else location.href = target.href;
  }
  function takeHandover() {
    let order = null;
    try {
      order = JSON.parse(sessionStorage.getItem(HANDOVER));
      sessionStorage.removeItem(HANDOVER);
    } catch {}
    if (!order || order.path !== location.pathname || Date.now() - order.when > 30000) return null;
    startUntil = Date.now() + 25000;
    return order;
  }

  // La page d'avant était en plein écran. Chromium répond « not granted » pendant les 5 s qui suivent toute sortie de
  // plein écran, changement de page compris : on redemande, sauf s'il a touché à quelque chose. Sans la règle qui
  // l'autorise sans clic (AutomaticFullscreenAllowedForUrls), tout échoue sans dégât.
  async function backToFullscreen() {
    const asked = Date.now();
    let refused = null;
    let touched = false;
    const stop = new AbortController();
    for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => { touched = true; }, { capture: true, signal: stop.signal });
    while (!touched && !isHostFullscreen() && Date.now() - asked < 7000) {
      try { await getPlayerContainer()?.requestFullscreen(); } catch (e) { refused = String(e?.message || e); }
      if (!isHostFullscreen()) await new Promise((r) => setTimeout(r, 500));
    }
    stop.abort();
    const ms = Date.now() - asked;
    if (isHostFullscreen()) say('plein_ecran_repris', { ms });
    else say('plein_ecran_refuse', { ms, par_lui: touched, texte: refused }, 'alerte');
  }

  // Donne au service worker les adresses des épisodes voisins, pour qu'il les écoute à l'avance
  let preparedFor = null;
  async function prepareNeighbours() {
    if (settings?.preListen === false || !currentDescriptor?.listenKey || !snapshot?.ready) return;
    const { listenKey, episode } = currentDescriptor;
    const index = snapshot.episodeIndex;
    if (preparedFor === `${listenKey}:${episode}`) return;
    preparedFor = `${listenKey}:${episode}`;
    const page = { pathname: snapshot.pathname, title: snapshot.title };
    const total = snapshot.totalEpisodes || 0;
    // Un eyecatch se reconnaît chez deux voisins : au bout d'une saison, on les prend du même côté
    const indexes = [index, index + 1, index - 1, index + 2, index - 2].filter((i) => i >= 0 && i < total).slice(0, 4);
    const answer = await callMain('LIGHT_SOURCES', { indexes }, 30000);
    if (snapshot.episodeIndex !== index || !answer?.sources) { preparedFor = null; return; }
    const sources = {};
    for (const i of indexes) if (answer.sources[i]?.length) sources[episode + i - index] = answer.sources[i];
    await sendRuntime({ type: MSG.PREPARE, payload: { ...page, episodeIndex: index, episodeLabel: snapshot.episodeLabel, sources } });

    if (index >= total - 2 && snapshot.nextSeason?.url) {
      const { season } = (await callMain('NEXT_SEASON_SOURCES', { count: 3 }, 30000)) || {};
      if (!season) return;
      await sendRuntime({
        type: MSG.PREPARE,
        payload: {
          pathname: season.pathname, title: snapshot.title, episodeIndex: 0, episodeLabel: 'Episode 1', later: true,
          sources: Object.fromEntries(Object.entries(season.sources).map(([i, s]) => [Number(i) + 1, s]))
        }
      });
    }
  }

  // L'écoute vient de finir pour un épisode : on reprend ses horaires, là où il en est
  async function onDecided({ listenKey, episode }) {
    if (currentDescriptor?.listenKey === listenKey && currentDescriptor.episode === episode) {
      await loadTimestampsForCurrent(lastKnownDuration);
      return;
    }
    if (preloadState?.descriptor?.listenKey === listenKey && preloadState.descriptor.episode === episode) {
      const pre = preloadState;
      const resp = await sendRuntime({ type: MSG.FETCH_TIMESTAMPS, payload: pre.request });
      if (!resp?.ok || preloadState !== pre) return;
      Object.assign(pre, { timestamps: resp.fused, descriptor: resp.descriptor, partial: Boolean(resp.partial) }, landing(resp.fused));
      sendToIframe(pre.iframe, 'INIT_CONFIG', preloadConfig(pre));
    }
  }

  // --- journal (règle commune) : série par son numéro, jamais un titre ni une adresse
  function say(event, detail = {}, level = 'noter') {
    const d = currentDescriptor;
    globalThis.journal?.[level](event, { serie: d?.malId || null, saison: d?.season, ep: d?.episode, lecteur: snapshot?.playerName || null, ...detail });
  }

  function scheduleSeasonLocalPrefetch() {
    if (!snapshot?.ready || !currentDescriptor?.seasonKey || contextInvalidated) return;

    // 1. Prefetch & cache ALL episodes of the current season locally on disk (once per season)
    const curKey = `${currentDescriptor.seasonKey}:full`;
    if (!seasonPrefetchTriggered.has(curKey)) {
      seasonPrefetchTriggered.add(curKey);
      sendRuntime({
        type: MSG.PREFETCH_SEASON,
        payload: {
          pathname: snapshot.pathname,
          title: snapshot.title,
          totalEpisodes: snapshot.totalEpisodes || 25,
          startEpisode: 1
        }
      }).then((res) => {
        if (res?.ok && Number.isFinite(res.cached)) {
          currentSeasonCachedCount = res.cached;
          publishTabStatus();
        }
      });
    }

    // 2. Near end of current season (last 3 episodes): prefetch start of NEXT season (Ep 1..6) locally!
    const remainingInSeason = (snapshot.totalEpisodes || 0) - snapshot.episodeIndex;
    if (remainingInSeason <= 3 && snapshot.nextSeason?.url) {
      let nextPath = '';
      try {
        nextPath = new URL(snapshot.nextSeason.url, location.origin).pathname;
      } catch {
        nextPath = String(snapshot.nextSeason.url || '');
      }
      const langMatch = location.pathname.match(/\/(vostfr|vf|vf1|vf2|va|vkr|vcn)\/?$/i);
      if (langMatch && nextPath) {
        nextPath = nextPath.replace(/\/(vostfr|vf|vf1|vf2|va|vkr|vcn)\/?$/i, `/${langMatch[1].toLowerCase()}/`);
      }
      const nextPrefKey = `next:${nextPath}`;
      if (nextPath && !seasonPrefetchTriggered.has(nextPrefKey)) {
        seasonPrefetchTriggered.add(nextPrefKey);
        sendRuntime({
          type: MSG.PREFETCH_SEASON,
          payload: {
            pathname: nextPath,
            title: snapshot.title,
            totalEpisodes: 6,
            startEpisode: 1,
            maxEpisodes: 6
          }
        });
      }
    }
  }

  // --- Episode Lifecycle ---
  async function loadTimestampsForCurrent(actualDuration = null, tries = 0) {
    if (!snapshot?.ready) return;
    const seq = ++episodeLoadSeq;
    const targetEpIdx = snapshot.episodeIndex;
    const targetPathname = snapshot.pathname;

    let resp = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (contextInvalidated) return;
      resp = await sendRuntime({
        type: MSG.FETCH_TIMESTAMPS,
        payload: {
          pathname: targetPathname,
          title: snapshot.title,
          episodeIndex: targetEpIdx,
          episodeLabel: snapshot.episodeLabel,
          totalEpisodes: snapshot.totalEpisodes || 0,
          actualDuration
        }
      });
      if (resp?.ok || contextInvalidated || seq !== episodeLoadSeq) break;
      await new Promise((r) => setTimeout(r, attempt === 0 ? 600 : 1500));
    }

    // Guard against stale async responses (e.g. initial Episode 1 finishing after setCorrectEpisode switched to Episode 9!)
    const liveSelectIdx = document.getElementById('selectEpisodes')?.selectedIndex;
    if (
      seq !== episodeLoadSeq ||
      !snapshot ||
      snapshot.episodeIndex !== targetEpIdx ||
      (typeof liveSelectIdx === 'number' && liveSelectIdx >= 0 && liveSelectIdx !== targetEpIdx)
    ) {
      return;
    }

    if (resp?.ok) {
      // Une base lente n'a pas encore répondu : on part avec le reste et on redemande
      if (resp.partial && tries < 8) {
        setTimeout(() => {
          if (seq === episodeLoadSeq) loadTimestampsForCurrent(actualDuration, tries + 1);
        }, 4000);
      }
      currentDescriptor = resp.descriptor;
      currentTimestamps = resp.fused;
      currentSeasonOffset = resp.seasonOffsetSec || 0;
      if (Number.isFinite(resp.seasonCachedCount)) currentSeasonCachedCount = resp.seasonCachedCount;
      currentAudioKinds = resp.audioKinds || [];
      sendToActiveIframe('UPDATE_TIMESTAMPS', {
        episodeIndex: targetEpIdx,
        descriptor: currentDescriptor,
        timestamps: currentTimestamps,
        audioKinds: currentAudioKinds,
      });
      scheduleSeasonLocalPrefetch();
      prepareNeighbours();
    } else if (resp?.reason === 'unrecognized_page') {
      // Rien à attendre pour cette page : ce n'est pas un silence
      currentDescriptor = null;
      currentTimestamps = { intermissions: [], meta: {} };
      sendToActiveIframe('UPDATE_TIMESTAMPS', { episodeIndex: targetEpIdx, timestamps: currentTimestamps });
    }
    // Pas de réponse : ce qu'on savait de cet épisode reste bon
    publishTabStatus();
  }

  async function onEpisodeContextChanged(newSnap) {
    if (!newSnap?.ready) return;
    const epChanged = !snapshot || snapshot.episodeIndex !== newSnap.episodeIndex;
    const prevKey = snapshot ? `${snapshot.episodeIndex}:${snapshot.playerIndex}:${snapshot.iframeSrc}` : '';
    const nextKey = `${newSnap.episodeIndex}:${newSnap.playerIndex}:${newSnap.iframeSrc}`;
    snapshot = newSnap;
    if (prevKey === nextKey && currentTimestamps && currentDescriptor?.episodeIndex === newSnap.episodeIndex) {
      return;
    }

    if (epChanged) {
      // Clear stale timestamps immediately so an old episode's recap/OP can NEVER trigger on the new episode!
      currentTimestamps = null;
      currentDescriptor = null;
      lastKnownDuration = null;
    }

    destroyPreloader();
    dropRescue();
    hideSkipPrompt();
    hideSd();
    await loadTimestampsForCurrent(null);

    // Re-check snapshot didn't change again while awaiting timestamps
    if (!snapshot || snapshot.episodeIndex !== newSnap.episodeIndex) return;

    sendToActiveIframe('INIT_CONFIG', {
      episodeIndex: snapshot.episodeIndex,
      settings,
      timestamps: currentTimestamps,
      descriptor: currentDescriptor,
      playerPrefs,
      audioKinds: currentAudioKinds,
      hasNextEpisode: Boolean(snapshot.hasNextEpisode),
      hasNextSeason: Boolean(settings?.autoNextSeason && snapshot.nextSeason?.url),
      hostIsFullscreen: isHostFullscreen()
    });
  }

  // --- Host-Main Bridge Listener ---
  listen(window, 'message', async (ev) => {
    if (ev.source !== window || !ev.data || ev.data.channel !== HOST_BRIDGE) return;

    if (ev.data.dir === 'from-main' && ev.data.reqId) {
      const cb = pendingMainReqs.get(ev.data.reqId);
      if (cb) {
        pendingMainReqs.delete(ev.data.reqId);
        cb(ev.data.payload);
      }
      return;
    }

    if (ev.data.dir === 'event') {
      if (ev.data.event === 'PLAYER_CHANGED' && ev.data.payload?.ready) {
        const snap = ev.data.payload;
        // Un lecteur SD choisi à la main vaut pour cet épisode, pas pour les suivants
        if (settings?.preservePlayer && snap.playerName && !snap.playerSd) {
          playerPrefs = (await sendRuntime({
            type: MSG.SAVE_PLAYER_PREFS,
            prefs: { preferredHost: snap.playerName }
          }))?.prefs || playerPrefs;
        }
        await onEpisodeContextChanged(snap);
      } else if (ev.data.event === 'STATE_CHANGED' && ev.data.payload?.ready) {
        if (Date.now() < suppressStateChangeUntil && ev.data.payload.episodeIndex === snapshot?.episodeIndex) {
          snapshot = ev.data.payload;
          return;
        }
        await onEpisodeContextChanged(ev.data.payload);
      }
    }
  });

  async function noteAudio(iframe, payload) {
    const listenKey = (iframe === preloadState?.iframe ? preloadState.descriptor : currentDescriptor)?.listenKey;
    const res = await sendRuntime({ type: MSG.NOTE_AUDIO, payload: { ...payload, listenKey } });
    sendToIframe(iframe, 'AUDIO_FOUND', { found: res?.found || null, epoch: payload.epoch, endSec: payload.endSec });
  }

  const settingsReady = Promise.all([
    sendRuntime({ type: MSG.GET_SETTINGS }),
    sendRuntime({ type: MSG.GET_PLAYER_PREFS })
  ]).then(([setResp, prefResp]) => {
    settings = setResp?.settings || {};
    playerPrefs = prefResp?.prefs || {};
  });

  // --- Player Iframe Messages Listener ---
  listen(window, 'message', async (ev) => {
    if (!ev.data || ev.data.channel !== IFRAME_CH) return;
    const { frameId, isPreload, event, payload } = ev.data;

    const activeIframe = getActiveIframe();
    const isFromActive = Boolean(activeIframe && ev.source === activeIframe.contentWindow);
    const hidden = [preloadState, rescuePre].find((p) => p && ev.source === p.iframe.contentWindow);
    const isFromPreload = Boolean(hidden);

    if (!isFromActive && !isFromPreload) return;

    // Handle preloader iframe handshake & ready events
    if (isFromPreload) {
      if (event === 'IFRAME_HELLO') {
        hidden.frameId = frameId;
        sendToIframe(hidden.iframe, 'INIT_CONFIG', preloadConfig(hidden));
      } else if (event === 'PRELOAD_READY') {
        // Le site n'annonçait rien de ce lecteur : maintenant on voit son image
        if (hidden.unsure && payload?.height) {
          hidden.unsure = false;
          callMain('PLAYER_SEEN', { playerName: hidden.playerName, height: payload.height });
          if (payload.height < 720) {
            preparationFailed(hidden, 'sd');
            return;
          }
        }
        const already = hidden.ready;
        hidden.ready = true;
        if (!hidden.rescue) publishTabStatus();
        else if (!already) rescueReady(hidden);
      } else if (event === 'PRELOAD_FAILED') {
        preparationFailed(hidden, payload?.reason, payload?.url);
      } else if (event === 'NOTE_AUDIO') {
        noteAudio(hidden.iframe, payload);
      } else if (event === 'TIMESTAMPS_REFINED' && payload?.timestamps) {
        hidden.timestamps = payload.timestamps;
      }
      return;
    }

    // Active player iframe events
    switch (event) {
      case 'IFRAME_HELLO': {
        // Sans les réglages, le lecteur ne sauterait rien
        await settingsReady;
        activeFrameId = frameId;
        if (outgoingIframeEl && activeIframe !== outgoingIframeEl) {
          outgoingIframeEl = null;
        }
        const autoTransitioned = pendingAutoTransition || Date.now() < startUntil;
        pendingAutoTransition = false;
        // Pas au premier lecteur d'une page qu'il vient d'ouvrir : les flèches y font défiler la page
        if (playersSeen++ || autoTransitioned) giveKeyboard(activeIframe);
        // Always fetch a fresh snapshot so async setCorrectEpisode() / grid clicks are never missed!
        const freshSnap = await callMain('GET_SNAPSHOT');
        if (freshSnap?.ready) {
          const mismatch =
            !snapshot?.ready ||
            snapshot.episodeIndex !== freshSnap.episodeIndex ||
            currentDescriptor?.episodeIndex !== freshSnap.episodeIndex ||
            !currentTimestamps;
          if (mismatch) {
            await onEpisodeContextChanged(freshSnap);
            if (autoTransitioned) {
              sendToActiveIframe('INIT_CONFIG', {
                episodeIndex: snapshot?.episodeIndex,
                autoTransitioned,
                settings,
                timestamps: currentTimestamps,
                descriptor: currentDescriptor,
                playerPrefs,
                audioKinds: currentAudioKinds,
                hasNextEpisode: Boolean(snapshot?.hasNextEpisode),
                hasNextSeason: Boolean(settings?.autoNextSeason && snapshot?.nextSeason?.url),
                hostIsFullscreen: isHostFullscreen()
              });
            }
            break;
          }
          snapshot = freshSnap;
        }
        sendToIframe(activeIframe, 'INIT_CONFIG', {
          episodeIndex: snapshot?.episodeIndex,
          autoTransitioned,
          settings,
          timestamps: currentTimestamps,
          descriptor: currentDescriptor,
          playerPrefs,
          audioKinds: currentAudioKinds,
          hasNextEpisode: Boolean(snapshot?.hasNextEpisode),
          hasNextSeason: Boolean(settings?.autoNextSeason && snapshot?.nextSeason?.url),
          hostIsFullscreen: isHostFullscreen()
        });
        break;
      }

      case 'VIDEO_METADATA': {
        if (payload?.duration && Number.isFinite(payload.duration)) {
          lastKnownDuration = payload.duration;
          const freshSnap = await callMain('GET_SNAPSHOT');
          if (freshSnap?.ready && (!snapshot || snapshot.episodeIndex !== freshSnap.episodeIndex)) {
            await onEpisodeContextChanged(freshSnap);
          }
          await loadTimestampsForCurrent(payload.duration);
        }
        break;
      }

      case 'STARTED': {
        startUntil = 0;
        break;
      }

      case 'SKIP_EXECUTED': {
        showUndoToast(payload?.label || 'Passage passé', { ids: payload?.ids, from: payload?.from });
        break;
      }

      case 'USER_MOUSE_ACTIVE': {
        markMouseActive();
        break;
      }

      case 'SHOW_SKIP_PROMPT': {
        showSkipPrompt(payload || {});
        break;
      }

      case 'HIDE_SKIP_PROMPT': {
        hideSkipPrompt();
        break;
      }

      case 'TRIGGER_PRELOAD_NEXT': {
        startPreloadingNextEpisode();
        break;
      }

      case 'BUFFER': {
        if (settings?.preListen !== false) sendRuntime({ type: MSG.HOLD, on: Boolean(payload?.low) });
        break;
      }

      case 'PLAYER_BROKEN': {
        startRescue(payload);
        break;
      }

      case 'PLAYER_SICK': {
        startRescue({ ...payload, quiet: true });
        break;
      }

      case 'WATCHED': {
        noteWatched(payload);
        break;
      }

      case 'SKIP_WRONG': {
        // Le lecteur dit l'épisode lui-même : à la fin, la page est peut-être déjà passée au suivant
        if (payload?.listenKey) sendRuntime({ type: MSG.WRONG, listenKey: payload.listenKey, episode: payload.episode, kinds: payload.kinds });
        break;
      }

      case 'REPORTED': {
        clearTimeout(missTimer);
        showNextEpisodeBanner(`Noté à ${formatTime(payload?.at)}`, 'Dis juste « raté » à Claude', 'RATÉ');
        break;
      }

      case 'QUIET': {
        showNextEpisodeBanner('Son coupé par le navigateur', 'Un clic sur la vidéo le remet', 'LECTURE', 6000);
        break;
      }

      case 'PLAYER_AT': {
        if (payload?.at > rescue.at) rescue.at = payload.at;
        break;
      }

      case 'PLAYER_ALIVE': {
        // Reparti seul : le remplaçant reste prêt, au cas où
        if (rescue.busy && !rescue.quiet) say('secours_inutile', { essais: rescue.tries.length });
        rescue.quiet = true;
        break;
      }

      case 'REQUEST_NEXT_EPISODE': {
        say('passage_a_la_suite', { raison: payload?.reason, a: payload?.at, prete: Boolean(preloadState?.ready), prechargee: Boolean(preloadState), plein_ecran: isHostFullscreen() });
        advanceToNextEpisode();
        break;
      }

      case 'VOLUME_CHANGED': {
        if (settings?.preserveVolume && payload) {
          // Tout de suite : un ordre parti avant la réponse rendrait l'ancien son au lecteur
          playerPrefs = { ...playerPrefs, volume: payload.volume, muted: Boolean(payload.muted) };
          const resp = await sendRuntime({
            type: MSG.SAVE_PLAYER_PREFS,
            prefs: { volume: payload.volume, muted: Boolean(payload.muted) }
          });
          playerPrefs = resp?.prefs || playerPrefs;
        }
        break;
      }

      // Le lecteur joue sans un seul passage
      case 'NEED_PASSAGES': {
        await loadTimestampsForCurrent(payload?.duration || lastKnownDuration);
        break;
      }

      case 'QUALITY_CHANGED': {
        if (settings?.preserveQuality && payload?.height >= 720) {
          const resp = await sendRuntime({
            type: MSG.SAVE_PLAYER_PREFS,
            prefs: { qualityHeight: payload.height }
          });
          if (resp?.prefs) playerPrefs = resp.prefs;
        }
        break;
      }

      case 'REQUEST_HOST_FULLSCREEN': {
        const ok = await toggleHostFullscreen(Boolean(payload?.toggle), payload?.enter ?? null);
        if (!ok && !payload?.toggle) {
          sendToIframe(activeIframe, 'HOST_FULLSCREEN_STATE', {
            active: isHostFullscreen(),
            fallbackNative: true
          });
        }
        break;
      }

      case 'TOGGLE_BARE': {
        toggleBare();
        break;
      }

      case 'REQUEST_UNDO_KEY': {
        performUndo();
        break;
      }

      case 'NOTE_AUDIO': {
        noteAudio(activeIframe, payload);
        break;
      }

      case 'TIMESTAMPS_REFINED': {
        if (payload?.timestamps) {
          currentTimestamps = payload.timestamps;
          publishTabStatus();
        }
        break;
      }

      default:
        break;
    }
  });

  // Listen to settings updates & popup commands from Service Worker
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg?.type || life.signal.aborted) return false;
    if (msg.type === MSG.SAVE_SETTINGS && msg.settings) {
      settings = msg.settings;
      sendToIframe(getActiveIframe(), 'UPDATE_SETTINGS', { settings });
      updateStatusChip();
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === MSG.DECIDED) {
      onDecided(msg);
      return false;
    }
    if (msg.type === MSG.SAVE_SEASON_OFFSET) {
      loadTimestampsForCurrent(lastKnownDuration).then(() => sendResponse({ ok: true }));
      return true;
    }
    if (msg.type === MSG.PING_TAB_STATUS) {
      sendResponse({ ok: true, status: buildTabStatusPayload() });
      return false;
    }
    if (msg.type === MSG.TRIGGER_ACTION) {
      (async () => {
        if (msg.action === 'TOGGLE_FULLSCREEN') {
          const ok = await toggleHostFullscreen(true);
          sendResponse({ ok });
        } else if (msg.action === 'PRELOAD_NOW') {
          await startPreloadingNextEpisode();
          sendResponse({ ok: true });
        } else if (msg.action === 'NEXT_EPISODE') {
          await advanceToNextEpisode();
          sendResponse({ ok: true });
        } else if (msg.action === 'UNDO') {
          performUndo();
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false });
        }
      })();
      return true;
    }
    return false;
  });

  // Top-level keyboard shortcuts (F = persistent fullscreen, U = undo skip)
  listen(document, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable) return;
    if (settings?.enabled && passKey(e)) return;
    const k = e.key.toLowerCase();
    if (k === 'f' && settings?.preserveFullscreen) {
      e.preventDefault();
      if (!e.repeat) toggleHostFullscreen(true);
    } else if (k === 'u' && lastUndo) {
      e.preventDefault();
      performUndo();
    } else if (k === 's') sendToActiveIframe('SKIP_HERE');
    else if (k === 'h' && !e.repeat) toggleBare();
  });

  // Bootstrap
  async function init() {
    await settingsReady;

    ensureHud();
    const order = window.asReleve ? null : takeHandover();
    if (order?.fullscreen) {
      bare = Boolean(order.bare);
      backToFullscreen();
    }

    // Wait for Anime-Sama's async account/history restore (window.asHisto.pret) so we read
    // the actual saved episode instead of transient index 0 (Episode 1)!
    const first = await callMain('WAIT_PAGE_READY');
    if (order && settings.preserveVolume && Number.isFinite(order.volume)) {
      playerPrefs = (await sendRuntime({ type: MSG.SAVE_PLAYER_PREFS, prefs: { volume: order.volume, muted: Boolean(order.muted) } }))?.prefs || playerPrefs;
    }
    const wanted = order?.episodeIndex || 0;
    if (wanted) say('page_rechargee_seule', { suite: wanted + 1, plein_ecran: Boolean(order.fullscreen) }, 'alerte');
    if (order && first?.ready && first.episodeIndex !== wanted) {
      await callMain('GO_TO', { episodeIndex: wanted });
      // L'épisode que le site avait remis a pu partir : c'est celui-ci qui doit se lancer seul
      startUntil = Date.now() + 25000;
    }
    const favourite = order?.player || playerPrefs?.preferredHost;

    // Wait briefly for Anime-Sama's videos.js to populate #selectEpisodes & #selectLecteurs
    for (let attempt = 0; attempt < 12; attempt++) {
      const snap = await callMain('GET_SNAPSHOT');
      if (snap?.ready) {
        if (!window.asReleve && settings.preservePlayer && (snap.playerSd || (favourite && snap.playerName !== favourite))) {
          const res = await callMain('APPLY_PREFERRED_PLAYER', { preferredHostName: favourite });
          await onEpisodeContextChanged(res?.snapshot?.ready ? res.snapshot : snap);
        } else {
          await onEpisodeContextChanged(snap);
        }
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    // Watch #selectEpisodes value/grid changes passively in case an async site script updates it without firing change
    const epSel = document.getElementById('selectEpisodes');
    if (epSel) {
      const checkSync = async () => {
        if (!snapshot?.ready) return;
        if (epSel.selectedIndex >= 0 && epSel.selectedIndex !== snapshot.episodeIndex) {
          const fresh = await callMain('GET_SNAPSHOT');
          if (fresh?.ready) await onEpisodeContextChanged(fresh);
        }
      };
      listen(epSel, 'change', checkSync);
      const grid = document.getElementById('ctGrille');
      if (grid) listen(grid, 'click', () => setTimeout(checkSync, 60));
    }
  }

  applyBare();
  init();
})();
