import { noteDecision, noteListening, rememberSerie } from './log.js';
import './recharge-seule.js';
import { MSG, STORAGE_KEYS } from '../shared/constants.js';
import {
  getSettings,
  saveSettings,
  getPlayerPrefs,
  savePlayerPrefs,
  getCachedTimestamps,
  setCachedTimestamps,
  setCachedTimestampsBatch,
  saveAudioVerifiedSegment,
  getCachedSeasonKeys,
  clearTimestampCache,
  getSeasonOffset,
  saveSeasonOffset
} from '../shared/storage.js';
import { resolveEpisodeDescriptor } from '../catalog/resolver.js';
import { episodeKind } from '../catalog/filler.js';
import {
  fetchIntroDb,
  fetchAniSkip,
  fetchAnimeSkipShow,
  clearAnimeSkipShowCache,
  selectAnimeSkipEpisode,
  resolveDynamicAnimeIds,
  searchAnimeSkipShowId
} from '../timestamps/sources.js';
import { fuseTimestamps } from '../timestamps/fusion.js';
import { decide } from '../timestamps/decision.js';
import {
  clearListening, foundFor, holdListening, measureShift, onListened, queuePlan, shiftFor, shiftTimestamps, startPlan, startThemes, whenDecided
} from './listening.js';
import { measuredFor } from './measured.js';
import { mayListen } from './network.js';
import { mayAsk, officialFor } from './official.js';
import { applyWatched, noteWatched, noteWrong } from './watched.js';
import { noteAudio, clearAudio, seasonKinds } from '../timestamps/audio-segments.js';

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

// Une version neuve attend la fin de l'épisode, ou une pause (recharge-seule.js)
globalThis.attendreRecharge = async () => (await chrome.tabs.query({ audible: true })).some((t) => /^https:\/\/([^/]+\.)?anime-sama\./.test(t.url || ''));

// Helium ne remet pas les scripts dans les pages déjà ouvertes : sans ça, l'épisode en cours
// ne serait plus sauté après une mise à jour. Avant la 2.1.0, l'ancien script ne sait pas s'effacer.
chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  await chrome.storage.local.remove(['as_ts_cache_v1', 'as_ts_cache_v2', 'as_ts_cache_v3', 'as_catalog_dyn_v1', 'as_recap_fp_v1', 'as_theme_fp_v1', 'as_filler_v1']);
  if (reason !== 'update' || (previousVersion || '').localeCompare('2.1.0', 'en', { numeric: true }) < 0) return;
  const scripts = chrome.runtime.getManifest().content_scripts;
  const host = scripts.find((c) => c.js.includes('src/content/host-controller.js'));
  const player = scripts.find((c) => c.js.includes('src/content/player-controller.js'));
  for (const tab of await chrome.tabs.query({ url: host.matches })) {
    if (tab.discarded) continue;
    const page = { tabId: tab.id };
    const frames = { tabId: tab.id, allFrames: true };
    try {
      await chrome.scripting.executeScript({ target: page, func: () => { window.asReleve = true; } });
      await chrome.scripting.insertCSS({ target: page, files: host.css });
      await chrome.scripting.executeScript({ target: page, world: 'MAIN', files: ['src/content/host-main.js'] });
      await chrome.scripting.executeScript({ target: page, files: host.js });
      await chrome.scripting.executeScript({ target: frames, files: player.js });
    } catch (e) {
      globalThis.journal.erreur('scripts_pas_remis', { texte: String(e?.message || e) });
    }
  }
});

const listenKeyOf = (descriptor) => (descriptor.seasonKey ? `${descriptor.seasonKey}:${descriptor.lang || ''}` : null);

async function tellTabs(listenKey, episode) {
  for (const tabId of await getTrackedTabIds()) {
    chrome.tabs.sendMessage(tabId, { type: MSG.DECIDED, listenKey, episode }).catch(() => {});
  }
}
whenDecided(tellTabs);

// L'onglet donne les adresses des épisodes voisins ; tout le reste se passe dans la page cachée
async function prepare({ pathname, title, episodeIndex, episodeLabel, sources, later }) {
  const settings = await getSettings();
  if (!(await mayListen(settings))) return false;
  const descriptor = await describe({ pathname, title, episodeIndex, episodeLabel });
  if (!descriptor?.seasonKey || (await measuredFor(descriptor.malId, descriptor.malEpisode ?? descriptor.episode, descriptor.lang))) return false;
  const plan = {
    season: listenKeyOf(descriptor), episode: descriptor.episode, sources,
    malId: descriptor.malId || null, malShift: (descriptor.malEpisode ?? descriptor.episode) - descriptor.episode
  };
  rememberSerie(plan.season, plan.malId);
  if (later) queuePlan(plan);
  else await startPlan(plan);
  return true;
}

// Les morceaux d'audio arrivent un par un et passent dans l'ordre
let audioChain = Promise.resolve();

