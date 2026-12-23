// Écouter un épisode à l'avance pèse environ 100 Mo : jamais en partage de connexion. Un navigateur de bureau ne
// sait pas le reconnaître ; le système, si (tools/reseau).
import '../shared/journal.js';

const AGAIN_MS = 60000;
let last = { at: -Infinity, shared: null };

// true : partage ; false : non ; null : personne ne répond
async function sharedConnection() {
  if (Date.now() - last.at < AGAIN_MS) return last.shared;
  let shared = null;
  try {
    const { compte } = await chrome.runtime.sendNativeMessage('com.glime.autoskip', {});
    shared = compte ? compte === 1 || compte === 3 : null;
  } catch {}
  if (shared !== last.shared || last.at < 0) globalThis.journal.noter('connexion', { partage: shared });
  last = { at: Date.now(), shared };
  return shared;
}

// 'auto' : seulement quand le système assure que ce n'est pas un partage. true : aussi quand il ne dit rien.
export async function mayListen({ enabled, preListen }) {
  if (!enabled || preListen === false) return false;
  const shared = await sharedConnection();
  return preListen === true ? shared !== true : shared === false;
}
