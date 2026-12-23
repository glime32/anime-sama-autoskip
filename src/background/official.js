// Musiques officielles des openings et endings d'une saison : l'oreille les reconnaît dès le premier épisode, sans
// base ni épisode voisin. Téléchargées une fois (3 à 4 Mo chacune) par la page cachée, gardées en empreintes.
import { get } from '../listen/store.js';
import { coversEpisode } from '../timestamps/themes.js';

const memory = new Map();
const asked = new Map();
const AGAIN_MS = 10 * 60000;

// null : liste pas encore connue. absent : genres que la saison a, mais pas cet épisode (premier épisode, final…).
export async function officialFor(malId, episode) {
  if (!malId) return null;
  const key = `${malId}:${episode}`;
  if (memory.has(key)) return memory.get(key);
  const saved = await get('themes', `mal:${malId}`);
  if (!saved?.list) return null;
  const list = saved.list.filter((t) => coversEpisode(t.episodes, episode));
  const urls = [...new Set(list.map((t) => t.url))];
  const prints = [];
  let missing = 0;
  for (const url of urls) {
    const { kind, slug } = list.find((t) => t.url === url);
    const theme = await get('themes', url);
    if (!theme?.prints) missing++;
    else for (const p of theme.prints) prints.push({ kind, slug: p.fast ? `${slug} ×1,04` : slug, ...p });
  }
  const has = (l, kind) => l.some((t) => t.kind === kind);
  const result = {
    prints, ready: missing === 0,
    kinds: [...new Set(prints.map((p) => p.kind))],
    absent: ['op', 'ed'].filter((k) => has(saved.list, k) && !has(list, k))
  };
  if (result.ready) {
    memory.set(key, result);
    if (memory.size > 12) memory.delete(memory.keys().next().value);
  }
  return result;
}

// Une seule demande par épisode ; en cas d'échec (site muet), pas avant dix minutes
export function mayAsk(malId, episode) {
  const key = `${malId}:${episode}`;
  if (!malId || Date.now() - (asked.get(key) || -Infinity) < AGAIN_MS) return false;
  asked.set(key, Date.now());
  return true;
}
