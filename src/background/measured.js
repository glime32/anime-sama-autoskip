// Saisons déjà mesurées ailleurs (tests/banc/mesurer.mjs) et livrées avec l'extension : rien à télécharger, à écouter
// ni à comparer sur ce PC pour elles.
const seasons = new Map();

function season(malId) {
  if (!seasons.has(malId)) seasons.set(malId, fetch(chrome.runtime.getURL(`src/data/${malId}.json`)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return seasons.get(malId);
}

// Une autre langue est parfois un autre montage : seulement si la durée est la même au dixième
export async function measuredFor(malId, episode, lang, duration = null) {
  if (!malId) return null;
  const data = await season(malId);
  const m = data?.episodes[episode];
  if (!m || (data.lang !== lang && !(duration && Math.abs(duration - m.duration) <= 0.1))) return null;
  return { ...m, neighbours: [], measured: true };
}
