export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  // Mode per segment: 'auto' | 'button' | 'off'
  skipOpening: 'auto',
  skipEnding: 'auto',
  skipRecap: 'auto',
  skipIntermission: 'auto',
  skipSiteIntro: true,
  protectPostCredits: true,
  autoNextEpisode: true,
  autoNextSeason: true,
  preloadNextEpisode: true,
  preloadLeadSeconds: 45,
  preloadPostOpening: true,
  preserveVolume: true,
  preserveQuality: true,
  preservePlayer: true,
  preserveFullscreen: true,
  audioRecapDetection: true,
  audioThemeDetection: true,
  // Écoute d'avance des épisodes voisins, en 360p (environ 100 Mo par épisode) : 'auto', true ou false, voir network.js.
  // Éteinte le 23/12 : son portable chauffait. À remettre sur 'auto' quand ce sera mesuré chez lui.
  preListen: false,
  // Saisons d'autres animes mesurées sur un autre PC (src/data/autres, tests/banc/autres.mjs). Éteint : attend son choix.
  measuredOthers: false,
  // Canon, filler… à côté des langues
  showEpisodeKind: true,
  // Passages en couleur sur la barre du lecteur
  showBands: true,
  showUndoToast: true,
  undoDurationSeconds: 5,
  // Catalog scope: true = MHA first-class + curated classics + auto-resolve other animes
  enableOtherAnimes: true,
  // Fine safety margins (seconds)
  openingStartMargin: 0.15,
  openingEndMargin: 0.15,
  endingStartMargin: 0.25,
  debugLogs: false
});

export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'as_settings_v1',
  PLAYER_PREFS: 'as_player_prefs_v1',
  TIMESTAMP_CACHE: 'as_ts_cache_v4',
  SEASON_OFFSETS: 'as_season_offsets_v1',
  CATALOG_DYNAMIC: 'as_catalog_dyn_v2',
  SESSION_STATE: 'as_session_state_v1'
});

export const MSG = Object.freeze({
  // Extension runtime messages (content <-> service worker <-> popup)
  GET_SETTINGS: 'AS_GET_SETTINGS',
  SAVE_SETTINGS: 'AS_SAVE_SETTINGS',
  GET_PLAYER_PREFS: 'AS_GET_PLAYER_PREFS',
  SAVE_PLAYER_PREFS: 'AS_SAVE_PLAYER_PREFS',
  FETCH_TIMESTAMPS: 'AS_FETCH_TIMESTAMPS',
  EPISODE_KIND: 'AS_EPISODE_KIND',
  PREFETCH_SEASON: 'AS_PREFETCH_SEASON',
  GET_SEASON_CACHE_STATS: 'AS_GET_SEASON_CACHE_STATS',
  NOTE_AUDIO: 'AS_NOTE_AUDIO',
  PREPARE: 'AS_PREPARE',
  HOLD: 'AS_HOLD',
  PROBE: 'AS_PROBE',
  WATCHED: 'AS_WATCHED',
  WRONG: 'AS_WRONG',
  LISTENED: 'AS_LISTENED',
  DECIDED: 'AS_DECIDED',
  FLUSH_LOG: 'AS_FLUSH_LOG',
  GET_SEASON_OFFSET: 'AS_GET_SEASON_OFFSET',
  SAVE_SEASON_OFFSET: 'AS_SAVE_SEASON_OFFSET',
  GET_TAB_STATUS: 'AS_GET_TAB_STATUS',
  UPDATE_TAB_STATUS: 'AS_UPDATE_TAB_STATUS',
  PING_TAB_STATUS: 'AS_PING_TAB_STATUS',
  // Un lecteur : « ma page a-t-elle le bon script ? »
  PLAYER_HERE: 'AS_PLAYER_HERE',
  TRIGGER_ACTION: 'AS_TRIGGER_ACTION',
  CLEAR_CACHE: 'AS_CLEAR_CACHE'
});

export const SANITY = Object.freeze({
  OP_MIN_DURATION: 55,
  OP_MAX_DURATION: 175,
  OP_MAX_START_RATIO: 0.65,
  ED_MIN_DURATION: 50,
  ED_MAX_DURATION: 135,
  ED_MIN_START_RATIO: 0.65,
  RECAP_MIN_DURATION: 8,
  RECAP_MAX_DURATION: 260,
  RECAP_MAX_START: 20,
  // Remaining seconds after ED that indicates a post-credits scene (normal MHA preview is ~29-32s)
  POST_CREDITS_MIN_REMAINING: 40,
  STANDARD_PREVIEW_DURATION: 30,
  // Max gap between end of recap and start of OP to merge into one seamless jump
  RECAP_OP_MERGE_GAP: 3.5
});

export const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days local persistence
export const MAX_TIMESTAMP_CACHE_ENTRIES = 800;
