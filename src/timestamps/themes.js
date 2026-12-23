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

// Certains épisodes sont en version 25 images/s : tout y va 4,27 % plus vite, musique comprise (Hunter x Hunter)
export const FAST = 25 / 23.976;
export function sped(pcm) {
  const out = new Float32Array(Math.floor(pcm.length / FAST) - 1);
  for (let i = 0; i < out.length; i++) {
    const x = i * FAST;
    const k = Math.floor(x);
    out[i] = pcm[k] + (pcm[k + 1] - pcm[k]) * (x - k);
  }
  return out;
}

// Les empreintes d'une musique : telle quelle, accélérée à la même hauteur (Hunter x Hunter), et accélérée plus aiguë.
// Certains fichiers ont une seconde de vide de chaque côté des 90 s : pad.
export function printsOf(pcm, { FP_RATE, FP_HOP, fingerprint }) {
  const duration = pcm.length / FP_RATE;
  const pad = duration > 91 && duration < 94 ? (duration - 90) / 2 : 0;
  const fast = { duration: duration / FAST, pad: pad / FAST, fast: true };
  return [
    { words: fingerprint(pcm), duration, pad },
    { words: fingerprint(pcm, FP_HOP * FAST), ...fast },
    { words: fingerprint(sped(pcm)), ...fast }
  ];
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
