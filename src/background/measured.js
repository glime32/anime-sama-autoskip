// Saisons déjà mesurées ailleurs (tests/banc/mesurer.mjs) et livrées avec l'extension : rien à télécharger, à écouter
// ni à comparer sur ce PC pour elles.
import { getSettings } from '../shared/storage.js';

const seasons = new Map();

function read(file) {
  if (!seasons.has(file)) seasons.set(file, fetch(chrome.runtime.getURL(`src/data/${file}.json`)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return seasons.get(file);
}

async function season(malId) {
  return (await read(malId)) || ((await getSettings()).measuredOthers === true ? read(`autres/${malId}`) : null);
}

// Une autre langue est parfois un autre montage : seulement si la durée est la même au dixième
export async function measuredFor(malId, episode, lang, duration = null) {
  if (!malId) return null;
  const data = await season(malId);
  const m = data?.episodes[episode];
  if (!m || (data.lang !== lang && !(duration && Math.abs(duration - m.duration) <= 0.1))) return null;
  return { ...m, neighbours: [], measured: true };
}
