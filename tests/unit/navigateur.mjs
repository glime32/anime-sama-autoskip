// Une page d'épisode ouverte pendant que l'extension change de version : le vrai script de fond, les vrais scripts de la page
// et des lecteurs, dans node, face à un faux navigateur. Un onglet gelé n'exécute rien avant son réveil, et ce qui l'attendait
// dans le script de fond est mort d'ici là. Le temps est joué.
import vm from 'node:vm';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installerFauxChrome } from '../banc/faux-chrome.mjs';
import { ouvrirTheatre } from './theatre.mjs';

const vraiTour = setImmediate;
const DEPART = 1.79e12;
const SAISON = '/catalogue/my-hero-academia/saison4/vostfr/';
const INFOS = { 'ansembed.net': { nom: 'Vidmoly', hd: true }, 'uqload.vc': { nom: 'Uqload', hd: true }, 'voe.sx': { nom: 'VOE', hd: false } };
const LECTEURS = ['uqload.vc', 'ansembed.net', 'voe.sx'];

// Le strict nécessaire d'une page : un arbre, des classes, des identifiants
class Element extends EventTarget {
  constructor(doc, balise) {
    super();
    Object.assign(this, { doc, tagName: balise.toUpperCase(), enfants: [], parentNode: null, id: '', className: '', style: {}, dataset: {}, attributs: {}, hidden: false, texte: '' });
    this.classList = {
      add: (c) => { if (!this.classList.contains(c)) this.className = `${this.className} ${c}`.trim(); },
      remove: (c) => { this.className = this.className.split(' ').filter((x) => x !== c).join(' '); },
      toggle: (c, oui) => (oui ? this.classList.add(c) : this.classList.remove(c)),
      contains: (c) => this.className.split(' ').includes(c)
    };
  }
  get parentElement() { return this.parentNode; }
  get isConnected() { return this === this.doc.racine || Boolean(this.parentNode?.isConnected); }
  get textContent() { return this.texte + this.enfants.map((e) => (typeof e === 'string' ? e : e.textContent)).join(''); }
  set textContent(t) { this.enfants = []; this.texte = String(t); }
  set innerHTML(html) {
    this.textContent = '';
    for (const [, balise, attributs] of html.matchAll(/<(\w+)([^>/]*)>/g)) {
      const e = new Element(this.doc, balise);
      e.className = attributs.match(/class="([^"]*)"/)?.[1] || '';
      this.appendChild(e);
    }
  }
  append(...l) { for (const e of l) if (typeof e === 'string') this.enfants.push(e); else this.appendChild(e); }
  appendChild(e) { e.remove?.(); e.parentNode = this; this.enfants.push(e); e.pose?.(); return e; }
  replaceChildren(...l) { this.textContent = ''; this.append(...l); }
  remove() { if (this.parentNode) this.parentNode.enfants = this.parentNode.enfants.filter((e) => e !== this); this.parentNode = null; }
  setAttribute(k, v) { this.attributs[k] = v; }
  getAttribute(k) { return k === 'src' ? this.src ?? null : this.attributs[k] ?? null; }
  tous() { return this.enfants.flatMap((e) => (typeof e === 'string' ? [] : [e, ...e.tous()])); }
  querySelector(q) { return this.tous().find((e) => (q[0] === '.' ? e.classList.contains(q.slice(1)) : q[0] === '#' ? e.id === q.slice(1) : e.tagName === q.toUpperCase())) || null; }
  closest() { return null; }
  focus() { this.doc.activeElement = this; }
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, bottom: 500, width: 900, height: 500 }; }
  async requestFullscreen() { this.doc.fullscreenElement = this; this.doc.dispatchEvent(new Event('fullscreenchange')); }
}
class Cadre extends Element {
  constructor(doc, nav) { super(doc, 'iframe'); this.nav = nav; this.name = ''; }
  get src() { return this.adresse; }
  set src(u) { this.adresse = u; if (this.isConnected) this.charger(); }
  pose() { if (this.adresse) this.charger(); }
  // Un lecteur neuf reçoit toujours les scripts de la version en place
  charger() {
    const page = this.doc.page;
    const { lire, chrome } = this.nav.pour(page);
    this.contentWindow = {};
    const fenetre = this.contentWindow;
    this.lecteur = ouvrirTheatre({ lire, chrome, nom: this.name, duree: 1430.14, versPage: (data) => page.dire(data, fenetre) });
    fenetre.postMessage = ({ command, payload }) => page.plusTard(() => { if (this.contentWindow === fenetre) this.lecteur.ordre(command, structuredClone(payload)); });
    page.cadres.add(this);
  }
}

