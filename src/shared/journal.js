// Journal commun des extensions, règle : ~/claude/point/consigne-journaux.md.
// Copie de ~/.local/src/journaux/modules/journal.js (version 3) : corriger là-bas, puis recopier.
//
// Service worker : importScripts('journal.js') (ou import './journal.js' dans un module), puis
//   journal.ouvrir('autoskip');                      note « demarrage », une fois par lancement du navigateur
//   journal.noter('saut', { de: 12.1, a: 95, ms: 40 });
//   journal.erreur('lecteur_absent', { essais: 3 });
// Script de page, popup, offscreen : même fichier, mêmes appels sans ouvrir ; les lignes passent par le service worker.
//
// Sur le PC, les lignes vont dans ~/.local/state/journaux/APPLI/ par l'hôte natif com.glime.journaux
// (permission "nativeMessaging"). Sans lui (téléphone), les 4000 dernières restent dans storage.local.
(() => {
  const HOTE = 'com.glime.journaux';
  const INDEX = 'journal-index';
  const PAQUETS_GARDES = 40;
  const PAQUET = 100;
  const fond = typeof ServiceWorkerGlobalScope !== 'undefined';
  const DELAI = fond ? 4000 : 1000;
  const interdit = /^(.*_)?(passe|password|token|jeton|secret|cookie|message|contact|url|adresse|ssid|titre_page|presse_papiers)(_.*)?$/i;
  const neuve = () => Date.now().toString(36).slice(-6);
  // une page a sa session ; celle du service worker survit à ses mises en sommeil
  let appli = '', session = fond ? '' : neuve(), file = [], minuteur = 0, envoi = null, sansHote = false, pret = null;

  const heure = () => {
    const d = new Date(), z = -d.getTimezoneOffset(), p = (n, k = 2) => String(Math.abs(n)).padStart(k, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}${z < 0 ? '-' : '+'}${p(Math.trunc(z / 60))}:${p(z % 60)}`;
  };

  const nettoyer = (t) => {
    t = t.replace(/(\w+:\/\/)(?:[^\s/@]*@)?([^\s/?#"')>]*)[/?#][^\s"')>]+/g, '$1$2/…').replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '(e-mail)');
    return t.length > 500 ? t.slice(0, 500) + '…' : t;
  };

  const propre = (v, cle = '') => {
    if (cle && interdit.test(cle)) return '(caché)';
    if (typeof v === 'string') return nettoyer(v);
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null;
    if (typeof v === 'boolean') return v;
    if (v instanceof Error) return nettoyer(`${v.name} : ${v.message}`);
    if (Array.isArray(v)) return v.slice(0, 50).map((x) => propre(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, propre(x, k)]));
    return null;
  };

  const natif = async (lignes) => {
    if (sansHote || !chrome.runtime.sendNativeMessage) return false;
    const r = await chrome.runtime.sendNativeMessage(HOTE, { a: appli, v: chrome.runtime.getManifest().version, lignes }).catch(() => null);
    sansHote = !r?.ok;
    return !sansHote;
  };

  const garder = async (lignes) => {
    const cle = `journal-${Date.now()}-${lignes.length}`;
    const { [INDEX]: index = [] } = await chrome.storage.local.get(INDEX);
    index.push(cle);
    const vieux = index.splice(0, Math.max(0, index.length - PAQUETS_GARDES));
    await chrome.storage.local.set({ [cle]: lignes, [INDEX]: index });
    if (vieux.length) await chrome.storage.local.remove(vieux);
  };

  const gardees = async () => {
    const { [INDEX]: index = [] } = await chrome.storage.local.get(INDEX);
    const paquets = index.length ? await chrome.storage.local.get(index) : {};
    return { index, lignes: index.flatMap((c) => paquets[c] || []) };
  };

  const vider = () => {
    clearTimeout(minuteur);
    minuteur = 0;
    if (!fond) {
      const lignes = file.splice(0);
      try { if (lignes.length) chrome.runtime.sendMessage({ journal: lignes }).catch(() => {}); } catch {}
      return Promise.resolve();
    }
    return (envoi ??= (async () => {
      await pret;
      while (file.length) {
        const lignes = file.splice(0);
        for (const l of lignes) l.s ||= session;
        if (!(await natif(lignes))) await garder(lignes);
      }
    })().catch(() => {}).finally(() => { envoi = null; }));
  };

  const ajouter = (l) => {
    file.push(l);
    if (l.n === 'erreur' || file.length >= PAQUET) vider();
    else minuteur ||= setTimeout(vider, DELAI);
  };

  const ecrire = (n, e, d) => {
    try {
      const l = { t: heure(), s: session, e, d: propre(d || {}) };
      if (n) l.n = n;
      ajouter(l);
    } catch {}
  };

  globalThis.journal = {
    ouvrir(nom) {
      appli = nom;
      chrome.runtime.onMessage.addListener((m) => {
        if (Array.isArray(m?.journal)) for (const l of m.journal) if (l?.e) ajouter(l);
      });
      const t = heure();
      pret = (async () => {
        const CLE = 'journal-ouvert', v = chrome.runtime.getManifest().version;
        const { [CLE]: avant } = await chrome.storage.session.get(CLE);
        if (avant?.v === v) { session = avant.s; return; }
        session = neuve();
        await chrome.storage.session.set({ [CLE]: { v, s: session } });
        file.unshift({ t, e: 'demarrage', d: propre({ avant: avant?.v }) });
        minuteur ||= setTimeout(vider, DELAI);
      })().catch(() => { session ||= neuve(); });
      // lignes gardées quand l'hôte manquait
      gardees().then(async ({ index, lignes }) => {
        if (lignes.length && await natif(lignes)) await chrome.storage.local.remove([INDEX, ...index]);
      }).catch(() => {});
    },
    noter: (e, d) => ecrire('', e, d),
    alerte: (e, d) => ecrire('alerte', e, d),
    erreur: (e, d) => ecrire('erreur', e, d),
    vider,
    lire: async () => (await gardees()).lignes.concat(file),
  };
  if (!fond) globalThis.addEventListener('pagehide', vider);
})();
