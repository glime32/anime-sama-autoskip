import fs from 'node:fs';

// Assez de chrome.* pour faire tourner le vrai service worker dans node.
export function installerFauxChrome(disque = {}) {
  globalThis.ServiceWorkerGlobalScope ??= class {};
  const ecouteurs = [];
  const evenement = () => ({ addListener() {} });
  const zone = (o) => ({
    get: async (cles) => {
      const noms = cles == null ? Object.keys(o) : [].concat(cles);
      return Object.fromEntries(noms.filter((k) => k in o).map((k) => [k, structuredClone(o[k])]));
    },
    set: async (v) => void Object.assign(o, structuredClone(v)),
    remove: async (cles) => [].concat(cles).forEach((k) => delete o[k]),
    getKeys: async () => Object.keys(o)
  });
  globalThis.chrome = {
    storage: { local: zone(disque), session: zone({}) },
    runtime: {
      onMessage: { addListener: (f) => ecouteurs.push(f) },
      onMessageExternal: evenement(), onInstalled: evenement(), onStartup: evenement(),
      getURL: (x) => {
        if (!x.startsWith('src/data/')) return `data:application/json,{"version":"0"}#${x}`;
        const f = new URL(`../../${x}`, import.meta.url);
        return `data:application/json,${fs.existsSync(f) ? encodeURIComponent(fs.readFileSync(f, 'utf8')) : 'null'}`;
      },
      getManifest: () => ({ version: '0', content_scripts: [] }),
      getContexts: async () => [],
      sendMessage: async () => null,
      sendNativeMessage: async () => { throw new Error('pas d’hôte'); },
      reload() {}
    },
    offscreen: { createDocument: async () => {} },
    alarms: { get: async () => ({}), create() {}, onAlarm: evenement() },
    tabs: { onRemoved: evenement(), query: async () => [], sendMessage: async () => null },
    scripting: {}
  };
  return {
    disque,
    envoyer: (message, sender = {}) => new Promise((r) => {
      for (const f of ecouteurs) if (f(message, sender, r) === true) return;
      r(undefined);
    })
  };
}