class Page {
  constructor(nav, id, { episode, sessionStorage = {}, localStorage = {} }) {
    Object.assign(this, { nav, id, cadres: new Set(), ecouteurs: [], mondes: [], gele: false, attente: [], rechargee: 0, journal: [], ranges: { sessionStorage, localStorage } });
    const doc = new EventTarget();
    this.doc = Object.assign(doc, { page: this, activeElement: null, fullscreenElement: null, hidden: false, hasFocus: () => true, exitFullscreen: async () => { doc.fullscreenElement = null; } });
    doc.racine = new Element(doc, 'body');
    doc.body = doc.racine;
    const element = (balise, id = '', classe = '', dans = doc.racine) => { const e = balise === 'iframe' ? new Cadre(doc, nav) : new Element(doc, balise); Object.assign(e, { id, className: classe }); return dans.appendChild(e); };
    doc.createElement = (b) => (b === 'iframe' ? new Cadre(doc, nav) : new Element(doc, b));
    doc.getElementById = (x) => doc.racine.querySelector(`#${x}`);
    doc.querySelector = (q) => doc.racine.querySelector(q);
    doc.querySelectorAll = () => [];
    const boite = element('div', '', 'ct-lecteur');
    element('iframe', 'playerDF', '', boite);
    element('div', 'ctLecteurInfos');
    element('div', 'titreOeuvre').textContent = 'My Hero Academia';
    const menu = (nom, n) => Object.assign(element('select', nom), { options: Array.from({ length: n }, (_, i) => ({ text: `Episode ${i + 1}` })), selectedIndex: 0 });
    this.episodes = menu('selectEpisodes', 25);
    this.lecteurs = menu('selectLecteurs', LECTEURS.length);
    this.episodes.selectedIndex = Number(localStorage[`savedEpNb${SAISON}`] ?? episode - 1);

    // Le site : ses listes, et son cadre qui suit les menus
    this.monde = this.creerMonde({
      lecteursInfos: INFOS, epsMeta: {}, lecteurs: this.lecteurs, episodes: this.episodes,
      ...Object.fromEntries(LECTEURS.map((h, k) => [`eps${k + 1}`, Array.from({ length: 25 }, (_, i) => `https://${h}/e/${i + 1}`)]))
    });
    const placer = () => { doc.getElementById('playerDF').src = this.monde[`eps${this.lecteurs.selectedIndex + 1}`][this.episodes.selectedIndex]; };
    Object.assign(this.monde, { selectEpisode: placer, selectLecteur: placer });
    const { lire, chrome } = nav.pour(this);
    vm.runInContext(lire('src/content/host-main.js'), this.monde);
    this.poser(lire, chrome);
    placer();
  }
  plusTard(f) { this.nav.minuter(f, 0); }
  // Un message a pour source la fenêtre de qui le lit, ou un cadre
  dire(data, source = null) {
    const copie = structuredClone(data);
    this.plusTard(() => { for (const { monde, f } of [...this.ecouteurs]) f({ data: copie, source: source || monde }); });
  }
  creerMonde(plus) {
    const { nav, doc } = this;
    const zone = (o) => ({ getItem: (k) => o[k] ?? null, setItem: (k, v) => { o[k] = String(v); }, removeItem: (k) => { delete o[k]; } });
    const c = vm.createContext({
      console, Event, CustomEvent, EventTarget, AbortController, URL, Promise, structuredClone, encodeURIComponent, document: doc, navigator: { onLine: true }, innerHeight: 800, scrollY: 0,
      performance: { now: () => nav.horloge }, Date: class extends Date { static now() { return DEPART + nav.horloge; } },
      setTimeout: (f, ms) => nav.minuter(f, ms), clearTimeout: (n) => nav.minuteurs.delete(n), setInterval: (f, ms) => nav.minuter(f, ms, true), clearInterval: (n) => nav.minuteurs.delete(n),
      localStorage: zone(this.ranges.localStorage), sessionStorage: zone(this.ranges.sessionStorage), history: { replaceState() {} },
      location: { href: `https://anime-sama.tv${SAISON}`, pathname: SAISON, origin: 'https://anime-sama.tv', reload: () => { this.rechargee++; } },
      postMessage: (m) => this.dire(m),
      ...plus
    });
    c.window = c;
    c.top = c;
    const fenetre = vm.runInContext('window', c);
    c.addEventListener = (type, f, { signal } = {}) => {
      if (type !== 'message') return;
      const e = { monde: fenetre, f };
      this.ecouteurs.push(e);
      signal?.addEventListener('abort', () => { this.ecouteurs = this.ecouteurs.filter((x) => x !== e); });
    };
    return c;
  }
  poser(lire, chrome, plus = {}) {
    const noter = (n) => (e, d) => { if (chrome.runtime.id) this.journal.push({ n, e, ...d }); };
    const c = this.creerMonde({ chrome, journal: { noter: noter(''), alerte: noter('alerte'), erreur: noter('erreur') }, ...plus });
    for (const f of ['passages', 'viewing', 'host-controller']) vm.runInContext(lire(`src/content/${f}.js`), c, { filename: f });
  }
  // Le navigateur exécute la demande, tout de suite ou à son réveil
  executer(f) {
    return new Promise((fini) => {
      if (this.gele) this.attente.push(f);
      else fini(f());
    });
  }
  // Plus personne n'attend la réponse
  degeler() { this.gele = false; for (const f of this.attente.splice(0)) try { f(); } catch {} }
  get lecteur() { return this.doc.getElementById('playerDF').lecteur; }
}