async function hear(payload) {
  const { seasonKey, episode } = payload;
  if (!seasonKey || !Number.isInteger(episode) || !Array.isArray(payload.words)) return null;
  const { listenKey } = payload;
  if (await measuredFor(payload.malId, payload.malEpisode ?? episode, listenKey?.split(':').pop(), payload.duration)) return null;
  if (listenKey && (await foundFor(listenKey, episode))) {
    if (await measureShift(listenKey, payload)) await tellTabs(listenKey, episode);
    return null;
  }
  const official = (await officialFor(payload.malId, payload.malEpisode ?? episode))?.prints || [];
  const found = await noteAudio({ ...payload, official });
  const key = `${seasonKey}:e${episode}`;
  for (const { kind, ...seg } of found.segs) {
    const isNew = await saveAudioVerifiedSegment(key, kind, { ...seg, source: 'audio', confidence: seg.official ? 0.98 : 0.96 });
    // L'opening entendu recale toute la fiche de l'épisode : la page reprend ses horaires
    if (isNew && seg.official && kind === 'op' && listenKey) tellTabs(listenKey, episode);
  }
  return found;
}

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

// Les numéros trouvés pour une saison, posés sur un de ses épisodes
function applyDynamic(desc, dyn) {
  const part = dyn.malParts?.find((p) => desc.episode >= p.from && desc.episode <= p.to);
  desc.malId = part?.malId || dyn.malId || null;
  if (part) desc.malEpisode = desc.episode - part.from + 1;
  desc.imdbId = dyn.imdbId || null;
  desc.animeSkipShowId = dyn.animeSkipShowId || null;
  if (Number.isFinite(dyn.imdbSeason)) desc.imdbSeason = dyn.imdbSeason;
  if (Number.isFinite(dyn.imdbEpisodeOffset)) desc.imdbEpisode = desc.episode + dyn.imdbEpisodeOffset;
}

