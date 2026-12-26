// Saisons déjà mesurées ailleurs (tests/banc/mesurer.mjs) et livrées avec l'extension : rien à télécharger, à écouter
// ni à comparer sur ce PC pour elles.
import { getSettings } from '../shared/storage.js';

const seasons = new Map();

function read(file) {
  if (!seasons.has(file)) seasons.set(file, fetch(chrome.runtime.getURL(`src/data/${file}.json`)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return seasons.get(file);
}

// Les autres animes sont mesurés par un autre PC, à la demande (tools/saisons). L'hôte natif apporte le résultat.
const elsewhere = new Map();
const AGAIN_MS = 10 * 60000;

function fromElsewhere(malId) {
  const known = elsewhere.get(malId);
  if (known && Date.now() - known.at < AGAIN_MS) return known.data;
  const data = Promise.resolve().then(() => chrome.runtime.sendNativeMessage('com.glime.autoskip', { saison: malId }))
    .then((r) => (r?.saison?.episodes ? r.saison : null)).catch(() => null);
  elsewhere.set(malId, { at: Date.now(), data });
  return data;
}

async function season(malId) {
  const shipped = await read(malId);
  if (shipped || (await getSettings()).measuredOthers !== true) return shipped;
  return (await fromElsewhere(malId)) || read(`autres/${malId}`);
}

// Dit à l'autre PC où il en est : il mesure les épisodes d'après
export async function askMeasure(descriptor, { pathname, totalEpisodes }) {
  const { malId, episode, malEpisode = episode } = descriptor;
  const chemin = pathname?.match(/\/catalogue\/([^/]+\/[^/]+\/[^/]+)/)?.[1];
  if (!malId || !chemin || !Number.isInteger(episode) || (await getSettings()).measuredOthers !== true || (await read(malId))) return;
  const demande = { mal: malId, chemin, episode: malEpisode, total: totalEpisodes || 0, decalage: episode - malEpisode };
  await chrome.runtime.sendNativeMessage('com.glime.autoskip', { demande }).catch(() => {});
}

// Une autre langue est parfois un autre montage : seulement si la durée est la même au dixième
export async function measuredFor(malId, episode, lang, duration = null) {
  if (!malId) return null;
  const data = await season(malId);
  const m = data?.episodes[episode];
  if (!m || (data.lang !== lang && !(duration && Math.abs(duration - m.duration) <= 0.1))) return null;
  return { ...m, neighbours: [], measured: true };
}
