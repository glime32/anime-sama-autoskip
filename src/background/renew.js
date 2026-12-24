// Après une mise à jour, une page déjà ouverte garde l'ancien script, coupé de l'extension : l'épisode d'après y part sans
// un seul passage (24/12, 4x9). On lui remet le neuf. Un onglet gelé par le navigateur n'exécute rien avant son réveil, et
// ce script de fond est mort d'ici là : chaque onglet est donc servi à part, et ceux qui n'ont pas répondu le sont à
// l'alarme suivante, ou dès que leur lecteur s'annonce.
import { MSG } from '../shared/constants.js';

const WAITING = 'as_pages_a_reprendre';
const SILENT = 'pas de réponse';
const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => { setTimeout(() => no(new Error(SILENT)), ms); })]);

let known = null;
const waiting = () => (known ??= chrome.storage.session.get(WAITING).then((r) => new Set(r[WAITING] || []), () => new Set()));
async function mark(tabIds, on) {
  const tabs = await waiting();
  const before = tabs.size;
  for (const id of tabIds) on ? tabs.add(id) : tabs.delete(id);
  if (tabs.size !== before) await chrome.storage.session.set({ [WAITING]: [...tabs] }).catch(() => {});
}

// true : la page a le script de cette version ; false : aucun, ou un ancien ; null : elle est gelée, on ne sait pas
async function listens(tabId) {
  try {
    return Boolean((await within(chrome.tabs.sendMessage(tabId, { type: MSG.PING_TAB_STATUS }, { frameId: 0 }), 2000))?.ok);
  } catch (e) {
    return e.message === SILENT ? null : false;
  }
}

async function inject(tabId) {
  const scripts = chrome.runtime.getManifest().content_scripts;
  const of = (name) => scripts.find((c) => c.js.includes(`src/content/${name}.js`));
  const page = { tabId };
  const run = (what) => within(chrome.scripting.executeScript(what), 8000);
  await run({ target: page, func: () => { window.asReleve = true; } });
  await within(chrome.scripting.insertCSS({ target: page, files: of('host-controller').css }), 8000);
  await run({ target: page, world: 'MAIN', files: of('host-main').js });
  await run({ target: page, files: of('host-controller').js });
  // Sans attendre la fin du chargement : un cadre de pub qui n'en finit pas retiendrait tout
  await run({ target: { tabId, allFrames: true }, files: of('player-controller').js, injectImmediately: true })
    .catch((e) => globalThis.journal.alerte('lecteurs_pas_repris', { texte: String(e?.message || e) }));
}

async function serve(tabId, by) {
  const from = Date.now();
  const alive = await listens(tabId);
  let error = alive === null ? SILENT : null;
  if (alive === false) {
    try {
      await inject(tabId);
      if (!(await listens(tabId))) error = 'toujours muette';
    } catch (e) {
      error = String(e?.message || e);
    }
  }
  if (error ? by !== 'alarme' : alive === false) {
    const { frozen = null } = (error && (await chrome.tabs.get(tabId).catch(() => null))) || {};
    globalThis.journal[error ? 'alerte' : 'noter'](error ? 'page_pas_reprise' : 'page_reprise', { par: by, ms: Date.now() - from, ...(error ? { texte: error, gelee: frozen } : {}) });
  }
  await mark([tabId], error === SILENT);
  return !error;
}

const busy = new Map();
export function renewPage(tabId, by) {
  if (!busy.has(tabId)) busy.set(tabId, serve(tabId, by).finally(() => busy.delete(tabId)));
  return busy.get(tabId);
}

export async function renewPages(tabIds) {
  await mark(tabIds, true);
  await Promise.all(tabIds.map((id) => renewPage(id, 'mise_a_jour')));
}

// L'alarme de recharge-seule.js : aucun réveil de plus
chrome.alarms.onAlarm.addListener(async ({ name }) => {
  if (name === 'recharge-seule') for (const id of await waiting()) renewPage(id, 'alarme');
});
