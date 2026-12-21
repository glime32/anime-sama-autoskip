import { MSG, STORAGE_KEYS } from '../shared/constants.js';
import {
  getSettings,
  saveSettings,
  getPlayerPrefs,
  savePlayerPrefs,
  getCachedTimestamps,
  setCachedTimestamps,
  setCachedTimestampsBatch,
  getCachedSeasonKeys,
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
  resolveDynamicAnimeIds,
  searchAnimeSkipShowId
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
// Track highest prefetched episode count per seasonKey in this SW lifetime
const prefetchedSeasonProgress = new Map();
// Serialize season prefetches so rapid season switching never creates parallel network bursts
let prefetchChain = Promise.resolve();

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

  // Dynamic ID resolution for non-curated animes, PLUS automatic Anime-Skip Show ID lookup for curated animes missing one!
  if (descriptor.supported && seasonKey) {
    if (!descriptor.curated) {
      let dyn = await getDynamicCatalogEntry(seasonKey);
      if (!dyn) {
        dyn = await resolveDynamicAnimeIds(descriptor.title, descriptor.season, descriptor.partNumber, descriptor.episode);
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
    } else if (!descriptor.animeSkipShowId) {
      let dyn = await getDynamicCatalogEntry(seasonKey);
      if (!dyn || dyn.animeSkipShowId === undefined) {
        const asId = await searchAnimeSkipShowId(descriptor.title, descriptor.season);
        dyn = { ...(dyn || {}), animeSkipShowId: asId || null };
        await setDynamicCatalogEntry(seasonKey, dyn);
      }
      if (dyn?.animeSkipShowId) {
        descriptor.animeSkipShowId = dyn.animeSkipShowId;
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

  const [seasonOffsetSec, themeFps, cachedSeasonKeys] = await Promise.all([
    getSeasonOffset(seasonKey),
    getThemeFingerprints(seasonKey),
    getCachedSeasonKeys(seasonKey)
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
    seasonCachedCount: cachedSeasonKeys.size,
    hasThemeFp: {
      op: themeFps.op.length > 0,
      ed: themeFps.ed.length > 0,
      intermission: themeFps.intermission.length > 0,
      preview: themeFps.preview.length > 0
    }
  };
}

/**
 * Politely prefetch & cache timestamps locally on disk for an entire season
 * (or the first N episodes of the next season when nearing a season finale).
 */
async function prefetchSeasonTimestamps({ pathname, title, totalEpisodes = 25, startEpisode = 1, maxEpisodes = null }) {
  const settings = await getSettings();
  const sampleDesc = resolveEpisodeDescriptor({
    pathname,
    title,
    episodeIndex: Math.max(0, startEpisode - 1),
    episodeLabel: `Episode ${startEpisode}`
  });
  if (!sampleDesc || (!sampleDesc.curated && !settings.enableOtherAnimes)) {
    return { ok: false, cached: 0 };
  }

  const seasonKey = buildSeasonKey(sampleDesc);
  if (!seasonKey) return { ok: false, cached: 0 };

  const targetCount = Math.min(
    60,
    Math.max(1, maxEpisodes ? Math.min(totalEpisodes || maxEpisodes, maxEpisodes) : (totalEpisodes || 25))
  );

  // Skip if we already prefetched >= targetCount episodes for this season in this SW session
  if ((prefetchedSeasonProgress.get(seasonKey) || 0) >= targetCount) {
    const existing = await getCachedSeasonKeys(seasonKey);
    return { ok: true, seasonKey, cached: existing.size, skipped: true };
  }
  prefetchedSeasonProgress.set(seasonKey, targetCount);

  // Resolve dynamic IDs once for non-curated seasons (or missing animeSkipShowId on curated seasons)
  let dynIds = null;
  if (!sampleDesc.curated && sampleDesc.supported) {
    dynIds = await getDynamicCatalogEntry(seasonKey);
    if (!dynIds) {
      dynIds = await resolveDynamicAnimeIds(sampleDesc.title, sampleDesc.season, sampleDesc.partNumber, startEpisode);
      if (dynIds && (dynIds.malId || dynIds.imdbId || dynIds.animeSkipShowId)) {
        await setDynamicCatalogEntry(seasonKey, dynIds);
      }
    }
  } else if (sampleDesc.curated && !sampleDesc.animeSkipShowId) {
    let dyn = await getDynamicCatalogEntry(seasonKey);
    if (!dyn || dyn.animeSkipShowId === undefined) {
      const asId = await searchAnimeSkipShowId(sampleDesc.title, sampleDesc.season);
      dyn = { ...(dyn || {}), animeSkipShowId: asId || null };
      await setDynamicCatalogEntry(seasonKey, dyn);
    }
    if (dyn?.animeSkipShowId) sampleDesc.animeSkipShowId = dyn.animeSkipShowId;
  }

  const showId = sampleDesc.animeSkipShowId || dynIds?.animeSkipShowId || null;
  const [animeSkipEpisodes, existingKeys] = await Promise.all([
    showId ? fetchAnimeSkipShow(showId) : Promise.resolve(null),
    getCachedSeasonKeys(seasonKey)
  ]);

  const toFetch = [];
  for (let ep = startEpisode; ep < startEpisode + targetCount; ep++) {
    const rawKey = `${seasonKey}:e${ep}`;
    if (!existingKeys.has(rawKey) && !inflightTimestamps.has(rawKey)) {
      toFetch.push(ep);
    }
  }

  let fetchedCount = 0;
  const BATCH_SIZE = 2;
  for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
    const slice = toFetch.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      slice.map(async (ep) => {
        const desc = resolveEpisodeDescriptor({
          pathname,
          title,
          episodeIndex: ep - 1,
          episodeLabel: `Episode ${ep}`
        });
        if (!desc) return null;
        if (dynIds) {
          desc.malId = dynIds.malId || null;
          desc.imdbId = dynIds.imdbId || null;
          desc.animeSkipShowId = dynIds.animeSkipShowId || null;
          if (Number.isFinite(dynIds.imdbSeason)) desc.imdbSeason = dynIds.imdbSeason;
          if (Number.isFinite(dynIds.imdbEpisodeOffset)) {
            desc.imdbEpisode = desc.episode + dynIds.imdbEpisodeOffset;
          }
        }
        const imdbSeason = desc.imdbSeason ?? desc.season;
        const imdbEpisode = desc.imdbEpisode ?? desc.episode;
        const malEpisode = desc.malEpisode ?? desc.episode;
        const [introDb, aniSkip] = await Promise.all([
          fetchIntroDb(desc.imdbId, imdbSeason, imdbEpisode),
          fetchAniSkip(desc.malId, malEpisode)
        ]);
        const animeSkipEpisode = selectAnimeSkipEpisode(animeSkipEpisodes, {
          season: imdbSeason,
          episode: imdbEpisode,
          absoluteEpisode: desc.absoluteEpisode
        });
        const bundle = { introDb, aniSkip, animeSkipEpisode };
        if (introDb || aniSkip || animeSkipEpisode) {
          return { key: `${seasonKey}:e${ep}`, data: bundle };
        }
        return null;
      })
    );

    const validEntries = batchResults.filter(Boolean);
    if (validEntries.length > 0) {
      await setCachedTimestampsBatch(validEntries);
      fetchedCount += validEntries.length;
    }
    if (i + BATCH_SIZE < toFetch.length) {
      await new Promise((r) => setTimeout(r, 220));
    }
  }

  const finalKeys = await getCachedSeasonKeys(seasonKey);
  return { ok: true, seasonKey, cached: finalKeys.size, fetched: fetchedCount };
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

      case MSG.PREFETCH_SEASON: {
        const task = prefetchChain.then(() => prefetchSeasonTimestamps(msg.payload || {})).catch(() => ({ ok: false, cached: 0 }));
        prefetchChain = task.then(() => undefined);
        const res = await task;
        sendResponse(res);
        break;
      }

      case MSG.GET_SEASON_CACHE_STATS: {
        const keys = await getCachedSeasonKeys(msg.seasonKey);
        const fps = await getThemeFingerprints(msg.seasonKey);
        sendResponse({
          ok: true,
          cachedCount: keys.size,
          hasThemeFp: {
            op: fps.op.length > 0,
            ed: fps.ed.length > 0,
            intermission: fps.intermission.length > 0,
            preview: fps.preview.length > 0
          }
        });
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
        const { seasonKey, kind, liveWindow, scanFullWindow } = msg.payload || {};
        const fps = await getThemeFingerprints(seasonKey);
        const list =
          kind === 'ed'
            ? fps.ed
            : kind === 'intermission'
              ? fps.intermission
              : kind === 'preview'
                ? fps.preview
                : fps.op;
        const opts =
          kind === 'intermission'
            ? {
                scanFullWindow: true,
                minWindowSec: 4.0,
                minSpecCorr: 0.78,
                minDeltaCorr: 0.72,
                minThemeDuration: 3,
                defaultThemeDuration: 8
              }
            : kind === 'preview'
              ? {
                  scanFullWindow: true,
                  minWindowSec: 4.5,
                  minSpecCorr: 0.78,
                  minDeltaCorr: 0.72,
                  minThemeDuration: 8,
                  defaultThemeDuration: 25
                }
              : { scanFullWindow: Boolean(scanFullWindow) };
        const match = list.length > 0 ? matchThemeAudio(list, liveWindow, opts) : null;
        sendResponse({ ok: true, match });
        break;
      }

      case MSG.VERIFY_CANDIDATES: {
        const { seasonKey, kind, samples } = msg.payload || {};
        const fps = await getThemeFingerprints(seasonKey);
        const list = kind === 'ed' ? fps.ed : fps.op;
        if (!list.length || !Array.isArray(samples) || samples.length === 0) {
          sendResponse({ ok: true, winner: null });
          break;
        }
        let best = null;
        for (const s of samples) {
          if (!s?.fingerprint || !s?.candidate) continue;
          const m = matchThemeAudio(list, s.fingerprint, {
            scanFullWindow: true,
            minWindowSec: 6.0,
            minSpecCorr: 0.78,
            minDeltaCorr: 0.72
          });
          if (m && (!best || m.confidence > best.confidence)) {
            best = { candidate: s.candidate, confidence: m.confidence };
          }
        }
        sendResponse({ ok: true, winner: best });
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
        prefetchedSeasonProgress.clear();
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
