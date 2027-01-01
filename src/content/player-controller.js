/**
 * Dans le cadre du lecteur (monde isolé). Relie la vidéo aux décisions de passages.js et à la page anime-sama :
 * préchargement de l'épisode suivant, sauts, volume et qualité gardés, journal.
 * Ne touche jamais au son ni aux segments de la vidéo : player-main.js les lit au passage.
 */
(() => {
  'use strict';

  if (window === window.top || !globalThis.asPassages) return;
  const origins = window.location.ancestorOrigins;
  const topOrigin = origins && origins.length > 0 ? origins[origins.length - 1] : '';
  if (!/^https?:\/\/([^/]+\.)?anime-sama\.[a-z]+$/i.test(topOrigin)) return;

  const { bands, buildPassages, createSkipper, labelOf, mergeHeard, TINTS } = globalThis.asPassages;
  const MAIN_CH = 'AS_PLAYER_MAIN';
  const HOST_CH = 'AS_IFRAME_HOST';
  const round = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : n);

  // Après une mise à jour, l'extension remet ses scripts dans la page ouverte : l'ancien
  // s'efface dès que le nouveau s'annonce.
  const life = new AbortController();
  const listen = (target, type, fn, opts = {}) => target.addEventListener(type, fn, { ...opts, signal: life.signal });
  const timers = new Set();
  const later = (fn, ms) => {
    const id = setTimeout(() => { timers.delete(id); if (!life.signal.aborted) fn(); }, ms);
    timers.add(id);
    return id;
  };
  const every = (fn, ms) => {
    const id = setInterval(() => { if (life.signal.aborted) clearInterval(id); else fn(); }, ms);
    return id;
  };
  const takeRest = (e) => keepPiece(JSON.parse(e.detail));
  document.addEventListener('as-autoskip-reste', takeRest);
  document.dispatchEvent(new Event('as-autoskip-releve'));
  document.removeEventListener('as-autoskip-reste', takeRest);
  listen(document, 'as-autoskip-releve', () => {
    life.abort();
    viewing.stop();
    mo?.disconnect();
    bandsEl?.remove();
    timers.forEach(clearTimeout);
  });

  const frameId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let preloading = window.name === 'as-preload-frame';
  let video = null;
  let mo = null;
  const state = {
    settings: null, timestamps: null, descriptor: null, playerPrefs: null,
    hasNextEpisode: false, hasNextSeason: false, audioKinds: [], preloadTargetStart: 0, preloadPostOpTarget: 0
  };
  let episodeIndex = null;
  let configured = false;
  let siteIntro = false;
  let settingVolume = null;
  let durationTold = 0;
  let dismissResumeUntil = 0;

  function toMain(action, payload) {
    window.postMessage({ channel: MAIN_CH, dir: 'to-main', action, payload }, '*');
  }
  function toHost(event, payload) {
    try {
      window.top.postMessage({ channel: HOST_CH, frameId, isPreload: preloading, event, payload }, topOrigin);
    } catch {}
  }

  // --- journal (règle commune) : série par son numéro, jamais un titre ni une adresse

  function lineOf(detail) {
    const d = state.descriptor;
    const line = { serie: d?.malId || null, saison: d?.season, ep: d?.episode, t: round(video?.currentTime) };
    if (preloading) line.avance = true;
    for (const [k, v] of Object.entries(detail)) line[k] = round(v);
    return line;
  }
  function log(event, detail = {}, level = 'noter') {
    globalThis.journal?.[level](event, lineOf(detail));
  }

  // --- personne pour donner les passages : le script de la page est d'avant une mise à jour, ou sa demande s'est perdue

  // Le script de fond regarde si la page a le bon script, et le remet s'il faut
  const callPage = () => { try { chrome.runtime.sendMessage({ type: 'AS_PLAYER_HERE' }).catch(() => {}); } catch {} };
  // Chaque épisode mesuré a au moins un générique
  const bare = (ts) => !ts || Boolean(ts.meta?.measured && !ts.opening && !ts.ending);
  const ASK_AGAIN = [0, 2, 5, 10, 20, 40, 90, 240];
  let missing = { since: 0, asked: 0, grace: 5 };
  function watchPassages() {
    if (preloading || !configured || !state.settings?.enabled || !video || video.paused || !(video.duration > 300)) return;
    const now = performance.now();
    if (!bare(state.timestamps)) {
      if (missing.asked) log('passages_retrouves', { ms: Math.round(now - missing.since), essais: missing.asked });
      missing = { since: 0, asked: 0, grace: 5 };
      return;
    }
    missing.since ||= now;
    if (missing.asked >= ASK_AGAIN.length || now - missing.since < (missing.grace + ASK_AGAIN[missing.asked]) * 1000) return;
    if (!missing.asked) log('sans_passages', { mesuree: Boolean(state.timestamps), en_lecture: true }, 'alerte');
    missing.asked++;
    callPage();
    toHost('NEED_PASSAGES', { duration: video.duration });
  }

  // --- vidéo

  function bufferedEnd() {
    let end = video.currentTime;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) > end) end = video.buffered.end(i);
    }
    return end;
  }
  // --- pannes : le lecteur a renoncé, ou ne donne plus rien. La page en prépare un autre pendant ce temps (host-controller.js).

  // Où il en est, et s'il veut que ça joue : gardés à jour tant que le lecteur marche, relus quand il lâche
  let spot = 0;
  let wantsPlay = false;
  let broken = null;
  let quiet = false;
  let alive = performance.now();
  let lastSeen = { t: -1, end: -1 };
  let link = {};
  const linkAge = () => (link.depuis ? Math.round((Date.now() - link.depuis) / 60000) : null);
  // Le serveur refuse, mais la réserve joue encore : la page prépare un remplaçant sans rien montrer
  let sick = false;
  let refusals = [];
  let refusedAt = null;
  function tellSick(reason, detail = {}, at = bufferedEnd()) {
    if (sick || preloading || broken || !video) return;
    sick = true;
    log('lecteur_malade', { raison: reason, reserve: bufferedEnd() - video.currentTime, lien_min: linkAge(), ...detail }, 'alerte');
    toHost('PLAYER_SICK', { reason, at, url: asked });
  }
  let asked = null;
  function onRefused({ http, url }) {
    asked = url;
    const now = performance.now();
    refusals = [...refusals.filter((t) => now - t < 30000), now];
    if (refusals.length > 1) tellSick('refus', { http });
  }
  function giveUp(reason, detail = {}) {
    if (preloading) {
      if (warm.failed || warm.ready) return;
      warm.failed = true;
      clearTimeout(warm.timer);
      log('suite_ratee', { raison: reason, ...detail }, 'alerte');
      toHost('PRELOAD_FAILED', { reason, url: asked });
      return;
    }
    if (broken) return;
    broken = reason;
    log('panne', { raison: reason, ou: spot, en_lecture: wantsPlay, lien_min: linkAge(), ...detail }, 'erreur');
    toHost('PLAYER_BROKEN', { reason, at: spot, paused: !wantsPlay, url: asked });
  }
  function watchLife() {
    if (preloading || !video) return;
    const end = video.buffered.length ? bufferedEnd() : -1;
    const moved = video.currentTime !== lastSeen.t;
    if (moved || end !== lastSeen.end || (video.readyState >= 3 && !video.paused) || !wantsPlay || siteIntro || !navigator.onLine) alive = performance.now();
    // Un lecteur qui a renoncé finit parfois sa réserve : il joue encore, mais ne chargera plus rien
    if (broken && moved && video.readyState >= 3 && !video.paused && video.currentTime > lastSeen.t && lastSeen.t > 0) {
      if (broken === 'muet') {
        broken = null;
        log('panne_finie');
        toHost('PLAYER_ALIVE', {});
      } else toHost('PLAYER_AT', { at: video.currentTime });
    }
    lastSeen = { t: video.currentTime, end };
    if (!broken && video.readyState >= 2 && !video.seeking) spot = video.currentTime;
    if (wantsPlay && link.fin && Date.now() > link.fin - 180000) tellSick('lien_perime');
    if (performance.now() - alive > (video.readyState ? 25000 : 12000)) giveUp('muet', { etat: video.readyState });
  }

  const holds = (from, to) => {
    for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= from + 0.3 && video.buffered.end(i) >= to) return true;
    return false;
  };

  // Remis dans une page déjà en lecture : l'ancien script, coupé, n'a pas pu retenir le son qu'il a réglé depuis
  let keepsSound = !preloading && document.querySelector('video')?.currentTime > 1;
  function applyPrefs() {
    if (preloading || !state.playerPrefs || !state.settings) return;
    if (keepsSound && video) {
      keepsSound = false;
      // Muet sans qu'il l'ait choisi : le navigateur avait refusé le son, et le refuserait encore
      if (video.muted && !state.playerPrefs.muted) quiet = true;
      else keepSound();
    }
    if (!quiet && state.settings.preserveVolume && (typeof state.playerPrefs.volume === 'number' || (video?.muted && !state.playerPrefs.muted))) {
      setSound(state.playerPrefs.volume, state.playerPrefs.muted);
    }
    applyQuality();
  }

  // --- son : seul un appui sur le bouton du son compte comme son choix. Coupé par le navigateur, par le lecteur ou par nous
  // (quiet), il revient à son premier geste.

  let soundTimer = null;
  function setSound(volume, muted) {
    settingVolume = { muted: Boolean(muted), wasMuted: Boolean(video?.muted) };
    toMain('SET_VOLUME', { volume, muted: Boolean(muted) });
    clearTimeout(soundTimer);
    soundTimer = later(() => { settingVolume = null; }, 400);
  }
  function keepSound() {
    const his = { volume: Math.round(video.volume * 1000) / 1000, muted: Boolean(video.muted) };
    state.playerPrefs = { ...state.playerPrefs, ...his };
    toHost('VOLUME_CHANGED', his);
  }
  function soundBack() {
    if (!quiet) return;
    quiet = false;
    setSound(state.playerPrefs?.volume, state.playerPrefs?.muted);
  }

  let soundHeld = false;
  let soundAt = -Infinity;
  const onSoundButton = () => soundHeld || performance.now() - soundAt < 1500;
  function isSoundButton(e) {
    if (e.type === 'keydown') return ['m', 'M', 'ArrowUp', 'ArrowDown'].includes(e.key);
    for (const el of e.composedPath?.() || []) {
      // Les boutons d'origine du navigateur sont dans la vidéo même
      if (el === video) return Boolean(video.controls);
      if (!el.getAttribute || el.contains(video)) return false;
      if (/volume|mute|muet|sound|\bson\b/i.test(['class', 'data-plyr', 'aria-label'].map((a) => el.getAttribute(a)).join(' '))) return true;
    }
    return false;
  }
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchend', 'keydown', 'wheel']) {
    listen(document, type, (e) => {
      if (!e.isTrusted) return;
      const now = performance.now();
      if (type === 'wheel') soundAt = now;
      else if (type === 'pointerdown' || type === 'keydown') {
        const sound = isSoundButton(e);
        soundHeld = sound && type === 'pointerdown';
        soundAt = sound ? now : -Infinity;
      } else if (soundHeld) {
        soundHeld = type === 'pointercancel';
        soundAt = now;
      }
      // Au doigt, Chromium ne compte pas l'appui comme un geste, seulement le lever ; rendre le son trop tôt arrête la vidéo
      if (!quiet || !['pointerdown', 'touchend', 'keydown'].includes(type) || navigator.userActivation?.isActive === false) return;
      // Sur le bouton du son, le lecteur le remet lui-même : le faire aussi le recouperait
      if (onSoundButton()) later(soundBack, 500);
      else soundBack();
    }, { capture: true, passive: true });
  }
  function applyQuality() {
    if (!state.settings?.enabled) return;
    // Une qualité SD n'est jamais remise d'un épisode à l'autre
    const his = state.settings.preserveQuality ? state.playerPrefs?.qualityHeight : 0;
    toMain('SET_QUALITY', { height: his >= 720 ? his : 0 });
  }
  // La meilleure image que ce lecteur sait donner
  let tallest = 0;

  // --- sauts

  // Son dernier appui dans le lecteur (souris, doigt, clavier)
  let touched = -Infinity;
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown']) {
    listen(document, type, (e) => { if (e.isTrusted) touched = performance.now(); }, { capture: true, passive: true });
  }

  // Position que nous venons de demander. Un autre déplacement vient de lui, sauf si aucun appui ne
  // l'a précédé et qu'il défait aussitôt le nôtre : c'est alors un autre script (la reprise d'une
  // autre extension, celle du site), et on y retourne.
  let own = null;
  function undoneByOther(to) {
    const now = performance.now();
    if (!own || now > own.until || own.again >= 4 || now - touched < 1500 || Math.abs(to - own.to) <= 12) return false;
    own.again++;
    log('deplace_par_un_autre', { vers: to, remis: own.to, fois: own.again }, 'alerte');
    later(() => {
      if (own && now >= touched) goTo(own.to, 2, own.again);
    }, own.again === 1 ? 0 : 700);
    return true;
  }
  let steady = 0;
  let progress = 0;
  let previousTick = null;
  let heardUntil = 0;
  let pulse = null;

  function goTo(to, attempt = 1, again = 0) {
    own = { to, until: performance.now() + 20000, again: own?.to === to ? Math.max(again, own.again) : again };
    // Le serveur vient de refuser cet endroit : y sauter arrêterait tout. Le remplaçant y arrive à sa place.
    if (refusedAt !== null && Math.abs(refusedAt - to) < 3 && !holds(to, to + 2)) {
      if (broken) return;
      spot = to;
      giveUp('arrivee_refusee', { vers: to });
      return;
    }
    toMain('SEEK', { time: to, keepPlaying: true, direct: attempt > 1 });
    // Pendant un blocage, « timeupdate » se tait : on regarde nous-mêmes
    clearInterval(pulse);
    pulse = every(() => {
      if (!skipper.pending) clearInterval(pulse);
      tick();
    }, 250);
  }

  const THE = { recap: 'le résumé', 'post-op-recap': 'le résumé', replay: 'la scène rejouée', opening: 'l’opening', ending: 'l’ending', intermission: 'l’eyecatch', preview: 'l’aperçu' };
  let shown = null;
  let lastSkip = null;
  function tellWrong(passages) {
    if (!passages.length) return;
    const kinds = [...new Set(passages.map((p) => p.kind))];
    log('saut_faux', { passages: kinds, retour: video?.currentTime }, 'alerte');
    const d = state.descriptor;
    if (d?.listenKey) toHost('SKIP_WRONG', { listenKey: d.listenKey, episode: d.episode, kinds });
  }

  const skipper = createSkipper({
    seek: goTo,
    landed({ passages, from, at }) {
      if (own) own.until = performance.now() + 4000;
      lastSkip = { quoi: passages.map((p) => p.kind), de: round(from), vers: round(at), quand: performance.now() };
      toHost('SKIP_EXECUTED', { label: labelOf(passages), from: round(from), to: round(at), ids: passages.map((p) => p.id) });
      toMain('HIDE_CONTROLS', {});
    },
    next: (reason) => nextEpisode(reason),
    wrong: tellWrong,
    prompt(p) {
      if (shown) log('bouton_ignore', { passage: shown.kind, ms: Math.round(performance.now() - shown.at) });
      shown = p ? { kind: p.kind, at: performance.now() } : null;
      if (!p) return toHost('HIDE_SKIP_PROMPT', {});
      log('bouton_montre', { passage: p.kind, jusque: p.stop, regle: p.why });
      return toHost('SHOW_SKIP_PROMPT', { id: p.id, label: `Passer ${THE[p.kind] || 'ce passage'}` });
    },
    log: (event, detail) => log(event, detail, event === 'saut_rate' ? 'erreur' : event === 'saut_retente' ? 'alerte' : 'noter')
  });

  // Une base lente (Anime-Skip met jusqu'à 20 s) corrige souvent les deux autres : on l'attend un peu
  let waitingSince = 0;
  function waitingForBase() {
    if (!state.timestamps?.meta?.partial) return false;
    if (!waitingSince) {
      waitingSince = performance.now();
      later(refresh, 45500);
    }
    return performance.now() - waitingSince < 45000;
  }

  function currentPassages() {
    if (!state.settings?.enabled) return [];
    return buildPassages(state.timestamps, state.settings, { kinds: state.audioKinds, until: heardUntil, waiting: waitingForBase(), hasNext: state.hasNextEpisode });
  }

  let described = '';
  let listens = true;
  function refresh(fresh = false) {
    if (listens === Boolean(state.timestamps?.meta?.measured)) {
      listens = !listens;
      toMain('SET_FS_CONFIG', { listen: listens });
    }
    const list = currentPassages();
    if (fresh) skipper.reset(list);
    else skipper.update(list);
    const text = list.map((p) => `${p.kind} ${round(p.start)}→${round(p.stop)}${p.doubt ? ` (${p.doubt})` : ''}`).join(', ');
    if (text !== described) {
      described = text;
      const m = state.timestamps?.meta || {};
      log('passages', { liste: text || 'aucun', mesures: Boolean(m.analysed), calage: m.shift || 0, sources: (m.sourcesPresent || []).join('+'), attend_une_base: Boolean(m.partial) });
    }
    drawBands();
  }

  // --- passages en couleur, un trait fin sous la barre du lecteur : JW Player (Vidmoly), Video.js, Plyr. Une autre barre reste comme elle est.
  const RAILS = '.jw-slider-time .jw-slider-container, .vjs-progress-holder, .plyr__progress';
  const HEAD = ':scope > .jw-knob, :scope > .vjs-play-progress';
  let bandsEl = null;
  let drawn = '';
  function drawBands() {
    const shown = !preloading && state.settings?.enabled && state.settings.showBands !== false;
    const rail = shown && video ? document.querySelector(RAILS) : null;
    const list = rail ? bands(skipper.passages, video.duration) : [];
    const key = JSON.stringify(list);
    if (key === drawn && (!list.length || bandsEl?.parentNode === rail)) return;
    drawn = key;
    bandsEl?.remove();
    if (!list.length) return;
    if (getComputedStyle(rail).position === 'static') rail.style.position = 'relative';
    bandsEl = document.createElement('div');
    bandsEl.className = 'as-bands';
    bandsEl.style.cssText = 'position:absolute;left:0;right:0;top:calc(50% + 7px);height:4px;pointer-events:none';
    for (const { kind, from, to, sure } of list) {
      const part = document.createElement('i');
      part.dataset.kind = kind;
      part.style.cssText = `position:absolute;top:0;bottom:0;left:${(from * 100).toFixed(3)}%;width:${((to - from) * 100).toFixed(3)}%;min-width:3px;border-radius:1px;background:${TINTS[kind]};opacity:${sure ? 0.85 : 0.4}`;
      bandsEl.append(part);
    }
    // Sous la poignée, pour qu'elle reste visible
    rail.insertBefore(bandsEl, rail.querySelector(HEAD));
    log('barre_coloree', { passages: list.length });
  }

  const canAdvance = () => Boolean(state.settings?.autoNextEpisode && (state.hasNextEpisode || state.hasNextSeason));
  let leaving = false;
  function nextEpisode(reason) {
    if (leaving || preloading) return;
    leaving = true;
    viewing.stop();
    log('suite_demandee', { raison: reason });
    toHost('REQUEST_NEXT_EPISODE', { reason, at: video?.currentTime });
  }

  // --- réserve du lecteur : l'écoute d'avance s'arrête dès qu'elle pourrait le gêner

  let low = false;
  function watchBuffer(stalled = false) {
    const end = bufferedEnd();
    const ahead = end - video.currentTime;
    const now = !video.paused && end < video.duration - 2 && (stalled || ahead < (low ? 20 : 8));
    if (now === low) return;
    low = now;
    log('reserve', { secondes: ahead, basse: low });
    toHost('BUFFER', { low });
  }

  // Met au chaud l'arrivée du prochain saut, pour qu'il ne charge rien
  const warmed = new Set();
  function warmAhead(t) {
    if (!state.settings.preloadPostOpening) return;
    for (const p of skipper.passages) {
      // Le bouton « Passer » est à l'écran : son arrivée aussi se prépare, sinon l'appui attend le réseau
      const offered = p.mode === 'button' && p.goal && t >= p.start && t < p.stop;
      if (!offered && (p.start < t - 1 || p.kind === 'preview' || (p.kind === 'ending' && !p.scene) || p.mode !== 'auto')) continue;
      if (p.start > 180 && p.start - t > 60) return;
      let to = offered ? p.goal : p.stop;
      for (const q of skipper.passages) if (q.start > p.start && q.start <= to + 3.5 && q.stop > to && q.kind !== 'ending' && q.kind !== 'preview') to = q.stop;
      const key = Math.round(to);
      if (warmed.has(key)) continue;
      warmed.add(key);
      if (!holds(to, to + 8)) toMain('PREFETCH_HLS_AT', { time: to });
      return;
    }
  }

  let nextAsked = false;
  function prepareNext(t) {
    if (nextAsked || !state.settings.preloadNextEpisode || !(state.hasNextEpisode || state.hasNextSeason) || video.paused || document.hidden) return;
    const lead = Math.max(15, Math.min(120, Number(state.settings.preloadLeadSeconds) || 45));
    const end = skipper.passages.find((p) => p.kind === 'ending')?.start ?? video.duration - 95;
    if (t < end - lead) return;
    nextAsked = true;
    toHost('TRIGGER_PRELOAD_NEXT', {});
  }

  // Ce qu'il regarde vraiment, morceau par morceau : au journal pour lui (tools/vu.mjs), au service worker pour savoir s'il a
  // vu l'original d'une répétition, et à la page, qui passe à l'épisode suivant sans attendre. Onglet caché : pas vu.
  const viewing = globalThis.asViewing.createViewing(({ from, to, rate, visible, muted }) => {
    const d = state.descriptor;
    const line = lineOf({ de: from, a: to, vitesse: rate, visible, muet: muted });
    const piece = visible && d?.listenKey ? { listenKey: d.listenKey, episode: d.episode, ranges: [[round(from), round(to)]] } : null;
    // Après une mise à jour, l'ancien script n'a plus le droit d'écrire : il donne son dernier morceau au nouveau
    if (life.signal.aborted) document.dispatchEvent(new CustomEvent('as-autoskip-reste', { detail: JSON.stringify({ line, piece }) }));
    else keepPiece({ line, piece });
  });
  function keepPiece({ line, piece }) {
    globalThis.journal?.noter('vu', line);
    if (!piece) return;
    toHost('WATCHED', piece);
    try { chrome.runtime.sendMessage({ type: 'AS_WATCHED', ...piece }).catch(() => {}); } catch {}
  }
  const how = () => ({ rate: video.playbackRate || 1, visible: !document.hidden, muted: video.muted || video.volume === 0 });
  const howChanged = () => { if (video && !preloading && !video.paused && !video.seeking) viewing.tick(video.currentTime, how()); };
  listen(document, 'visibilitychange', howChanged);
  listen(window, 'pagehide', () => {
    viewing.stop();
    globalThis.journal?.vider?.();
  });

  // « Reprendre la lecture ? » (Vidmoly, Uqload). Vidmoly la pose à la première image, après son propre ménage : elle restait
  // devant l'épisode jusqu'à la pause suivante (27/12). Enlevée sans toucher à ses boutons : « Recommencer » perd la place.
  const RESUME = '#resume-overlay, .uqrs';
  function dropResume(t) {
    const box = document.querySelector(RESUME);
    if (!box) return;
    const [, clock] = box.textContent.match(/(\d+(?::\d\d)+)\s*\//) || [];
    const kept = clock ? clock.split(':').reduce((s, x) => s * 60 + Number(x), 0) : 0;
    const there = !siteIntro && !video.paused && !video.seeking && video.readyState >= 3 && t >= kept - 30;
    if (there || dismissResumeUntil > performance.now()) box.remove();
  }

  let slow = 0;
  let aimed = null;
  function tick() {
    if (!video || preloading) return;
    const { currentTime: t, duration } = video;
    if (!Number.isFinite(t) || !(duration > 120) || !state.settings?.enabled) return;
    if (Math.abs(duration - durationTold) > 2) {
      durationTold = duration;
      toHost('VIDEO_METADATA', { duration });
    }
    dropResume(t);
    if (siteIntro || video.readyState < 2) {
      if (!skipper.pending) return;
    }
    if (!video.seeking) {
      if (previousTick !== null && t > previousTick && t - previousTick < 1.5) progress += t - previousTick;
      if (!video.paused) viewing.tick(t, how());
      previousTick = t;
      steady = t;
    }
    skipper.tick(t, { seeking: video.seeking, playing: !video.paused, settled: progress >= 3, canAdvance: canAdvance(), duration });
    clearTimeout(aimed);
    const wait = (skipper.nextStart(t) - t) / (video.playbackRate || 1);
    if (!video.paused && !video.seeking && wait < 1) aimed = later(tick, wait * 1000 + 4);
    if (performance.now() - slow > 900) {
      slow = performance.now();
      watchBuffer();
      warmAhead(t);
      prepareNext(t);
      drawBands();
    }
  }

  function newEpisode(index) {
    if (index === null || index === episodeIndex) return;
    const first = episodeIndex === null;
    viewing.stop();
    episodeIndex = index;
    if (first) return;
    startOver();
    forgetAudio();
  }
  function startOver() {
    leaving = false;
    nextAsked = false;
    progress = 0;
    previousTick = null;
    own = null;
    described = '';
    waitingSince = 0;
    missing = { since: 0, asked: 0, grace: 5 };
    warmed.clear();
    refresh(true);
  }

  // --- écoute au fil de la lecture : sert au calage, et de repli quand rien n'a été écouté à l'avance

  let pendingAudio = [];
  let heardMax = 0;
  let audioEpoch = 0;
  function forgetAudio() {
    pendingAudio = [];
    audioEpoch++;
    heardUntil = 0;
    heardMax = 0;
  }

  // Passages dont on connaît la position avec certitude : ils servent de modèle aux autres épisodes
  function trustedSegments() {
    const ts = state.timestamps;
    if (!ts || ts.meta?.analysed) return [];
    const sure = (seg) => seg && seg.source !== 'audio' && Number.isFinite(seg.end);
    const out = [];
    if (sure(ts.opening) && ts.opening.confidence >= 0.9) out.push({ kind: 'op', start: ts.opening.start, end: ts.opening.end });
    if (sure(ts.ending) && ts.ending.confidence >= 0.9) out.push({ kind: 'ed', start: ts.ending.start, end: ts.ending.end });
    if (sure(ts.intermissions?.[0])) out.push({ kind: 'intermission', start: ts.intermissions[0].start, end: ts.intermissions[0].end });
    if (sure(ts.preview) && !ts.preview.estimated) out.push({ kind: 'preview', start: ts.preview.start, end: ts.preview.end });
    return out;
  }

  function flushAudio() {
    const d = state.descriptor;
    const duration = video?.duration;
    if (!d?.seasonKey || !Number.isInteger(d.episode) || !(duration > 300)) return;
    if (!state.settings?.enabled || !state.settings.audioThemeDetection) {
      pendingAudio = [];
      return;
    }
    for (const chunk of pendingAudio.splice(0)) {
      heardMax = Math.max(heardMax, chunk.endSec);
      sendAudio(chunk);
    }
  }
  function sendAudio({ startSec, endSec, words }) {
    const d = state.descriptor;
    toHost('NOTE_AUDIO', {
      seasonKey: d.seasonKey, episode: d.episode, malId: d.malId || null, malEpisode: d.malEpisode ?? d.episode,
      duration: video.duration, startSec, endSec, words, trusted: trustedSegments(), epoch: audioEpoch
    });
  }
  // Les musiques officielles viennent d'arriver : on fait réécouter ce qui a déjà défilé
  function relisten() {
    if (!heardMax || !state.descriptor?.seasonKey || !video) return;
    heardUntil = 0;
    sendAudio({ startSec: 0, endSec: heardMax, words: [] });
  }

  function applyAudio({ found, epoch, endSec }) {
    if (epoch !== audioEpoch) return;
    heardUntil = Math.max(heardUntil, endSec || 0);
    if (state.timestamps?.meta?.analysed) return;
    if (!found) return refresh();
    state.timestamps ||= { duration: video?.duration, intermissions: [], meta: {} };
    const ts = state.timestamps;
    const changes = mergeHeard(ts, found, { recaps: state.settings?.audioRecapDetection !== false });
    for (const { kind, start, end, official, ber, before: b } of changes) {
      log('entendu_en_direct', { passage: kind, de: start, vers: end, musique: official, ecart: ber, avant: b ? `${round(b.start)}→${round(b.end)} (${b.source})` : 'rien' });
    }
    refresh();
    if (changes.length) toHost('TIMESTAMPS_REFINED', { timestamps: ts });
  }

  // --- épisode préchargé : muet, placé après ce qui serait sauté, puis en pause jusqu'à son tour

  const warm = { seekAt: 0, playAt: 0, tries: 0, held: 0, played: false, fetched: false, ready: false, failed: false, timer: null };
  const startPoint = () => Math.max(0, Number(state.preloadTargetStart) || 0);
  function drivePreload() {
    if (!preloading || !configured || !video || warm.failed) return;
    const target = startPoint();
    const now = performance.now();
    if (warm.ready) {
      if (video.seeking || Math.abs(video.currentTime - target) < 3) return;
      Object.assign(warm, { ready: false, held: 0 });
    }
    if (document.querySelector(RESUME)) toMain('DISMISS_RESUME_PROMPT', {});
    if (!video.muted || video.volume !== 0) {
      video.muted = true;
      video.volume = 0;
      toMain('SET_VOLUME', { volume: 0, muted: true });
    }
    if (!warm.fetched && state.settings?.preloadPostOpening) {
      warm.fetched = true;
      for (const time of [target, Number(state.preloadPostOpTarget) || 0]) if (time > 2) toMain('PREFETCH_HLS_AT', { time });
    }
    // Une autre extension (reprise des vidéos) peut mettre celle-ci à la position de l'épisode en cours, et y
    // tenir jusqu'à quelques secondes après le début de la lecture : on lit donc un instant, sans son, et on insiste.
    const away = video.currentTime < target - 2 || video.currentTime > target + 8;
    if ((away || !warm.played) && video.paused && now - warm.playAt > 1200) {
      warm.playAt = now;
      toMain('PLAY', {});
    }
    if (away) {
      warm.held = 0;
      if (video.readyState >= 1 && !video.seeking && !siteIntro && warm.tries < 12 && now - warm.seekAt > 1500) {
        if (warm.tries) log('preparation_deplacee', { position: video.currentTime, attendu: target }, 'alerte');
        warm.seekAt = now;
        warm.tries++;
        toMain('SEEK', { time: target, keepPlaying: true, direct: warm.tries > 1 });
      }
      return;
    }
    warm.held ||= now;
    if (!warm.played || video.seeking) return;
    // En pause la réserve continue de se remplir, et la position ne glisse plus
    if (!video.paused) video.pause();
    const ahead = bufferedEnd() - video.currentTime;
    if (video.readyState >= 3 && ahead >= 6 && (warm.tries < 2 || now - warm.held > 2000)) readyToSwap({ bufferedAhead: round(ahead) });
  }
  function readyToSwap(detail) {
    warm.ready = true;
    clearTimeout(warm.timer);
    toMain('PAUSE', {});
    if (video) {
      video.pause();
      if (Math.abs(video.currentTime - startPoint()) > 0.4) video.currentTime = startPoint();
    }
    log('suite_prete', { reserve: detail.bufferedAhead, essais: warm.tries, delai_depasse: Boolean(detail.fallbackTimeout) });
    toHost('PRELOAD_READY', { duration: Number.isFinite(video?.duration) ? video.duration : null, startSec: startPoint(), height: Math.max(tallest, video?.videoHeight || 0), ...detail });
  }
  function startPreloadClock() {
    if (!preloading || warm.timer) return;
    // Rien du tout au bout de 13 s : le serveur se tait (3x18), et le lecteur, qui renonce à 10 s, n'a rien dit. Sans réserve
    // au bout de 29 s : pareil.
    warm.timer = later(() => {
      if (!preloading || warm.ready) return;
      if (!video?.readyState) return giveUp('muet');
      warm.timer = later(() => {
        if (!preloading || warm.ready) return;
        const ahead = bufferedEnd() - video.currentTime;
        if (video.readyState >= 2 && ahead >= 2 && Math.abs(video.currentTime - startPoint()) < 8) readyToSwap({ bufferedAhead: round(ahead), fallbackTimeout: true });
        else giveUp('sans_reserve', { reserve: ahead, etat: video.readyState });
      }, 16000);
    }, 13000);
    const beat = every(() => (preloading ? drivePreload() : clearInterval(beat)), 700);
  }

  // --- branchements sur la vidéo

  function attach(v) {
    video = v;
    let waitingSince = 0;
    const metadata = () => {
      flushAudio();
      if (preloading) {
        drivePreload();
        startPreloadClock();
        return;
      }
      applyPrefs();
      if (v.duration > 120) {
        durationTold = v.duration;
        toHost('VIDEO_METADATA', { duration: v.duration });
      }
    };
    listen(v, 'loadedmetadata', metadata);
    listen(v, 'canplay', () => (preloading ? drivePreload() : applyPrefs()));
    listen(v, 'progress', () => { if (preloading) drivePreload(); });
    listen(v, 'timeupdate', () => (preloading ? drivePreload() : tick()));
    listen(v, 'seeking', () => {
      if (preloading) return drivePreload();
      viewing.stop();
      const to = v.currentTime;
      if (!broken && v.readyState) spot = to;
      if (own && Math.abs(to - own.to) < 2 && performance.now() < own.until) return;
      if (undoneByOther(to)) return;
      // Reprise au chargement, ou petit recalage du lecteur : ce n'est pas un geste
      if (progress < 1 || Math.abs(to - steady) < 1.5) return;
      own = null;
      skipper.userSeek(steady, to);
      steady = to;
      previousTick = null;
    });
    listen(v, 'waiting', () => {
      waitingSince ||= performance.now();
      if (!preloading) watchBuffer(true);
    });
    listen(v, 'playing', () => {
      warm.played = true;
      const ms = waitingSince ? Math.round(performance.now() - waitingSince) : 0;
      waitingSince = 0;
      if (ms > 400 && !preloading) log('attente', { ms });
    });
    // Certaines vidéos s'arrêtent un dixième de seconde avant leur fin, sans jamais annoncer « ended » (Vidmoly, 2x25)
    const stopped = () => {
      if (preloading || leaving || !(durationTold > 300) || steady < durationTold - 2.5) return;
      const at = steady;
      later(() => {
        const stuck = video === v && steady <= at + 0.3 && (v.paused || v.readyState < 3);
        if (stuck && performance.now() - touched > 3000 && state.settings?.enabled && canAdvance()) nextEpisode('fin');
      }, 1200);
    };
    for (const type of ['pause', 'waiting', 'stalled', 'emptied']) listen(v, type, stopped);
    listen(v, 'pause', () => {
      if (preloading) return;
      viewing.stop(v.currentTime);
      // Son rendu trop tôt à une vidéo partie muette : le navigateur l'arrête
      if (wantsPlay && settingVolume?.wasMuted && !settingVolume.muted && navigator.userActivation?.isActive === false) {
        playQuietly({ name: 'NotAllowedError', message: 'arrêtée en rendant le son' });
        return;
      }
      log('pause');
      // Un lecteur qui lâche se met aussi en pause : ce n'est pas lui
      later(() => { if (v.paused && !broken) wantsPlay = false; }, 400);
    });
    listen(v, 'play', () => {
      if (preloading) return;
      wantsPlay = true;
      log('lecture');
      // Relancée par lui hors de la page : notification du téléphone, casque
      if (navigator.userActivation?.isActive) soundBack();
      applyPrefs();
    });
    listen(v, 'error', () => {
      log('erreur_video', { code: v.error?.code, texte: String(v.error?.message || '').slice(0, 120) }, 'erreur');
      // Certains lecteurs se réparent seuls (une image abîmée) : on leur laisse le temps
      if (v.error) later(() => { if (video === v && v.error) giveUp('erreur_video', { code: v.error.code }); }, 1500);
    });
    listen(v, 'ended', () => {
      if (!preloading && state.settings?.enabled && canAdvance()) nextEpisode('fin');
    });
    listen(v, 'ratechange', howChanged);
    listen(v, 'volumechange', () => {
      howChanged();
      if (preloading || siteIntro || settingVolume?.muted === Boolean(v.muted)) return;
      if (onSoundButton()) {
        quiet = false;
        keepSound();
      } else if (v.muted && !state.playerPrefs?.muted && state.settings?.preserveVolume) quiet = true;
    });
    if (v.readyState >= 1) metadata();
  }
  function findVideo() {
    const v = document.querySelector('video');
    if (v && v !== video) attach(v);
  }

  let mouseTold = 0;
  listen(document, 'mousemove', () => {
    if (preloading || performance.now() - mouseTold < 350) return;
    mouseTold = performance.now();
    toHost('USER_MOUSE_ACTIVE', {});
  }, { passive: true });

  // --- messages de player-main.js

  listen(window, 'message', (ev) => {
    if (ev.source !== window || ev.data?.channel !== MAIN_CH || ev.data.dir !== 'from-main') return;
    const { event, payload } = ev.data;
    if (event === 'AUDIO_WORDS') {
      pendingAudio.push(payload);
      flushAudio();
    } else if (event === 'SITE_INTRO_STATE') {
      siteIntro = Boolean(payload?.active);
      if (!siteIntro && preloading) drivePreload();
    } else if (event === 'QUALITY_INFO') {
      tallest = Math.max(tallest, ...(payload?.levels || []).map((l) => l.height || 0));
    } else if (event === 'QUALITY_USER_CHANGED') {
      if (!preloading && payload?.height) toHost('QUALITY_CHANGED', payload);
    } else if (event === 'REQUEST_HOST_FULLSCREEN') {
      if (!preloading) toHost('REQUEST_HOST_FULLSCREEN', payload);
    } else if (event === 'PREFETCH_RESULT') {
      const { url, sur, ...shown } = payload;
      log('arrivee_au_chaud', shown);
      const none = payload.segments.startsWith('0/');
      if (none && !preloading && navigator.onLine) {
        asked = url;
        // « sur » : ce serveur a déjà donné des morceaux ici, ce n'est donc pas une règle du navigateur qui bloque
        if (sur) refusedAt = payload.vers;
        tellSick('arrivee_refusee', { http: payload.http, vers: payload.vers }, payload.vers);
      } else if (!none && refusedAt !== null && Math.abs(refusedAt - payload.vers) < 3) refusedAt = null;
    } else if (event === 'REFUSED') onRefused(payload);
    else if (event === 'ASKED') asked = payload.url;
    else if (event === 'LINK') link = payload;
    else if (event === 'NOTE') log(payload.type, payload.detail);
    else if (event === 'PLAYER_ERROR') giveUp('lecteur', payload);
  });

  // --- ordres de la page

  function configureMain(extra = {}) {
    toMain('SET_FS_CONFIG', {
      preserveFullscreen: Boolean(state.settings?.preserveFullscreen), skipSiteIntro: state.settings?.skipSiteIntro !== false, ...extra
    });
  }
  function take(payload) {
    // Les bases ignorent le résumé trouvé à l'oreille : leur mise à jour ne l'efface pas
    const same = !payload?.descriptor || payload.descriptor.episode === state.descriptor?.episode;
    const recap = same && state.timestamps?.recap?.source === 'audio' ? state.timestamps.recap : null;
    for (const k of ['settings', 'descriptor', 'playerPrefs', 'audioKinds']) if (payload?.[k]) state[k] = payload[k];
    if (payload?.timestamps !== undefined) state.timestamps = payload.timestamps;
    if (recap && state.timestamps && !state.timestamps.recap) state.timestamps.recap = recap;
    if ('hasNextEpisode' in (payload || {})) state.hasNextEpisode = Boolean(payload.hasNextEpisode);
    if ('hasNextSeason' in (payload || {})) state.hasNextSeason = Boolean(payload.hasNextSeason);
  }
  const forgetResume = () => {
    dismissResumeUntil = performance.now() + 8000;
    document.querySelector(RESUME)?.remove();
  };

  // On arrive ici tout seul, par un changement de page ou de lecteur : personne n'a appuyé sur lecture, on le fait.
  // Dès qu'il touche au lecteur, c'est lui qui décide.
  let starting = null;
  function startAlone() {
    if (starting) return;
    wantsPlay = true;
    const asked = performance.now();
    const push = () => {
      const waited = performance.now() - asked;
      const runs = video && !video.paused && video.readyState >= 3;
      if (runs || touched > asked || waited > 25000) {
        clearInterval(starting);
        log(runs ? 'lecture_lancee' : 'lecture_pas_lancee', { ms: Math.round(waited), par_lui: touched > asked }, runs || touched > asked ? 'noter' : 'erreur');
        toHost('STARTED', {});
      } else if (!video || video.paused) {
        toMain('PLAY', {});
        if (video?.readyState >= 2) video.play().catch(playQuietly);
      }
    };
    starting = every(push, 300);
    push();
  }

  // Le navigateur refuse le son tant qu'il n'a touché à rien dans la page : muet vaut mieux qu'arrêté
  function playQuietly(e) {
    if (e.name !== 'NotAllowedError' || !video || (quiet && video.muted)) return;
    if (!quiet) {
      log('lecture_refusee', { texte: `${e.name} : ${e.message}`.slice(0, 90) }, 'alerte');
      toHost('QUIET', {});
    }
    quiet = true;
    setSound(undefined, true);
    video.muted = true;
    toMain('PLAY', {});
    video.play().catch(() => {});
  }

  const orders = {
    INIT_CONFIG(p) {
      // La page ne donne un point de départ qu'à un lecteur caché : sans lui, celui-ci est à l'écran, quoi que dise son nom.
      // Remis dans un lecteur déjà affiché, ce script le ramènerait sinon à zéro.
      if (typeof p?.preloadTargetStart !== 'number') preloading = false;
      newEpisode(typeof p?.episodeIndex === 'number' ? p.episodeIndex : null);
      if (p?.autoTransitioned) forgetResume();
      take(p);
      if (typeof p?.preloadTargetStart === 'number') {
        // Horaires affinés pendant le préchargement : on se replace
        if (preloading && Math.abs(p.preloadTargetStart - state.preloadTargetStart) > 2) Object.assign(warm, { seekAt: 0, tries: 0, held: 0, fetched: false, ready: false });
        state.preloadTargetStart = p.preloadTargetStart;
        state.preloadPostOpTarget = p.preloadPostOpTarget || 0;
      }
      configureMain({ hostIsFullscreen: Boolean(p?.hostIsFullscreen) });
      refresh();
      findVideo();
      if (preloading) {
        // Préparé à nu : la page a encore le temps d'être remise à jour avant la fin de l'épisode en cours
        if (!state.timestamps) callPage();
        applyQuality();
        drivePreload();
        startPreloadClock();
      } else {
        applyPrefs();
        if (p?.autoTransitioned) startAlone();
      }
      flushAudio();
    },
    // Le clavier est au cadre ; il lui faut encore l'élément du lecteur, le seul que ses raccourcis écoutent
    TAKE_KEYBOARD(_, tries = 0) {
      const player = document.querySelector('.jwplayer, .video-js, .plyr') || (tries > 20 ? video : null);
      if (!player) {
        if (tries < 40) later(() => orders.TAKE_KEYBOARD(null, tries + 1), 250);
        return;
      }
      if (player.contains(document.activeElement)) return;
      if (!player.hasAttribute('tabindex')) player.tabIndex = -1;
      player.focus({ preventScroll: true });
    },
    // Une touche tapée dans la page, passée à la vidéo : c'est son geste à lui
    KEY({ key }) {
      if (!video) return;
      touched = performance.now();
      if (key === ' ') toMain(video.paused ? 'PLAY' : 'PAUSE', {});
      else toMain('SEEK', { time: Math.max(0, Math.min(video.duration - 1, video.currentTime + (key === 'ArrowRight' ? 5 : -5))), keepPlaying: !video.paused });
    },
    UPDATE_TIMESTAMPS(p) {
      newEpisode(typeof p?.episodeIndex === 'number' ? p.episodeIndex : null);
      const knew = state.audioKinds;
      take(p);
      if (state.audioKinds.some((k) => !knew.includes(k))) relisten();
      refresh();
      flushAudio();
    },
    UPDATE_SETTINGS(p) {
      take(p);
      configureMain();
      refresh();
    },
    HOST_FULLSCREEN_STATE(p) {
      toMain('SET_FS_CONFIG', { hostIsFullscreen: Boolean(p?.active) });
      // Sorti sans rien toucher : ni lui ni nous, sauf Échap, que le navigateur garde pour lui
      if (p?.active === false) log('plein_ecran_quitte_ici', { dernier_appui_ms: Number.isFinite(touched) ? Math.round(performance.now() - touched) : null });
      if (p?.fallbackNative) toMain('FALLBACK_NATIVE_FULLSCREEN', {});
    },
    ACTIVATE_PRELOADED(p) {
      preloading = false;
      if (window.name === 'as-preload-frame') window.name = '';
      clearTimeout(warm.timer);
      episodeIndex = typeof p?.episodeIndex === 'number' ? p.episodeIndex : episodeIndex;
      durationTold = 0;
      take(p);
      if (typeof p?.preloadTargetStart === 'number') state.preloadTargetStart = p.preloadTargetStart;
      startOver();
      missing.grace = 0;
      later(callPage, 3000);
      forgetResume();
      configureMain({ hostIsFullscreen: Boolean(p?.hostIsFullscreen) });

      const volume = typeof state.playerPrefs?.volume === 'number' ? state.playerPrefs.volume : 1;
      const muted = Boolean(state.playerPrefs?.muted);
      setSound(volume, muted);
      if (video) {
        video.muted = muted;
        video.volume = volume;
      }
      applyQuality();

      // Le lecteur a parfois sa propre reprise : on repart d'où l'épisode doit commencer
      const start = startPoint();
      const asked = performance.now();
      spot = start;
      wantsPlay = !p?.paused;
      broken = null;
      sick = false;
      refusals = [];
      refusedAt = null;
      alive = asked;
      own = { to: start, until: asked + 12000, again: -10 };
      if (video && (video.currentTime > start + 3 || video.currentTime < start - 1.5)) {
        log('mauvais_depart', { attendu: start }, 'alerte');
        goTo(start);
      }
      if (wantsPlay) {
        toMain('PLAY', {});
        video?.play().catch(playQuietly);
      }
      if (video) {
        const hidden = skipper.passages.filter((x) => x.stop <= start + 0.5);
        const seen = () => log('suite_affichee', { ms: Math.round(performance.now() - asked), prete: warm.ready, depart: start, passages: hidden.map((x) => x.kind), regles: hidden.map((x) => x.why) });
        video.requestVideoFrameCallback ? video.requestVideoFrameCallback(seen) : listen(video, 'playing', seen, { once: true });
      }
      toMain('HIDE_CONTROLS', {});
      flushAudio();
      if (warm.failed) giveUp('suite_ratee');
      toHost('ACTIVATED_OK', { currentTime: round(video?.currentTime), duration: video?.duration || null });
    },
    UNDO_SKIP(p) {
      const ids = p?.ids || [];
      tellWrong(skipper.passages.filter((x) => ids.includes(x.id)));
      skipper.block(ids);
      log('annule_par_lui', { vers: p?.from });
      if (Number.isFinite(p?.from)) goTo(Math.max(0, p.from));
    },
    // Son clic sur « Raté » : l'instant, et tout ce qu'il faut pour comprendre sans rien lui demander
    REPORT() {
      log('rate', {
        dernier_saut: lastSkip && { quoi: lastSkip.quoi, de: lastSkip.de, vers: lastSkip.vers, il_y_a_s: Math.round((performance.now() - lastSkip.quand) / 1000) },
        passages: skipper.passages.map((x) => ({ quoi: x.kind, de: round(x.start), a: round(x.stop), mode: x.mode, etat: skipper.stateOf(x.id), doute: x.doubt || null })),
        reserve: video ? bufferedEnd() - video.currentTime : null, en_pause: video?.paused ?? null, en_panne: broken, lien_min: linkAge()
      }, 'alerte');
      toHost('REPORTED', { at: video?.currentTime });
    },
    MANUAL_SKIP(p) {
      const asked = skipper.passages.find((x) => x.id === p?.id);
      shown = null;
      log('bouton_passer', { passage: asked?.kind, jusque: asked?.stop });
      if (asked?.kind === 'ending' && !asked.scene && canAdvance()) nextEpisode('bouton');
      else if (asked && video) skipper.skipNow(asked.id, video.currentTime);
    },
    // Touche S : le passage où il est, bouton affiché ou non
    SKIP_HERE() {
      const t = video?.currentTime;
      const here = preloading ? null : skipper.passages.find((x) => t >= x.start - 0.5 && t < x.stop - 0.3);
      if (here) orders.MANUAL_SKIP({ id: here.id });
    },
    AUDIO_FOUND: (p) => applyAudio(p || {})
  };

  listen(window, 'message', (ev) => {
    if (ev.source !== window.top || ev.data?.channel !== HOST_CH) return;
    if (['INIT_CONFIG', 'UPDATE_TIMESTAMPS', 'ACTIVATE_PRELOADED'].includes(ev.data.command)) {
      if (!configured && !preloading) later(callPage, 3000);
      configured = true;
    }
    toMain('BARE', { on: Boolean(ev.data.bare) });
    orders[ev.data.command]?.(ev.data.payload);
  });

  listen(document, 'keydown', (e) => {
    if (preloading || e.ctrlKey || e.metaKey || e.altKey) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === 'f' && state.settings?.preserveFullscreen) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) toHost('REQUEST_HOST_FULLSCREEN', { toggle: true });
    } else if (k === 'u') toHost('REQUEST_UNDO_KEY', {});
    else if (k === 's') orders.SKIP_HERE();
    else if (k === 'h' && !e.repeat) toHost('TOGGLE_BARE', {});
  }, { capture: true });

  mo = new MutationObserver(() => {
    if (!video || !video.isConnected) {
      video = null;
      findVideo();
    }
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  every(() => { watchLife(); watchPassages(); }, 1000);
  listen(window, 'pagehide', () => mo.disconnect());

  findVideo();
  // La page peut ne pas écouter encore : on s'annonce jusqu'à sa réponse
  toHost('IFRAME_HELLO', {});
  let hellos = 0;
  const hello = every(() => {
    if (configured || ++hellos >= 12) clearInterval(hello);
    else toHost('IFRAME_HELLO', {});
  }, 500);
})();