export class Navigateur {
  constructor() {
    Object.assign(this, { horloge: 1000, minuteurs: new Map(), numero: 0, pages: new Map(), refuse: false, journal: [] });
  }
  minuter(f, ms = 0, repete = false) { this.minuteurs.set(++this.numero, { f, a: this.horloge + ms, ms: repete ? Math.max(1, ms) : null }); return this.numero; }

  // racine : le dossier de la version que le navigateur vient de charger ; lire : ses fichiers
  async demarrer(racine, lire) {
    this.lire = lire;
    const faux = installerFauxChrome();
    this.envoyer = faux.envoyer;
    this.disque = faux.disque;
    this.vivante = { id: 'autoskip' };
    const [installe, alarmes] = [[], []];
    const { chrome } = globalThis;
    chrome.runtime.onInstalled = { addListener: (f) => installe.push(f) };
    chrome.runtime.getManifest = () => JSON.parse(lire('manifest.json'));
    chrome.alarms.onAlarm = { addListener: (f) => alarmes.push(f) };
    Object.assign(chrome.tabs, {
      query: async () => [...this.pages.values()].map((p) => ({ id: p.id, discarded: false })),
      get: async (id) => ({ id, frozen: this.pages.get(id).gele }),
      sendMessage: (id, m) => this.pages.get(id).executer(() => {
        const l = this.pages.get(id).recepteurs?.filter((x) => x.extension === this.vivante) || [];
        if (!l.length) throw new Error('Could not establish connection. Receiving end does not exist.');
        let reponse;
        for (const { f } of l) f(structuredClone(m), {}, (r) => { reponse ??= r; });
        return reponse;
      })
    });
    const poser = async ({ target, files, func, world }) => {
      const p = this.pages.get(target.tabId);
      if (this.refuse) throw new Error('Cannot access contents of the page');
      return p.executer(() => {
        const { chrome: sien } = this.pour(p);
        if (func) p.releve = true;
        else if (world === 'MAIN') vm.runInContext(lire(files[0]), p.monde);
        else if (target.allFrames) { for (const c of p.cadres) if (c.isConnected) c.lecteur.remplacer({ lire, chrome: sien }); } else p.poser(lire, sien, { asReleve: p.releve });
      });
    };
    chrome.scripting = { executeScript: poser, insertCSS: async ({ target }) => this.pages.get(target.tabId).executer(() => {}) };
    globalThis.setTimeout = (f, ms, ...a) => this.minuter(() => f(...a), ms);
    globalThis.clearTimeout = (n) => { this.minuteurs.delete(n); };
    const web = globalThis.fetch;
    globalThis.fetch = async (u, o) => (String(u).startsWith('data:') ? web(u, o) : new Response('', { status: 404 }));
    await import(pathToFileURL(path.join(racine, 'src/background/service-worker.js')));
    for (const n of ['noter', 'alerte', 'erreur']) globalThis.journal[n] = (e, d) => this.journal.push({ n, e, ...d });
    // L'extension change de version : les scripts déjà dans les pages perdent leur lien
    this.mettreAJour = async (avant) => {
      this.vivante.id = undefined;
      this.vivante = { id: 'autoskip' };
      this.lireAncien = null;
      for (const f of installe) f({ reason: 'update', previousVersion: avant });
      await this.passer(12000);
    };
    this.sonner = () => alarmes.forEach((f) => f({ name: 'recharge-seule' }));
  }
  pour(page) {
    const mienne = this.vivante;
    const verifier = () => { if (!mienne.id) throw new Error('Extension context invalidated.'); };
    return {
      lire: this.lireAncien || this.lire,
      chrome: {
        runtime: {
          get id() { return mienne.id; },
          getURL: (x) => x,
          onMessage: { addListener: (f) => (page.recepteurs ??= []).push({ extension: mienne, f }) },
          sendMessage: (m, cb) => {
            verifier();
            const r = this.envoyer(structuredClone(m), { tab: { id: page.id } }).then((x) => (x === undefined ? x : structuredClone(x)));
            if (cb) r.then(cb);
            return r;
          }
        }
      }
    };
  }
  ouvrir(id, options) { const p = new Page(this, id, options); this.pages.set(id, p); return p; }

  // Le temps passe : la page, ses lecteurs, le script de fond. Rien ne bouge dans une page gelée.
  async passer(ms) {
    for (const fin = this.horloge + ms; this.horloge < fin;) {
      this.horloge += 50;
      for (const p of this.pages.values()) {
        if (p.gele) continue;
        for (const c of [...p.cadres]) if (c.isConnected) c.lecteur.avancer(50); else p.cadres.delete(c);
      }
      for (const [n, m] of [...this.minuteurs]) {
        if (!this.minuteurs.has(n) || m.a > this.horloge) continue;
        if (m.ms) m.a += m.ms; else this.minuteurs.delete(n);
        m.f();
      }
      for (let i = 0; i < 4; i++) await new Promise((r) => vraiTour(r));
    }
  }
}
