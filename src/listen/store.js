// Ce que l'extension garde des épisodes, sur ce PC seulement : empreintes, génériques, résultats d'analyse.
const KEEP_PER_SEASON = 6;
const MAX_PRINTS = 36;

let opening = null;

function open() {
  opening ??= new Promise((done, fail) => {
    const r = indexedDB.open('autoskip', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('prints', { keyPath: 'key' });
      r.result.createObjectStore('found', { keyPath: 'key' });
      r.result.createObjectStore('themes', { keyPath: 'url' });
    };
    r.onsuccess = () => done(r.result);
    r.onerror = () => fail(r.error);
  });
  return opening;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((done, fail) => {
    const t = db.transaction(store, mode);
    const r = action(t.objectStore(store));
    t.oncomplete = () => done(r?.result);
    t.onerror = () => fail(t.error);
  });
}

export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const put = (store, value) => run(store, 'readwrite', (s) => s.put({ ...value, at: Date.now() }));

export async function savePrint(print) {
  await put('prints', print);
  const keys = [];
  await run('prints', 'readonly', (s) => {
    s.openCursor().onsuccess = (e) => {
      const c = e.target.result;
      if (!c) return;
      keys.push({ key: c.value.key, season: c.value.season, episode: c.value.episode, at: c.value.at });
      c.continue();
    };
  });
  keys.sort((a, b) => b.at - a.at);
  const season = keys.filter((k) => k.season === print.season);
  const drop = new Set([...season.slice(KEEP_PER_SEASON), ...keys.slice(MAX_PRINTS)].map((k) => k.key));
  if (drop.size) await run('prints', 'readwrite', (s) => { drop.forEach((k) => s.delete(k)); });
}

export async function clear() {
  for (const s of ['prints', 'found', 'themes']) await run(s, 'readwrite', (o) => o.clear());
}
