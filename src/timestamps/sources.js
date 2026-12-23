const ANIME_SKIP_CLIENT_ID = 'ZGfO0sMF3eCwLYf8yMSCJjlynwNGRXWE';
const FETCH_TIMEOUT_MS = 5000;

// undefined = le service n'a pas répondu (à redemander) ; null = il n'a rien pour cet épisode
async function fetchJsonWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal });
    if (resp.status === 404) return null;
    if (!resp.ok) return undefined;
    return await resp.json();
  } catch {
    return undefined;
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
  if (data === undefined) return undefined;
  if (!data?.found || !Array.isArray(data.results)) return null;
  return data.results;
}

const SHOW_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const showKey = (showId) => `as_show:${showId}`;
const animeSkipShowCache = new Map();

export async function clearAnimeSkipShowCache() {
  animeSkipShowCache.clear();
  const { as_shows = [] } = await chrome.storage.local.get('as_shows');
  await chrome.storage.local.remove(['as_shows', ...as_shows]);
}

/**
 * Tous les épisodes d'une série sur Anime-Skip, gardés sur le disque 7 jours :
 * le service met de 0,2 à 20 s à répondre.
 */
export function fetchAnimeSkipShow(showId) {
  if (!showId) return Promise.resolve(null);
  if (!animeSkipShowCache.has(showId)) {
    const pending = readOrFetchShow(showId);
    animeSkipShowCache.set(showId, pending);
    pending.then((episodes) => { if (!episodes) animeSkipShowCache.delete(showId); });
  }
  return animeSkipShowCache.get(showId);
}

async function readOrFetchShow(showId) {
  const key = showKey(showId);
  const saved = (await chrome.storage.local.get(key))[key];
  if (saved && Date.now() - saved.at < SHOW_TTL_MS) return saved.episodes;
  const episodes = await downloadShow(showId);
  if (!episodes) return saved?.episodes;
  const { as_shows = [] } = await chrome.storage.local.get('as_shows');
  const shows = [key, ...as_shows.filter((k) => k !== key)];
  if (shows.length > 12) await chrome.storage.local.remove(shows.splice(12));
  await chrome.storage.local.set({ as_shows: shows, [key]: { at: Date.now(), episodes } });
  return episodes;
}

async function downloadShow(showId) {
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
    28000
  );

  const episodes = data?.data?.findEpisodesByShowId;
  return Array.isArray(episodes) ? episodes : undefined;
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
    // Une fiche dont le numéro absolu dit un autre épisode n'est pas la nôtre (S2E4, absolu 17, recevait « S2 n° 17 »)
    if (absStr && ep.absoluteNumber != null && String(ep.absoluteNumber).trim() !== '' && String(ep.absoluteNumber) !== absStr) continue;

    let score = 0;
    const epSeasonNull = ep.season == null || String(ep.season).trim() === '';
    const matchSeason = !epSeasonNull && sStr && String(ep.season) === sStr;
    const matchNum = eStr && ep.number != null && String(ep.number) === eStr;
    const matchAbs = absStr && ep.absoluteNumber != null && String(ep.absoluteNumber) === absStr;
    const matchNumAsAbs = absStr && ep.number != null && String(ep.number) === absStr;

    if (matchSeason && matchNum && matchAbs) {
      score = 1000 + tsCount;
    } else if (matchSeason && matchNumAsAbs) {
      // Handles seasons where Anime-Skip stores absolute episode in `number` (e.g. MHA S7E139, S8E161)
      score = 900 + tsCount;
    } else if (matchAbs && (epSeasonNull || matchSeason)) {
      score = 850 + tsCount;
    } else if (epSeasonNull && matchNumAsAbs) {
      // Handles shows where Anime-Skip omits `season` & `absoluteNumber` and puts absolute ep in `number` (One Piece, HxH, AoT, Demon Slayer)
      score = 780 + tsCount;
    } else if (matchSeason && matchNum) {
      score = 700 + tsCount;
    } else if (epSeasonNull && matchNum && (season === 1 || !absStr)) {
      // Handles season 1 or continuous shows where `season` is null and `number` matches episode directly
      score = 650 + tsCount;
    } else if (matchAbs) {
      // Catches typo'd season strings on Anime-Skip (e.g. MHA S3E10 labeled season="310", absoluteNumber="48")
      score = 550 + tsCount;
    } else if (matchNumAsAbs && Number(absStr) > 30) {
      // High absolute episode number in `number` even with mismatched/arc season tag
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

const MEDIA_FIELDS = 'idMal format status episodes popularity seasonYear title { romaji english }';
const SERIES = ['TV', 'TV_SHORT', 'ONA'];

async function askAniList(query, variables) {
  const answer = await fetchJsonWithTimeout(
    'https://graphql.anilist.co',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) },
    5000
  );
  return answer?.data || null;
}

