// Une version neuve attend tant qu'un lecteur d'épisode est ouvert, en lecture ou en pause, puis part après quatre heures sans
// nouvelles de lui (recharge-seule.js). Les autres extensions de la maison posent la même question : oui ou non, rien d'autre.
const HEARD = 'as_lecteur_vu';
const FORGOTTEN_MS = 4 * 3600 * 1000;

// À chaque message que la page envoie déjà : au moins toutes les minutes en lecture, puis à la pause
export const playerHeard = () => chrome.storage.session.set({ [HEARD]: Date.now() }).catch(() => {});

export async function playerOpen() {
  const { matches } = chrome.runtime.getManifest().content_scripts.find((c) => c.js.includes('src/content/host-controller.js'));
  const tabs = (await chrome.tabs.query({ url: matches })).filter((t) => !t.discarded);
  if (!tabs.length) return false;
  if (tabs.some((t) => t.audible)) return true;
  const { [HEARD]: heard = 0 } = await chrome.storage.session.get(HEARD);
  return Date.now() - heard < FORGOTTEN_MS;
}

globalThis.attendreRecharge = playerOpen;
chrome.runtime.onMessageExternal.addListener((msg, _sender, answer) => {
  if (msg !== 'lecteur ouvert ?') return false;
  playerOpen().then(answer, () => answer(false));
  return true;
});
