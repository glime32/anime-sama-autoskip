// Recharge l'extension quand la version de son manifest.json change sur le disque.
// Copie de ~/claude/tools/recharge-seule/recharge-seule.js, à charger en tête du service worker.
// Helium ferme les onglets qui montrent une page de l'extension quand elle se recharge (le 2/12 à
// 1 h 47 et 11 h 45 : 38 vidéos en attente de Nouvel onglet perdues). Juste avant de recharger, on
// note ces onglets (permission "storage") ; juste après, on les recrée en arrière-plan, à leur
// place et dans leur groupe. Sans note (rechargement par l'ancien code), on les reprend dans
// « Récemment fermés » (permission "sessions"), sans groupe. Jamais chrome.sessions.restore :
// il met l'onglet au premier plan, et une page « en attente » lancerait sa vidéo.
(() => {
  // AutoSkip seul sait si un lecteur d'épisode est ouvert, en lecture ou en pause. On ne le lui demande que quand une version
  // neuve attend, et il répond oui ou non. Absent, éteint ou trop ancien : personne ne répond, et on n'attend pas.
  const AUTOSKIP = 'ioappboflhehapjnmelbjjnefpglopec';
  const lecteurOuvert = () => globalThis.attendreRecharge?.() ?? chrome.runtime.sendMessage(AUTOSKIP, 'lecteur ouvert ?');
  const moi = chrome.runtime.getURL('');
  const CLE = 'recharge-seule';
  const noter = async () => {
    if (!chrome.storage) return;
    const tabs = (await chrome.tabs.query({}).catch(() => [])).filter((t) => (t.url || '').startsWith(moi));
    const onglets = [];
    for (const t of tabs) {
      let groupe = null;
      if (t.groupId >= 0 && chrome.tabGroups) {
        const g = await chrome.tabGroups.get(t.groupId).catch(() => null);
        if (g) groupe = { title: g.title, color: g.color, collapsed: g.collapsed };
      }
      onglets.push({ url: t.url, windowId: t.windowId, index: t.index, active: t.active, pinned: t.pinned, groupe });
    }
    await chrome.storage.local.set({ [CLE]: { quand: Date.now(), onglets } });
  };
  const verifier = async () => {
    try {
      const r = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
      if ((await r.json()).version === chrome.runtime.getManifest().version) return;
      // On redemande cinq minutes plus tard
      if ((await lecteurOuvert().catch(() => false)) === true) return;
      await noter().catch(() => {});
      chrome.runtime.reload();
    } catch {}
  };
  const notes = async () => {
    if (!chrome.storage) return null;
    const n = (await chrome.storage.local.get(CLE))[CLE];
    await chrome.storage.local.remove(CLE);
    return n && Date.now() - n.quand < 120000 ? n.onglets : null;
  };
  const recentes = async () => {
    if (!chrome.sessions) return [];
    const depuis = Date.now() / 1000 - 120;
    const l = await chrome.sessions.getRecentlyClosed({ maxResults: 25 }).catch(() => []);
    const vus = new Set();
    return l.filter((e) => e.lastModified >= depuis && e.tab && (e.tab.url || '').startsWith(moi) &&
      !vus.has(e.tab.url) && vus.add(e.tab.url))
      .map((e) => ({ url: e.tab.url, index: e.tab.index, pinned: e.tab.pinned, groupe: null }));
  };
  const rouvrir = async () => {
    const onglets = (await notes().catch(() => null)) || (await recentes());
    if (!onglets.length) return;
    const fenetres = new Set((await chrome.windows.getAll()).map((f) => f.id));
    const devant = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
    for (const o of onglets) if (!fenetres.has(o.windowId) && devant) o.windowId = devant.id;
    const ouverts = new Set((await chrome.tabs.query({})).map((t) => t.url));
    const groupes = new Map();
    let actif = null;
    onglets.sort((a, b) => a.index - b.index);
    for (const o of onglets) {
      if (ouverts.has(o.url)) continue;
      const p = { url: o.url, active: false, pinned: !!o.pinned };
      if (fenetres.has(o.windowId)) Object.assign(p, { windowId: o.windowId, index: o.index });
      const t = await chrome.tabs.create(p).catch(() => null);
      if (!t) continue;
      if (o.active) actif = t.id;
      if (o.groupe && chrome.tabGroups) {
        const k = t.windowId + '\n' + o.groupe.title + '\n' + o.groupe.color;
        if (!groupes.has(k)) groupes.set(k, { w: t.windowId, g: o.groupe, ids: [] });
        groupes.get(k).ids.push(t.id);
      }
    }
    for (const { w, g, ids } of groupes.values()) {
      const deja = (await chrome.tabGroups.query({ windowId: w, title: g.title }).catch(() => []))
        .find((x) => x.color === g.color);
      if (deja) await chrome.tabs.group({ groupId: deja.id, tabIds: ids }).catch(() => {});
      else {
        const id = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId: w } }).catch(() => null);
        if (id !== null) await chrome.tabGroups.update(id, g).catch(() => {});
      }
    }
    if (actif !== null) await chrome.tabs.update(actif, { active: true }).catch(() => {});
  };
  chrome.runtime.onInstalled.addListener((d) => d.reason === 'update' && rouvrir());
  chrome.alarms.get('recharge-seule').then((a) => a || chrome.alarms.create('recharge-seule', { periodInMinutes: 5 }));
  chrome.alarms.onAlarm.addListener((a) => a.name === 'recharge-seule' && verifier());
  verifier();
})();