async function describe(payload) {
  const settings = await getSettings();
  const descriptor = resolveEpisodeDescriptor(payload);
  if (!descriptor || (!descriptor.curated && !settings.enableOtherAnimes)) return null;

  const seasonKey = buildSeasonKey(descriptor);
  descriptor.seasonKey = seasonKey;

  // Dynamic ID resolution for non-curated animes, PLUS automatic Anime-Skip Show ID lookup for curated animes missing one!
  if (descriptor.supported && seasonKey) {
    if (!descriptor.curated) {
      let dyn = await getDynamicCatalogEntry(seasonKey);
      if (!dyn) {
        dyn = await resolveDynamicAnimeIds(descriptor.title, descriptor.season, descriptor.partNumber, descriptor.episode, payload.totalEpisodes);
        if (dyn && (dyn.malId || dyn.imdbId || dyn.animeSkipShowId)) {
          await setDynamicCatalogEntry(seasonKey, dyn);
        }
      }
      if (dyn) applyDynamic(descriptor, dyn);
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

  return descriptor;
}

async function fetchAndFuseForEpisode(payload) {
  const descriptor = await describe(payload);
  if (!descriptor) return { ok: false, reason: 'unrecognized_page', descriptor: null, fused: null };
  const { seasonKey } = descriptor;

  const rawKey = `${seasonKey || descriptor.animeId}:e${descriptor.episode}`;
  const actualDuration = Number.isFinite(payload.actualDuration) && payload.actualDuration > 300
    ? payload.actualDuration
    : null;

  // Un épisode seulement entendu, dont les bases n'ont pas encore répondu, n'a rien d'autre en mémoire
  const known = await getCachedTimestamps(rawKey);
  let rawBundle = known && 'introDb' in known ? known : null;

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
          Promise.race([fetchAnimeSkipShow(descriptor.animeSkipShowId), new Promise((r) => setTimeout(r, 2500))])
        ]);
        const animeSkipEpisode = selectAnimeSkipEpisode(animeSkipEpisodes, {
          season: imdbSeason,
          episode: imdbEpisode,
          absoluteEpisode: descriptor.absoluteEpisode
        });
        const complete = ![introDb, aniSkip, animeSkipEpisodes].includes(undefined);
        const bundle = { introDb, aniSkip, animeSkipEpisode, partial: !complete };
        if (complete && (introDb || aniSkip || animeSkipEpisode)) {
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
    if (known?.audioVerified) rawBundle = { ...rawBundle, audioVerified: known.audioVerified };
  }

  const [seasonOffsetSec, audioKinds, cachedSeasonKeys] = await Promise.all([
    getSeasonOffset(seasonKey),
    seasonKinds(seasonKey),
    getCachedSeasonKeys(seasonKey)
  ]);

  const listenKey = listenKeyOf(descriptor);
  descriptor.listenKey = listenKey;
  const measured = await measuredFor(descriptor.malId, descriptor.malEpisode ?? descriptor.episode, descriptor.lang, actualDuration);
  const heard = measured || (listenKey ? await foundFor(listenKey, descriptor.episode) : null);
  const shift = heard && actualDuration ? await shiftFor(listenKey, descriptor.episode, actualDuration) : undefined;
  // Durée différente et calage pas encore mesuré : ces horaires-là viendraient peut-être d'un autre montage
  const usable = heard && (!actualDuration || Math.abs(actualDuration - heard.duration) <= 3 || shift !== undefined);

  let fused = fuseTimestamps({
    introDb: rawBundle?.introDb || null,
    aniSkip: rawBundle?.aniSkip || null,
    animeSkipEpisode: rawBundle?.animeSkipEpisode || null,
    actualDuration: usable ? heard.duration : actualDuration,
    descriptor,
    seasonOffsetSec: usable ? 0 : seasonOffsetSec,
    audioVerified: usable ? null : rawBundle?.audioVerified || null
  });
  if (usable) {
    fused = shiftTimestamps(decide({ found: heard.found, base: fused, duration: heard.duration }), shift || 0);
    fused.meta.neighbours = heard.neighbours;
    fused.meta.measured = Boolean(measured);
  }
  fused.meta.partial = Boolean(rawBundle?.partial) && !usable;

  // Musiques officielles : ce que l'oreille saura reconnaître dans cet épisode, et ce qu'il n'a pas
  const malEpisode = descriptor.malEpisode ?? descriptor.episode;
  const settled = usable && measured;
  const official = settled || ((await getSettings()).audioThemeDetection ? await officialFor(descriptor.malId, malEpisode).catch(() => null) : null);
  if (!settled && !official?.ready && listenKey && mayAsk(descriptor.malId, malEpisode)) {
    rememberSerie(listenKey, descriptor.malId);
    startThemes({ type: 'themes', malId: descriptor.malId, episodes: [malEpisode, malEpisode + 1], listenKey, episode: descriptor.episode });
  }
  fused.meta.absentThemes = official?.absent || [];
  await applyWatched(fused, listenKey, descriptor.episode, Boolean(payload.ahead));
  if (actualDuration) noteDecision(descriptor, fused);

  return {
    ok: true,
    partial: Boolean(rawBundle?.partial),
    descriptor,
    fused,
    seasonOffsetSec,
    seasonCachedCount: cachedSeasonKeys.size,
    audioKinds: [...new Set([...audioKinds, ...(official?.kinds || [])])]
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
      dynIds = await resolveDynamicAnimeIds(sampleDesc.title, sampleDesc.season, sampleDesc.partNumber, startEpisode, maxEpisodes ? 0 : totalEpisodes);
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
        if (dynIds) applyDynamic(desc, dynIds);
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
        const complete = ![introDb, aniSkip, animeSkipEpisodes].includes(undefined);
        if (complete && (introDb || aniSkip || animeSkipEpisode)) {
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
        globalThis.journal.noter('reglage', msg.settings || {});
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

      case MSG.EPISODE_KIND: {
        const descriptor = (await getSettings()).showEpisodeKind ? await describe(msg.payload || {}) : null;
        sendResponse({ ok: true, found: descriptor ? await episodeKind(descriptor) : null });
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
        sendResponse({ ok: true, cachedCount: keys.size });
        break;
      }

      case MSG.NOTE_AUDIO: {
        audioChain = audioChain.then(() => hear(msg.payload || {})).catch(() => null);
        sendResponse({ ok: true, found: await audioChain });
        break;
      }

      case MSG.PREPARE: {
        sendResponse({ ok: await prepare(msg.payload || {}) });
        break;
      }

      case MSG.HOLD: {
        await holdListening(Boolean(msg.on));
        sendResponse({ ok: true });
        break;
      }

      // Le code que la page ne voit pas : sans en-tête CORS, un refus du serveur vidéo y arrive vide
      case MSG.PROBE: {
        const stop = AbortSignal.timeout(5000);
        const http = await fetch(msg.url, { headers: { Range: 'bytes=0-1' }, credentials: 'omit', cache: 'no-store', signal: stop }).then((r) => { r.body?.cancel(); return r.status; }, () => 0);
        sendResponse({ ok: true, http });
        break;
      }

      case MSG.WATCHED: {
        await noteWatched(msg);
        sendResponse({ ok: true });
        break;
      }

      case MSG.WRONG: {
        await noteWrong(msg);
        sendResponse({ ok: true });
        break;
      }

      case MSG.LISTENED: {
        noteListening(msg.detail || {});
        await onListened(msg.detail || {});
        sendResponse({ ok: true });
        break;
      }

      // Le journal est déjà sur le disque ; on y pousse les dernières lignes et on rend ce qui n'a pas pu partir
      case MSG.FLUSH_LOG: {
        await globalThis.journal.vider();
        sendResponse({ ok: true, waiting: await globalThis.journal.lire() });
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
        await clearAnimeSkipShowCache();
        await clearAudio();
        await clearListening();
        prefetchedSeasonProgress.clear();
        await clearTimestampCache();
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: 'unknown_message' });
    }
  })().catch((err) => {
    globalThis.journal.erreur('message_rate', { type: msg.type, texte: String(err?.message || err) });
    sendResponse({ ok: false, error: String(err?.message || err) });
  });

  return true;
});
