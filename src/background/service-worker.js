import { MSG, STORAGE_KEYS } from '../shared/constants.js';
import {
  getSettings,
  saveSettings,
  getPlayerPrefs,
  savePlayerPrefs,
  getCachedTimestamps,
  setCachedTimestamps,
  clearTimestampCache,
  saveRecapFingerprint,
  getRecapFingerprint,
  saveThemeFingerprint,
  getThemeFingerprints,
  getSeasonOffset,
  saveSeasonOffset
} from '../shared/storage.js';
import { resolveEpisodeDescriptor } from '../catalog/resolver.js';
import {
  fetchIntroDb,
  fetchAniSkip,
  fetchAnimeSkipShow,
  selectAnimeSkipEpisode,
  resolveDynamicAnimeIds
} from '../timestamps/sources.js';
import { fuseTimestamps } from '../timestamps/fusion.js';
import { matchRecapAudio, matchThemeAudio } from '../timestamps/audio-matcher.js';

// Per-tab live status persisted in chrome.storage.session so MV3 service-worker sleep never wipes it
const SESSION_TAB_KEY = 'as_tab_status_map_v1';

async function readTabStatusMap() {
  try {
    if (chrome.storage?.session) {
      const res = await chrome.storage.session.get(SESSION_TAB_KEY);
      return res[SESSION_TAB_KEY] || {};
    }
  } catch {}
  return {};
}

async function writeTabStatusMap(map) {
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.set({ [SESSION_TAB_KEY]: map });
    }
  } catch {}
}

async function setTabStatus(tabId, status) {
  const map = await readTabStatusMap();
  map[String(tabId)] = { ...(status || {}), updatedAt: Date.now() };
  await writeTabStatusMap(map);
}

async function deleteTabStatus(tabId) {
  const map = await readTabStatusMap();
  if (map[String(tabId)]) {
    delete map[String(tabId)];
    await writeTabStatusMap(map);
  }
}

async function getTrackedTabIds() {
  const map = await readTabStatusMap();
  return Object.keys(map).map((k) => parseInt(k, 10)).filter((n) => Number.isFinite(n));
}

// In-flight timestamp fetches deduplicated by cache key
const inflightTimestamps = new Map();

chrome.tabs.onRemoved.addListener((tabId) => {
  deleteTabStatus(tabId);
});

function buildSeasonKey(descriptor) {
  if (!descriptor?.animeId) return null;
  const part = descriptor.partNumber ? `p${descriptor.partNumber}` : '';
  return `${descriptor.animeId}:s${descriptor.season || 0}${part}`;
}

async function getDynamicCatalogEntry(seasonKey) {
  const res = await chrome.storage.local.get(STORAGE_KEYS.CATALOG_DYNAMIC);
  const map = res[STORAGE_KEYS.CATALOG_DYNAMIC] || {};
  return map[seasonKey] || null;
}

async function setDynamicCatalogEntry(seasonKey, ids) {
  const res = await chrome.storage.local.get(STORAGE_KEYS.CATALOG_DYNAMIC);
  const map = res[STORAGE_KEYS.CATALOG_DYNAMIC] || {};
  map[seasonKey] = { ...ids, cachedAt: Date.now() };
  await chrome.storage.local.set({ [STORAGE_KEYS.CATALOG_DYNAMIC]: map });
}