// ONA compris : les séries sorties directement en streaming (Sakamoto Days) ne sont pas « TV »
async function queryAniList(search) {
  const data = await askAniList(
    `query($s: String) { Page(perPage: 10) { media(search: $s, type: ANIME, format_in: [${SERIES}]) { ${MEDIA_FIELDS} } } }`,
    { s: search }
  );
  return data?.Page?.media || [];
}

async function sequelOf(idMal) {
  const data = await askAniList(
    `query($id: Int) { Media(idMal: $id, type: ANIME) { relations { edges { relationType node { type ${MEDIA_FIELDS} } } } } }`,
    { id: idMal }
  );
  return (data?.Media?.relations?.edges || [])
    .filter((e) => e.relationType === 'SEQUEL' && e.node.type === 'ANIME' && SERIES.includes(e.node.format) && e.node.idMal && e.node.episodes && e.node.status !== 'NOT_YET_RELEASED')
    .map((e) => e.node)[0] || null;
}

// Une saison du site en couvre parfois deux chez MyAnimeList (Sakamoto Days : 11 + 11). total : épisodes affichés par le site.
export async function splitSeason(first, total, next = sequelOf) {
  if (!first?.idMal || !first.episodes || !total || total < first.episodes + 3) return null;
  const parts = [{ malId: first.idMal, from: 1, to: first.episodes }];
  let m = first;
  while (parts.length < 4) {
    const { to } = parts[parts.length - 1];
    m = total >= to + 3 ? await next(m.idMal) : null;
    // Deux épisodes de marge pour les spéciaux ; au-delà, cette suite est une autre saison du site
    if (!m || to + m.episodes > total + 2) break;
    parts.push({ malId: m.idMal, from: to + 1, to: to + m.episodes });
  }
  return parts.length > 1 ? parts : null;
}

const SEQUEL_TITLE = /\b(2nd|3rd|[4-9]th|second|third|final) season\b|\bseason [2-9]\b|\b(part|cour) [2-9]\b| [2-9]$| i{2,3}$/;

