// Les génériques officiels d'une saison (AnimeThemes, par identifiant MyAnimeList), avec les épisodes concernés.
const API = 'https://graphql.animethemes.moe/';
const QUERY = `query($id: [Int!]) {
  findAnimeByExternalSite(site: MAL, id: $id) {
    animethemes { type slug animethemeentries { version episodes videos { nodes { overlap audio { link } } } } }
  }
}`;

// « 1-13 », « 14- », « 1, 3-5 » ; vide = toute la saison
export function coversEpisode(ranges, episode) {
  if (!ranges || !/\d/.test(ranges)) return true;
  return ranges.split(',').some((part) => {
    const m = part.match(/(\d+)\s*(-)?\s*(\d+)?/);
    if (!m) return false;
    const from = Number(m[1]);
    const to = m[3] ? Number(m[3]) : m[2] ? Infinity : from;
    return episode >= from && episode <= to;
  });
}

// undefined = pas de réponse, à redemander
export async function fetchThemeList(malId, headers = {}) {
  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify({ query: QUERY, variables: { id: [malId] } }),
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) return undefined;
    const anime = (await r.json())?.data?.findAnimeByExternalSite;
    if (!Array.isArray(anime)) return undefined;
    const list = [];
    for (const t of anime.flatMap((a) => a.animethemes || [])) {
      if (t.type !== 'OP' && t.type !== 'ED') continue;
      for (const e of t.animethemeentries) {
        const audio = e.videos.nodes.find((v) => v.audio?.link)?.audio.link;
        if (audio) list.push({ kind: t.type.toLowerCase(), slug: `${t.slug}v${e.version || 1}`, episodes: e.episodes || '', url: audio });
      }
    }
    return list;
  } catch {
    return undefined;
  }
}