async function fetchAndFuseForEpisode(payload) {
  const settings = await getSettings();
  const descriptor = resolveEpisodeDescriptor(payload);
  if (!descriptor) {
    return { ok: false, reason: 'unrecognized_page', descriptor: null, fused: null };
  }
  if (!descriptor.curated && !settings.enableOtherAnimes) {
    return { ok: false, reason: 'anime_disabled', descriptor, fused: null };
  }

  const seasonKey = buildSeasonKey(descriptor);
  descriptor.seasonKey = seasonKey;

  // Dynamic ID resolution for non-curated animes (AniList -> Yuna -> Anime-Skip -> Jikan fallback)
  if (!descriptor.curated && descriptor.supported && seasonKey) {
    let dyn = await getDynamicCatalogEntry(seasonKey);
    if (!dyn) {
      dyn = await resolveDynamicAnimeIds(descriptor.title, descriptor.season, descriptor.partNumber);
      if (dyn && (dyn.malId || dyn.imdbId || dyn.animeSkipShowId)) {
        await setDynamicCatalogEntry(seasonKey, dyn);
      }
    }
    if (dyn) {
      descriptor.malId = dyn.malId || null;
      descriptor.imdbId = dyn.imdbId || null;
      descriptor.animeSkipShowId = dyn.animeSkipShowId || null;
      if (Number.isFinite(dyn.imdbSeason)) descriptor.imdbSeason = dyn.imdbSeason;
      if (Number.isFinite(dyn.imdbEpisodeOffset)) {
        descriptor.imdbEpisode = descriptor.episode + dyn.imdbEpisodeOffset;
      }
    }
  }

  const rawKey = `${seasonKey || descriptor.animeId}:e${descriptor.episode}`;
  const actualDuration = Number.isFinite(payload.actualDuration) && payload.actualDuration > 300
    ? payload.actualDuration
    : null;

  let rawBundle = await getCachedTimestamps(rawKey);

  if (!rawBundle) {
    if (inflightTimestamps.has(rawKey)) {
      rawBundle = await inflightTimestamps.get(rawKey);
    } else {
      const fetchPromise = (async () => {
        const imdbSeason = descriptor.imdbSeason ?? descriptor.season;
        const imdbEpisode = descriptor.imdbEpisode ?? descriptor.episode;
        const malEpisode = descriptor.malEpisode ?? descriptor.episode;
        const [introDb, aniSkip, animeSkipEpisodes] = await Promise.all([
          fetchIntroDb(descriptor.imdbId, imdbSeason, imdbEpisode),
          fetchAniSkip(descriptor.malId, malEpisode),
          fetchAnimeSkipShow(descriptor.animeSkipShowId)
        ]);
        const animeSkipEpisode = selectAnimeSkipEpisode(animeSkipEpisodes, {
          season: imdbSeason,
          episode: imdbEpisode,
          absoluteEpisode: descriptor.absoluteEpisode
        });
        const bundle = { introDb, aniSkip, animeSkipEpisode };
        if (introDb || aniSkip || animeSkipEpisode) {
          await setCachedTimestamps(rawKey, bundle);
        }
        return bundle;
      })();

      inflightTimestamps.set(rawKey, fetchPromise);
      try {
        rawBundle = await fetchPromise;
      } finally {
        inflightTimestamps.delete(rawKey);
      }
    }
  }

  const [seasonOffsetSec, themeFps] = await Promise.all([
    getSeasonOffset(seasonKey),
    getThemeFingerprints(seasonKey)
  ]);

  const fused = fuseTimestamps({
    introDb: rawBundle?.introDb || null,
    aniSkip: rawBundle?.aniSkip || null,
    animeSkipEpisode: rawBundle?.animeSkipEpisode || null,
    actualDuration,
    descriptor,
    seasonOffsetSec
  });

  return {
    ok: true,
    descriptor,
    fused,
    seasonOffsetSec,
    hasThemeFp: {
      op: themeFps.op.length > 0,
      ed: themeFps.ed.length > 0
    }
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  (async () => {
    switch (msg.type) {
      case MSG.GET_SETTINGS: {
        const settings = await getSettings();
        sendResponse({ ok: true, settings });
        break;
      }

      case MSG.SAVE_SETTINGS: {
        const settings = await saveSettings(msg.settings || {});
        const tabIds = await getTrackedTabIds();
        for (const tabId of tabIds) {
          chrome.tabs.sendMessage(tabId, { type: MSG.SAVE_SETTINGS, settings }).catch(() => {});
        }
        sendResponse({ ok: true, settings });
        break;
      }

      case MSG.GET_PLAYER_PREFS: {
        const prefs = await getPlayerPrefs();
        sendResponse({ ok: true, prefs });
        break;
      }

      case MSG.SAVE_PLAYER_PREFS: {
        const prefs = await savePlayerPrefs(msg.prefs || {});
        sendResponse({ ok: true, prefs });
        break;
      }

      case MSG.FETCH_TIMESTAMPS: {
        const result = await fetchAndFuseForEpisode(msg.payload || {});
        sendResponse(result);
        break;
      }

      case MSG.SAVE_RECAP_FP: {
        const { key, fingerprint } = msg.payload || {};
        if (key && fingerprint) {
          await saveRecapFingerprint(key, fingerprint);
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false });
        }
        break;
      }

      case MSG.GET_RECAP_FP: {
        const fp = await getRecapFingerprint(msg.key);
        sendResponse({ ok: true, fingerprint: fp });
        break;
      }

      case MSG.MATCH_RECAP_FP: {
        const { prevKey, currHead, opStartSec } = msg.payload || {};
        const prevTail = prevKey ? await getRecapFingerprint(prevKey) : null;
        if (!prevTail) {
          sendResponse({ ok: true, match: null });
          break;
        }
        const match = matchRecapAudio(prevTail, currHead, {
          minWindowSec: 8.0,
          maxStartSec: 45.0
        });
        if (match && Number.isFinite(opStartSec) && match.estimatedRecapEndSec > opStartSec) {
          match.estimatedRecapEndSec = opStartSec;
        }
        sendResponse({ ok: true, match });
        break;
      }

      case MSG.MATCH_INTERMISSION_RECAP: {
        const { preTail, postHead, intermissionEndSec } = msg.payload || {};
        if (!preTail || !postHead || !Number.isFinite(intermissionEndSec)) {
          sendResponse({ ok: true, match: null });
          break;
        }
        const match = matchRecapAudio(preTail, postHead, {
          minWindowSec: 4.0,
          maxStartSec: intermissionEndSec + 3.5,
          minSpecCorr: 0.80,
          minDeltaCorr: 0.74
        });
        if (
          match &&
          match.estimatedRecapEndSec > intermissionEndSec + 2.0 &&
          match.estimatedRecapEndSec <= intermissionEndSec + 40.0
        ) {
          sendResponse({ ok: true, match });
        } else {
          sendResponse({ ok: true, match: null });
        }
        break;
      }

      case MSG.SAVE_THEME_FP: {
        const { seasonKey, kind, fingerprint } = msg.payload || {};
        if (seasonKey && kind && fingerprint) {
          await saveThemeFingerprint(seasonKey, kind, fingerprint);
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false });
        }
        break;
      }

      case MSG.GET_THEME_FPS: {
        const fps = await getThemeFingerprints(msg.seasonKey);
        sendResponse({ ok: true, fps });
        break;
      }

      case MSG.MATCH_THEME_FP: {
        const { seasonKey, kind, liveWindow } = msg.payload || {};
        const fps = await getThemeFingerprints(seasonKey);
        const list = kind === 'ed' ? fps.ed : fps.op;
        const match = list.length > 0 ? matchThemeAudio(list, liveWindow) : null;
        sendResponse({ ok: true, match });
        break;
      }

      case MSG.GET_SEASON_OFFSET: {
        const offsetSec = await getSeasonOffset(msg.seasonKey);
        sendResponse({ ok: true, offsetSec });
        break;
      }

      case MSG.SAVE_SEASON_OFFSET: {
        const { seasonKey, offsetSec, tabId } = msg;
        const saved = await saveSeasonOffset(seasonKey, offsetSec);
        const targets = tabId ? [tabId] : await getTrackedTabIds();
        for (const tid of targets) {
          chrome.tabs
            .sendMessage(tid, { type: MSG.SAVE_SEASON_OFFSET, seasonKey, offsetSec: saved })
            .catch(() => {});
        }
        sendResponse({ ok: true, offsetSec: saved });
        break;
      }

      case MSG.UPDATE_TAB_STATUS: {
        const tabId = sender?.tab?.id;
        if (tabId) {
          await setTabStatus(tabId, msg.status || {});
        }
        sendResponse({ ok: true });
        break;
      }

      case MSG.GET_TAB_STATUS: {
        const tabId = msg.tabId;
        const map = await readTabStatusMap();
        let status = tabId ? map[String(tabId)] || null : null;
        if (!status && tabId) {
          // Fallback: ping active tab directly in case SW restarted before tab updated status
          const live = await chrome.tabs
            .sendMessage(tabId, { type: MSG.PING_TAB_STATUS })
            .catch(() => null);
          if (live?.status) {
            status = live.status;
            await setTabStatus(tabId, status);
          }
        }
        sendResponse({ ok: true, status });
        break;
      }

      case MSG.TRIGGER_ACTION: {
        const { tabId, action, payload } = msg;
        if (tabId) {
          const r = await chrome.tabs
            .sendMessage(tabId, { type: MSG.TRIGGER_ACTION, action, payload })
            .catch(() => null);
          sendResponse({ ok: Boolean(r), result: r });
        } else {
          sendResponse({ ok: false });
        }
        break;
      }

      case MSG.CLEAR_CACHE: {
        animeSkipShowCache.clear();
        await clearTimestampCache();
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: 'unknown_message' });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: String(err?.message || err) });
  });

  return true;
});
