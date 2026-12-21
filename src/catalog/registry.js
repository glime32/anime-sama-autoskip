/**
 * Extensible Anime Catalog Registry.
 * My Hero Academia (all 8 seasons) is verified and prioritized first-class.
 * Additional verified multi-season / multi-part profiles ensure exact MAL + IMDB alignment.
 * Any unlisted anime is resolved dynamically via AniList GraphQL + Yuna Relations + Anime-Skip.
 */
export const ANIME_CATALOG = Object.freeze({
  'my-hero-academia': {
    id: 'my-hero-academia',
    title: 'My Hero Academia',
    aliases: ['boku-no-hero-academia', 'mha', 'bnha'],
    imdbId: 'tt5626028',
    tmdbId: 65930,
    animeSkipShowId: 'b3d0e302-9f06-492a-bc3f-7b72f623a472',
    standardEpisodeLength: 1430,
    standardPreviewLength: 30,
    seasons: {
      '1': { malId: 31964, episodes: 13, absoluteOffset: 0 },
      '2': { malId: 33486, episodes: 25, absoluteOffset: 13 },
      '3': { malId: 36456, episodes: 25, absoluteOffset: 38 },
      '4': { malId: 38408, episodes: 25, absoluteOffset: 63 },
      '5': { malId: 41587, episodes: 25, absoluteOffset: 88 },
      '6': { malId: 49918, episodes: 25, absoluteOffset: 113 },
      '7': { malId: 54789, episodes: 21, absoluteOffset: 138 },
      '8': { malId: 60098, episodes: 12, absoluteOffset: 159 }
    },
    overrides: {
      '2:11': {
        // Anime-Skip S2E11 omitted the Transition start marker before 734.61s Canon (measured exact 8s eyecatch)
        intermissions: [{ start: 718.0, end: 726.0 }]
      },
      '2:13': {
        // Anime-Skip S2E13 omitted the Transition start marker before 836.56s Canon (measured exact 8s eyecatch)
        intermissions: [{ start: 819.8, end: 827.8 }]
      },
      '2:25': {
        preferAnimeSkipCredits: true,
        hasPostCredits: true
      }
    }
  },

  'jujutsu-kaisen': {
    id: 'jujutsu-kaisen',
    title: 'Jujutsu Kaisen',
    aliases: ['jjk'],
    imdbId: 'tt12343534',
    standardEpisodeLength: 1435,
    standardPreviewLength: 30,
    seasons: {
      '1': { malId: 40748, episodes: 24, absoluteOffset: 0 },
      '2': { malId: 51009, episodes: 23, absoluteOffset: 24 }
    }
  },

  'shingeki-no-kyojin': {
    id: 'shingeki-no-kyojin',
    title: 'Attack on Titan',
    aliases: ['attack-on-titan', 'lattaque-des-titans', 'snk', 'aot'],
    imdbId: 'tt2560140',
    standardEpisodeLength: 1435,
    standardPreviewLength: 15,
    seasons: {
      '1': { malId: 16498, episodes: 25, absoluteOffset: 0 },
      '2': { malId: 25777, episodes: 12, absoluteOffset: 25 },
      '3': { malId: 35760, episodes: 12, absoluteOffset: 37 },
      '3-2': { malId: 38524, episodes: 10, absoluteOffset: 49, imdbSeason: 3, imdbEpisodeOffset: 12 },
      '4': { malId: 40028, episodes: 16, absoluteOffset: 59 },
      '4-2': { malId: 48583, episodes: 12, absoluteOffset: 75, imdbSeason: 4, imdbEpisodeOffset: 16 }
    }
  },

  'kimetsu-no-yaiba': {
    id: 'kimetsu-no-yaiba',
    title: 'Demon Slayer',
    aliases: ['demon-slayer'],
    imdbId: 'tt9335498',
    standardEpisodeLength: 1435,
    standardPreviewLength: 30,
    seasons: {
      '1': { malId: 38000, episodes: 26, absoluteOffset: 0 },
      '2': { malId: 47778, episodes: 11, absoluteOffset: 26 },
      '3': { malId: 51019, episodes: 11, absoluteOffset: 37 },
      '4': { malId: 55701, episodes: 8, absoluteOffset: 48 }
    }
  },

  'solo-leveling': {
    id: 'solo-leveling',
    title: 'Solo Leveling',
    aliases: ['ore-dake-level-up-na-ken'],
    imdbId: 'tt21209876',
    standardEpisodeLength: 1425,
    standardPreviewLength: 15,
    seasons: {
      '1': { malId: 52299, episodes: 12, absoluteOffset: 0 },
      '2': { malId: 58567, episodes: 13, absoluteOffset: 12 }
    }
  },

  'frieren': {
    id: 'frieren',
    title: 'Frieren',
    aliases: ['sousou-no-frieren', 'frieren-beyond-journeys-end'],
    imdbId: 'tt22248376',
    standardEpisodeLength: 1440,
    standardPreviewLength: 15,
    seasons: {
      '1': { malId: 52991, episodes: 28, absoluteOffset: 0 }
    }
  },

  'chainsaw-man': {
    id: 'chainsaw-man',
    title: 'Chainsaw Man',
    aliases: ['csm'],
    imdbId: 'tt13616990',
    standardEpisodeLength: 1440,
    standardPreviewLength: 15,
    seasons: {
      '1': { malId: 44511, episodes: 12, absoluteOffset: 0 }
    }
  },

  'dandadan': {
    id: 'dandadan',
    title: 'DAN DA DAN',
    aliases: ['dan-da-dan'],
    imdbId: 'tt30217403',
    standardEpisodeLength: 1435,
    standardPreviewLength: 15,
    seasons: {
      '1': { malId: 57334, episodes: 12, absoluteOffset: 0 }
    }
  }
});

/**
 * Find a curated anime profile by Anime-Sama catalogue slug.
 */
export function findCatalogEntry(slug) {
  if (!slug) return null;
  const norm = slug.toLowerCase().trim();
  if (ANIME_CATALOG[norm]) return ANIME_CATALOG[norm];
  for (const entry of Object.values(ANIME_CATALOG)) {
    if (entry.aliases && entry.aliases.includes(norm)) {
      return entry;
    }
  }
  return null;
}
