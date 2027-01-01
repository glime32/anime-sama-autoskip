// Le vrai script du lecteur (n'importe quelle version), dans node, face à une fausse vidéo et une fausse page.
// Le temps est joué : une heure de lecture dure un instant.
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const racine = new URL('../../', import.meta.url).pathname;

// Les fichiers d'une version publiée, par git ; null si l'étiquette n'est pas là (dépôt cloné sans historique)
export function version(etiquette) {
  if (!etiquette) return (f) => fs.readFileSync(racine + f, 'utf8');
  return (f) => {
    try { return execFileSync('git', ['-C', racine, 'show', `${etiquette}:${f}`], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return null; }
  };
}

// autres : scripts d'autres extensions dans la même page, chacun dans son monde ({ code, chrome })
// chrome : ce que l'extension donne à ce script ; versPage : reçoit ce qu'il dit à la page (navigateur.mjs)
// refuseSon : le navigateur ne lance rien avec le son tant que geste.actif n'est pas vrai
export function ouvrirTheatre({ lire = version(null), refuseSon = false, obeit = () => true, duree = 1430, delaiSaut = 300, nom = '', autres = [], chrome, versPage } = {}) {
  let horloge = 1000;
  let numero = 0;
  const minuteurs = new Map();
  const poser = (f, ms, repete) => { minuteurs.set(++numero, { f, a: horloge + (ms || 0), ms: repete ? Math.max(1, ms) : null }); return numero; };

  const geste = { isActive: false };
  const doc = new EventTarget();
  const fen = new EventTarget();
  class HTMLVideoElement extends EventTarget {}
  const video = new (class extends HTMLVideoElement {
    duration = duree; paused = true; seeking = false; readyState = 4; volume = 1; coupe = false; isConnected = true; error = null; temps = 0;
    get buffered() { return { length: 1, start: () => Math.max(0, this.temps - 30), end: () => Math.min(duree, this.temps + 40) }; }
    get currentTime() { return this.temps; }
    get muted() { return this.coupe; }
    // Rendre le son sans geste à une vidéo partie muette : Chromium l'arrête
    set muted(m) {
      const refuse = refuseSon && this.coupe && !m && !geste.isActive;
      this.coupe = m;
      if (refuse) this.pause();
    }
    set currentTime(t) { deplacer(t); }
    contains() { return true; }
    play() {
      if (refuseSon && !this.muted && !geste.isActive) return Promise.reject(Object.assign(new Error('pas de geste'), { name: 'NotAllowedError' }));
      if (this.paused) { this.paused = false; evt('play'); evt('playing'); }
      return Promise.resolve();
    }
    pause() { if (!this.paused) { this.paused = true; evt('pause'); } }
  })();
  // Comme dans une page : la vidéo d'abord, puis ceux qui écoutent au niveau du document
  const evt = (type) => {
    video.dispatchEvent(new Event(type));
    doc.dispatchEvent(Object.defineProperty(new Event(type), 'target', { value: video }));
  };
  let arrive = 0;
  function deplacer(t) {
    video.temps = Math.max(0, Math.min(duree, t));
    video.seeking = true;
    arrive = horloge + delaiSaut;
    evt('seeking');
  }

  const recu = [];
  const sauts = [];
  const haut = { postMessage: (m) => { recu.push({ a: Math.round(video.temps * 10) / 10, ...m }); versPage?.(m); } };
  const versMain = (m) => {
    if (m?.dir !== 'to-main') return;
    if (m.action === 'SEEK') {
      sauts.push({ de: Math.round(video.temps), vers: Math.round(m.payload.time) });
      if (obeit(sauts.length, m.payload)) deplacer(m.payload.time);
    }
    if (m.action === 'PLAY') video.play().catch(() => {});
    if (m.action === 'PAUSE') video.pause();
    if (m.action === 'SET_VOLUME' && Number.isFinite(m.payload.volume)) video.volume = m.payload.volume;
    if (m.action === 'SET_VOLUME' && 'muted' in m.payload) video.muted = m.payload.muted;
  };

  Object.assign(doc, {
    referrer: '', hidden: false, visibilityState: 'visible', activeElement: null, documentElement: {}, body: {},
    querySelector: (q) => (q === 'video' ? video : null), getElementById: () => null
  });
  const monde = (plus) => {
    const c = vm.createContext({
      console, Event, CustomEvent, EventTarget, AbortController, Set, Map, Math, JSON, Promise, URL, HTMLVideoElement, document: doc,
      performance: { now: () => horloge },
      Date: class extends Date { static now() { return 1.79e12 + horloge; } },
      setTimeout: (f, ms) => poser(f, ms, false),
      setInterval: (f, ms) => poser(f, ms, true),
      clearTimeout: (n) => minuteurs.delete(n),
      clearInterval: (n) => minuteurs.delete(n),
      MutationObserver: class { observe() {} disconnect() {} },
      navigator: { onLine: true, ...(refuseSon ? { userActivation: geste } : {}) },
      location: { ancestorOrigins: ['https://anime-sama.tv'], href: 'https://lecteur.test/embed', origin: 'https://lecteur.test', hostname: 'lecteur.test', protocol: 'https:' },
      addEventListener: fen.addEventListener.bind(fen), postMessage: (m) => versMain(m), top: haut, ...plus
    });
    // Le nom du cadre est à lui, pas à un script : un script remis plus tard lit ce que l'ancien y a laissé
    Object.defineProperty(c, 'name', { get: () => nom, set: (v) => { nom = String(v); } });
    c.window = c;
    return c;
  };
  const journal = [];
  const ecrire = (e, d) => journal.push({ e, ...d });
  for (const x of autres) vm.runInContext(x.code, monde({ chrome: x.chrome }));
  const contexte = monde({ chrome, journal: { noter: ecrire, alerte: ecrire, erreur: ecrire } });
  const charger = (c, lire) => {
    for (const f of ['src/content/passages.js', 'src/content/viewing.js', 'src/content/player-controller.js']) {
      const code = lire(f);
      if (code) vm.runInContext(code, c, { filename: f });
    }
  };
  charger(contexte, lire);

  const ordre = (command, payload) => {
    const e = new Event('message');
    Object.assign(e, { data: { channel: 'AS_IFRAME_HOST', command, payload } });
    Object.defineProperty(e, 'source', { value: haut });
    fen.dispatchEvent(e);
  };
  function avancer(ms) {
    const fin = horloge + ms;
    while (horloge < fin) {
      horloge += 50;
      if (video.seeking && horloge >= arrive) { video.seeking = false; evt('seeked'); evt('timeupdate'); }
      if (!video.paused && !video.seeking) {
        video.temps = Math.min(duree, video.temps + 0.05);
        if (horloge % 250 === 0) evt('timeupdate');
      }
      for (const [n, m] of [...minuteurs]) {
        if (!minuteurs.has(n) || m.a > horloge) continue;
        if (m.ms) m.a += m.ms; else minuteurs.delete(n);
        m.f();
      }
    }
  }

  // Ce que player-main.js annonce : un refus du serveur, un lecteur qui renonce…
  const dire = (event, payload) => {
    const e = new Event('message');
    Object.assign(e, { data: { channel: 'AS_PLAYER_MAIN', dir: 'from-main', event, payload } });
    Object.defineProperty(e, 'source', { value: vm.runInContext('window', contexte) });
    fen.dispatchEvent(e);
  };

  return {
    // Une mise à jour : l'extension remet ses scripts dans la page ouverte, et l'ancien n'a plus le droit d'écrire
    remplacer(neuf = {}) {
      vm.runInContext('journal = undefined', contexte);
      charger(monde({ chrome: neuf.chrome, journal: { noter: ecrire, alerte: ecrire, erreur: ecrire } }), neuf.lire || lire);
    },
    geste, dire, dit: (event) => recu.filter((m) => m.event === event), video, ordre, avancer, sauts, journal, evt, recu,
    // Un vrai appui de lui dans le lecteur
    toucher(type = 'pointerdown', plus = {}) {
      doc.dispatchEvent(Object.defineProperties(new Event(type), { isTrusted: { value: true }, ...Object.fromEntries(Object.entries(plus).map(([k, v]) => [k, { value: v }])) }));
    },
    // Ce que la page a affiché ou fait, dans l'ordre
    annonces: () => recu.filter((m) => m.event === 'SKIP_EXECUTED').map((m) => ({ texte: m.payload.label, a: m.a })),
    suivant: () => recu.find((m) => m.event === 'REQUEST_NEXT_EPISODE') || null,
    regler(plus) {
      ordre('INIT_CONFIG', {
        episodeIndex: 5, hasNextEpisode: true, descriptor: { episode: 6, season: 2, malId: 1 },
        settings: {
          enabled: true, skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true,
          autoNextEpisode: true, preloadNextEpisode: true, preloadPostOpening: true, preloadLeadSeconds: 45, openingEndMargin: 0.15, openingStartMargin: 0.15, endingStartMargin: 0.25
        },
        ...plus
      });
    },
    commencer(timestamps, plus = {}) {
      this.regler({ timestamps, ...plus });
      video.play();
    },
    lire(secondes) { avancer(secondes * 1000); },
    aller(t) { deplacer(t); avancer(delaiSaut + 300); },
    // La touche flèche gauche : n fois, un appui toutes les 400 ms
    reculer(n, pas = 5) { for (let i = 0; i < n; i++) { deplacer(video.temps - pas); avancer(400); } }
  };
}