export function pickBestAniListCandidate(mediaList, targetTitle, minEpisode = 1, total = 0) {
  if (!Array.isArray(mediaList) || mediaList.length === 0) return null;
  const normTarget = (targetTitle || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  let best = null;
  let bestScore = -Infinity;

  for (const m of mediaList) {
    if (!m?.idMal || m.status === 'NOT_YET_RELEASED') continue;
    let score = Math.log10((m.popularity || 1) + 1) * 120;
    // Le nombre d'épisodes affiché par le site est le meilleur juge (Hunter x Hunter : 148, pas 62)
    if (total && m.episodes) score += Math.abs(m.episodes - total) <= 1 ? 700 : 0;
    // Strongly prefer entries whose episode count actually covers the current episode (fixes HxH 2011 vs 1999!)
    if (m.episodes == null || m.episodes >= minEpisode) {
      score += 2000;
    } else if (minEpisode > 1) {
      score -= 1000;
    }
    const rom = (m.title?.romaji || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const eng = (m.title?.english || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (rom === normTarget || eng === normTarget) score += 400;
    else if (rom.includes(normTarget) || eng.includes(normTarget)) score += 150;
    if (!SEQUEL_TITLE.test(normTarget) && (SEQUEL_TITLE.test(rom) || SEQUEL_TITLE.test(eng))) score -= 500;

    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

/**
 * Search Anime-Skip GraphQL for the best matching TV show ID (preferring highest episodeCount, excluding movies/OVAs).
 */
export async function searchAnimeSkipShowId(title, season = 1) {
  if (!title) return null;
  const runSearch = async (q) => {
    const gql = await fetchJsonWithTimeout(
      'https://api.anime-skip.com/graphql',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Client-ID': ANIME_SKIP_CLIENT_ID
        },
        body: JSON.stringify({
          query: 'query($search: String!) { searchShows(search: $search, limit: 8) { id name episodeCount } }',
          variables: { search: q }
        })
      },
      5000
    );
    return Array.isArray(gql?.data?.searchShows) ? gql.data.searchShows : [];
  };

  const isMovieLike = (name) => /\b(movie|film|ova|oav|special|recap|dubs?|episode of)\b/i.test(name || '');
  const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const normTitle = norm(title);

  const pickBest = (shows) => {
    const tvShows = shows.filter((s) => s?.id && !isMovieLike(s.name));
    const pool = tvShows.length > 0 ? tvShows : shows.filter((s) => s?.id);
    if (pool.length === 0) return null;
    pool.sort((a, b) => {
      const aExact = norm(a.name) === normTitle ? 1 : 0;
      const bExact = norm(b.name) === normTitle ? 1 : 0;
      const aScore = (a.episodeCount || 0) * 10 + aExact * 25;
      const bScore = (b.episodeCount || 0) * 10 + bExact * 25;
      return bScore - aScore;
    });
    return pool[0];
  };

  const mainShows = await runSearch(title);
  const bestMain = pickBest(mainShows);

  // If season > 1 and the main show looks like it only holds ~1 season (<= 26 eps), also check "Title Season N"
  if (season > 1 && (!bestMain || (bestMain.episodeCount || 0) <= 30)) {
    const sShows = await runSearch(`${title} Season ${season}`);
    const bestSeason = pickBest(sShows);
    if (bestSeason && (bestSeason.episodeCount || 0) >= 4) {
      return bestSeason.id;
    }
  }

  return bestMain?.id || null;
}

/**
 * Dynamic ID resolver for non-curated animes on Anime-Sama.
 * Uses AniList GraphQL (ranked by episode count + popularity, with base-title fallback for arc-split
 * long-running anime like One Piece / Bleach / Naruto / HxH) + Yuna Relations (MAL -> IMDB) + Anime-Skip + Jikan fallback.
 */
export async function resolveDynamicAnimeIds(title, season = 1, partNumber = null, targetEpisode = 1, total = 0) {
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
  }
  // Always include base title as final fallback (handles One Piece S11, Bleach S17, Naruto S5, etc.!)
  if (!queries.includes(title)) {
    queries.push(title);
  }

  let malId = null;
  let malParts = null;
  let matchedByBaseFallback = false;
  let prevPartEpisodes = 0;

  // 1. AniList GraphQL primary lookup
  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    const media = await queryAniList(q);
    const picked = pickBestAniListCandidate(media, q, targetEpisode, total);
    if (picked?.idMal) {
      // If we queried "Title Season N" (season > 1), reject if AniList returned Season 1 with low ep count when base title is long-running
      malId = picked.idMal;
      if (!partNumber) malParts = await splitSeason(picked, total);
      matchedByBaseFallback = season > 1 && q === title;
      break;
    }
  }

  // If multi-part (e.g. Part 2), estimate IMDB episode offset from Part 1 episode count
  if (partNumber && partNumber > 1) {
    const p1Query = season > 1 ? `${title} Season ${season}` : title;
    const p1Media = await queryAniList(p1Query);
    const p1Picked = pickBestAniListCandidate(p1Media, p1Query, 1);
    if (p1Picked?.episodes && p1Picked.idMal !== malId) {
      prevPartEpisodes = p1Picked.episodes;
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
  const [rel, animeSkipShowId] = await Promise.all([
    malId
      ? fetchJsonWithTimeout(`https://relations.yuna.moe/api/v2/ids?source=myanimelist&id=${malId}`)
      : Promise.resolve(null),
    searchAnimeSkipShowId(title, season)
  ]);

  const imdbId = rel?.imdb || null;

  return {
    malId,
    malParts,
    imdbId,
    animeSkipShowId,
    // For continuous long-running shows that fell back to base title on saisonN, IMDB uses Season 1 + absolute episode
    imdbSeason: matchedByBaseFallback ? 1 : season,
    imdbEpisodeOffset: prevPartEpisodes
  };
}
