import { findCatalogEntry } from './registry.js';

/**
 * Parse an Anime-Sama URL pathname such as:
 *   /catalogue/my-hero-academia/saison2/vostfr/
 *   /catalogue/shingeki-no-kyojin/saison4-2/vostfr/
 *   /catalogue/jujutsu-kaisen/saison2/vf/
 *   /catalogue/my-hero-academia/film/vostfr/
 */
export function parseAnimeSamaPath(pathname) {
  if (!pathname || typeof pathname !== 'string') return null;
  const clean = pathname.replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  const catIdx = parts.indexOf('catalogue');
  if (catIdx === -1 || parts.length < catIdx + 4) return null;

  const slug = parts[catIdx + 1].toLowerCase();
  const section = parts[catIdx + 2].toLowerCase();
  const lang = parts[catIdx + 3].toLowerCase();

  let season = null;
  let mediaType = 'tv';
  let partNumber = null;

  const seasonMatch = section.match(/^saison(\d+)(?:[-_](?:part|partie)?(\d+))?$/);
  if (seasonMatch) {
    season = parseInt(seasonMatch[1], 10);
    if (seasonMatch[2]) partNumber = parseInt(seasonMatch[2], 10);
  } else if (/^films?\d*$/.test(section)) {
    mediaType = 'movie';
  } else if (/^oav\d*$/.test(section)) {
    mediaType = 'ova';
  } else if (/^hs\d*$/.test(section) || /^saison\d+hs$/.test(section)) {
    mediaType = 'special';
    const m = section.match(/(\d+)/);
    if (m) season = parseInt(m[1], 10);
  } else {
    const looseSeason = section.match(/(\d+)/);
    if (looseSeason) season = parseInt(looseSeason[1], 10);
    mediaType = season !== null ? 'tv' : 'other';
  }

  return {
    slug,
    section,
    lang,
    season,
    partNumber,
    mediaType
  };
}

/**
 * Parse episode label from Anime-Sama select option text (e.g. "Episode 10", "Episode 13.5")
 */
export function parseEpisodeNumber(optionText, fallbackIndex = 0) {
  if (typeof optionText === 'string') {
    const trimmed = optionText.trim();
    const m = trimmed.match(/episode\s+(\d+(?:[.,]\d+)?)/i);
    if (m) {
      const val = parseFloat(m[1].replace(',', '.'));
      if (Number.isFinite(val)) return val;
    }
    const bare = trimmed.match(/^(\d+(?:[.,]\d+)?)$/);
    if (bare) {
      const val = parseFloat(bare[1].replace(',', '.'));
      if (Number.isFinite(val)) return val;
    }
  }
  return fallbackIndex + 1;
}

/**
 * Resolve full metadata descriptor for an Anime-Sama episode.
 * Supports composite multi-part season keys (e.g., "4-2") with separate MAL & IMDB offsets.
 */
export function resolveEpisodeDescriptor({ pathname, title, episodeIndex = 0, episodeLabel = '' }) {
  const parsed = parseAnimeSamaPath(pathname);
  if (!parsed) return null;

  const episode = parseEpisodeNumber(episodeLabel, episodeIndex);
  const isWholeEpisode = Number.isInteger(episode);
  const catalogEntry = findCatalogEntry(parsed.slug);

  if (catalogEntry) {
    const compositeKey = parsed.season && parsed.partNumber ? `${parsed.season}-${parsed.partNumber}` : null;
    const seasonKey = parsed.season ? String(parsed.season) : null;
    const seasonInfo =
      (compositeKey && catalogEntry.seasons[compositeKey]) ||
      (seasonKey && catalogEntry.seasons[seasonKey]) ||
      null;

    const overrideKey = parsed.season && isWholeEpisode ? `${compositeKey || seasonKey}:${episode}` : null;
    const imdbSeason = seasonInfo?.imdbSeason ?? parsed.season;
    const imdbEpisode =
      isWholeEpisode && Number.isFinite(seasonInfo?.imdbEpisodeOffset)
        ? episode + seasonInfo.imdbEpisodeOffset
        : episode;

    return {
      supported: true,
      curated: true,
      animeId: catalogEntry.id,
      slug: parsed.slug,
      title: catalogEntry.title,
      mediaType: parsed.mediaType,
      season: parsed.season,
      partNumber: parsed.partNumber,
      episode,
      episodeIndex,
      episodeLabel: episodeLabel || `Episode ${episode}`,
      isWholeEpisode,
      lang: parsed.lang,
      malId: seasonInfo ? seasonInfo.malId : null,
      malEpisode: episode,
      imdbId: catalogEntry.imdbId || null,
      imdbSeason,
      imdbEpisode,
      tmdbId: catalogEntry.tmdbId || null,
      animeSkipShowId: catalogEntry.animeSkipShowId || null,
      absoluteEpisode: seasonInfo && isWholeEpisode ? (seasonInfo.absoluteOffset || 0) + episode : null,
      standardEpisodeLength: catalogEntry.standardEpisodeLength || 1430,
      standardPreviewLength: catalogEntry.standardPreviewLength || 30,
      override: overrideKey && catalogEntry.overrides ? catalogEntry.overrides[overrideKey] || null : null
    };
  }

  // For continuous long-running shows split into arcs on Anime-Sama (e.g. One Piece / Naruto / HxH),
  // episode numbers > 40 or on season 1 are already absolute episode numbers.
  const inferredAbsolute = isWholeEpisode && (parsed.season === 1 || episode > 40) ? episode : null;

  return {
    supported: parsed.mediaType === 'tv' && parsed.season !== null,
    curated: false,
    animeId: parsed.slug,
    slug: parsed.slug,
    title: title || parsed.slug.replace(/-/g, ' '),
    mediaType: parsed.mediaType,
    season: parsed.season,
    partNumber: parsed.partNumber,
    episode,
    episodeIndex,
    episodeLabel: episodeLabel || `Episode ${episode}`,
    isWholeEpisode,
    lang: parsed.lang,
    malId: null,
    malEpisode: episode,
    imdbId: null,
    imdbSeason: parsed.season,
    imdbEpisode: episode,
    tmdbId: null,
    animeSkipShowId: null,
    absoluteEpisode: inferredAbsolute,
    standardEpisodeLength: 1430,
    // Never assume a fixed preview duration for uncurated anime (protects post-credits scenes that run to the end!)
    standardPreviewLength: null,
    override: null
  };
}
