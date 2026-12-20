const ANIME_SKIP_CLIENT_ID = 'ZGfO0sMF3eCwLYf8yMSCJjlynwNGRXWE';
const FETCH_TIMEOUT_MS = 5000;

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * IntroDB (https://api.introdb.app/segments?imdb_id=...&season=...&episode=...)
 */
export async function fetchIntroDb(imdbId, season, episode) {
  if (!imdbId || !season || !Number.isInteger(episode)) return null;
  const url = `https://api.introdb.app/segments?imdb_id=${encodeURIComponent(imdbId)}&season=${season}&episode=${episode}`;
  return fetchJsonWithTimeout(url);
}

/**
 * AniSkip v2 (https://api.aniskip.com/v2/skip-times/{malId}/{ep})
 */
export async function fetchAniSkip(malId, episode) {
  if (!malId || !Number.isInteger(episode)) return null;
  const url =
    `https://api.aniskip.com/v2/skip-times/${malId}/${episode}` +
    '?types[]=op&types[]=ed&types[]=mixed-op&types[]=mixed-ed&types[]=recap&episodeLength=0';
  const data = await fetchJsonWithTimeout(url);
  if (!data || !data.found || !Array.isArray(data.results)) return null;
  return data.results;
}

const animeSkipShowCache = new Map();

/**
 * Fetch all episodes & chapter timelines for a show from Anime-Skip GraphQL (cached per showId).
 */
export async function fetchAnimeSkipShow(showId) {
  if (!showId) return null;
  if (animeSkipShowCache.has(showId)) {
    return animeSkipShowCache.get(showId);
  }

  const query = `
    query($showId: ID!) {
      findEpisodesByShowId(showId: $showId) {
        id
        season
        number
        absoluteNumber
        baseDuration
        timestamps {
          at
          type {
            name
          }
        }
      }
    }
  `;

  const data = await fetchJsonWithTimeout(
    'https://api.anime-skip.com/graphql',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Client-ID': ANIME_SKIP_CLIENT_ID
      },
      body: JSON.stringify({ query, variables: { showId } })
    },
    6500
  );

  const episodes = data?.data?.findEpisodesByShowId;
  if (!Array.isArray(episodes)) return null;

  animeSkipShowCache.set(showId, episodes);
  return episodes;
}

export function selectAnimeSkipEpisode(episodes, { season, episode, absoluteEpisode }) {
  if (!Array.isArray(episodes) || episodes.length === 0) return null;

  const sStr = season != null ? String(season) : null;
  const eStr = episode != null ? String(episode) : null;
  const absStr = absoluteEpisode != null ? String(absoluteEpisode) : null;

  let best = null;
  let bestScore = -1;

  for (const ep of episodes) {
    const tsCount = Array.isArray(ep.timestamps) ? ep.timestamps.length : 0;
    if (tsCount === 0) continue;

    let score = 0;
    const matchSeason = sStr && String(ep.season) === sStr;
    const matchNum = eStr && String(ep.number) === eStr;
    const matchAbs = absStr && String(ep.absoluteNumber) === absStr;

    if (matchSeason && matchNum && matchAbs) {
      score = 1000 + tsCount;
    } else if (matchAbs && (!ep.season || matchSeason)) {
      score = 800 + tsCount;
    } else if (matchSeason && matchNum) {
      score = 600 + tsCount;
    } else if (matchAbs) {
      // Catches typo'd season strings on Anime-Skip (e.g. MHA S3E10 labeled season="310", absoluteNumber="48")
      score = 500 + tsCount;
    } else {
      continue;
    }

    if (score > bestScore) {
      bestScore = score;
      best = ep;
    }
  }

  return best;
}

async function queryAniList(search) {
  const data = await fetchJsonWithTimeout(
    'https://graphql.anilist.co',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `
          query($s: String) {
            Page(perPage: 5) {
              media(search: $s, type: ANIME, format: TV) {
                id
                idMal
                episodes
                seasonYear
                title { romaji english }
              }
            }
          }
        `,
        variables: { s: search }
      })
    },
    5000
  );
  return data?.data?.Page?.media || [];
}

/**
 * Dynamic ID resolver for non-curated animes on Anime-Sama.
 * Uses AniList GraphQL (primary, fast & handles multi-part seasons like "Season 4 Part 2")
 * + Yuna Relations (MAL -> IMDB) + Anime-Skip search + Jikan fallback.
 */
export async function resolveDynamicAnimeIds(title, season = 1, partNumber = null) {
  if (!title) return null;

  const queries = [];
  if (season > 1 && partNumber && partNumber > 1) {
    queries.push(`${title} Season ${season} Part ${partNumber}`);
    queries.push(`${title} Part ${partNumber}`);
  } else if (season > 1) {
    queries.push(`${title} Season ${season}`);
    queries.push(`${title} ${season}`);
  } else if (partNumber && partNumber > 1) {
    queries.push(`${title} Part ${partNumber}`);
  } else {
    queries.push(title);
  }

  let malId = null;
  let prevPartEpisodes = 0;

  // 1. AniList GraphQL primary lookup
  for (const q of queries) {
    const media = await queryAniList(q);
    if (media.length > 0 && media[0]?.idMal) {
      malId = media[0].idMal;
      break;
    }
  }

  // If multi-part (e.g. Part 2), estimate IMDB episode offset from Part 1 episode count
  if (partNumber && partNumber > 1) {
    const p1Query = season > 1 ? `${title} Season ${season}` : title;
    const p1Media = await queryAniList(p1Query);
    if (p1Media[0]?.episodes && p1Media[0].idMal !== malId) {
      prevPartEpisodes = p1Media[0].episodes;
    }
  }

  // 2. Jikan fallback if AniList missed
  if (!malId) {
    const jikan = await fetchJsonWithTimeout(
      `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(queries[0])}&type=tv&limit=5`
    );
    malId = jikan?.data?.[0]?.mal_id || null;
  }

  // 3. Yuna Relations (MAL -> IMDB ID) + Anime-Skip Show ID in parallel
  const [rel, gql] = await Promise.all([
    malId
      ? fetchJsonWithTimeout(`https://relations.yuna.moe/api/v2/ids?source=myanimelist&id=${malId}`)
      : Promise.resolve(null),
    fetchJsonWithTimeout(
      'https://api.anime-skip.com/graphql',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Client-ID': ANIME_SKIP_CLIENT_ID
        },
        body: JSON.stringify({
          query: 'query($search: String!) { searchShows(search: $search, limit: 5) { id name } }',
          variables: { search: title }
        })
      },
      5000
    )
  ]);

  const imdbId = rel?.imdb || null;
  let animeSkipShowId = null;
  const shows = gql?.data?.searchShows;
  if (Array.isArray(shows) && shows.length > 0) {
    const normTitle = title.toLowerCase().trim();
    const exact = shows.find((s) => (s.name || '').toLowerCase().trim() === normTitle);
    animeSkipShowId = (exact || shows[0]).id || null;
  }

  return {
    malId,
    imdbId,
    animeSkipShowId,
    imdbSeason: season,
    imdbEpisodeOffset: prevPartEpisodes
  };
}
