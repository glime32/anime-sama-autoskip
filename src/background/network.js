// Écouter un épisode à l'avance pèse environ 100 Mo : jamais en partage de connexion. Un navigateur de bureau ne
// sait pas le reconnaître ; le système, si (tools/reseau).
import '../shared/journal.js';

// Une adresse venue de la page d'un lecteur : jamais cet ordinateur ni le réseau de la maison. L'analyse d'adresse du
// navigateur a déjà remis 127.1, 0x7f.0.0.1 ou 2130706433 sous leur forme ordinaire.
export function onInternet(address) {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!/^https?:$/.test(url?.protocol)) return false;
  const host = url.hostname.replace(/\.$/, '');
  if (host.startsWith('[')) return /^\[[23][0-9a-f]{3}:/.test(host);
  if (/^[\d.]+$/.test(host)) return !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|2[3-5]\d)\./.test(host);
  return /\./.test(host) && !/\.(localhost|local|lan|home|internal|arpa)$/.test(host);
}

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
