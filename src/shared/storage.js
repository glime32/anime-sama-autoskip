import {
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  CACHE_TTL_MS,
  MAX_TIMESTAMP_CACHE_ENTRIES
} from './constants.js';

// Tout le cache est relu puis réécrit : une écriture à la fois, sinon la seconde efface la première
let chain = Promise.resolve();
const inOrder = (f) => { const done = chain.then(f); chain = done.catch(() => {}); return done; };

export async function getSettings() {
  const res = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return { ...DEFAULT_SETTINGS, ...(res[STORAGE_KEYS.SETTINGS] || {}) };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

export async function getPlayerPrefs() {
  const res = await chrome.storage.local.get(STORAGE_KEYS.PLAYER_PREFS);
  return {
    volume: null,
    muted: false,
    qualityHeight: null,
    preferredHost: null,
    fullscreenDesired: false,
    ...(res[STORAGE_KEYS.PLAYER_PREFS] || {})
  };
}

export async function savePlayerPrefs(partial) {
  const current = await getPlayerPrefs();
  const next = { ...current, ...partial, updatedAt: Date.now() };
  await chrome.storage.local.set({ [STORAGE_KEYS.PLAYER_PREFS]: next });
  return next;
}

export async function getCachedTimestamps(cacheKey) {
  const res = await chrome.storage.local.get(STORAGE_KEYS.TIMESTAMP_CACHE);
  const cache = res[STORAGE_KEYS.TIMESTAMP_CACHE] || {};
  const entry = cache[cacheKey];
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > CACHE_TTL_MS) return null;
  return entry.data;
}

export async function setCachedTimestamps(cacheKey, data) {
  return setCachedTimestampsBatch([{ key: cacheKey, data }]);
}

export const saveAudioVerifiedSegment = (cacheKey, kind, segment) => inOrder(async () => {
  if (!cacheKey || !['op', 'ed', 'intermission', 'preview'].includes(kind) || !segment) return;
  const res = await chrome.storage.local.get(STORAGE_KEYS.TIMESTAMP_CACHE);
  const cache = res[STORAGE_KEYS.TIMESTAMP_CACHE] || {};
  const existing = cache[cacheKey] || { cachedAt: Date.now(), data: {} };
  const old = existing.data?.audioVerified?.[kind];
  if (old && Math.abs(old.start - segment.start) < 0.3 && Boolean(old.official) === Boolean(segment.official)) return false;
  const nextData = {
    ...(existing.data || {}),
    audioVerified: {
      ...((existing.data && existing.data.audioVerified) || {}),
      [kind]: { ...segment, verifiedAt: Date.now() }
    }
  };
  cache[cacheKey] = { cachedAt: Date.now(), data: nextData };
  await chrome.storage.local.set({ [STORAGE_KEYS.TIMESTAMP_CACHE]: cache });
  return true;
});

export const setCachedTimestampsBatch = (entries) => inOrder(async () => {
  if (!Array.isArray(entries) || entries.length === 0) return;
  const res = await chrome.storage.local.get(STORAGE_KEYS.TIMESTAMP_CACHE);
  const cache = res[STORAGE_KEYS.TIMESTAMP_CACHE] || {};
  const now = Date.now();
  for (const item of entries) {
    if (item?.key && item.data) {
      // Ce que l'oreille a trouvé ne s'efface pas quand les bases répondent
      const audioVerified = item.data.audioVerified || cache[item.key]?.data?.audioVerified;
      cache[item.key] = { cachedAt: now, data: audioVerified ? { ...item.data, audioVerified } : item.data };
    }
  }

  const keys = Object.keys(cache);
  if (keys.length > MAX_TIMESTAMP_CACHE_ENTRIES) {
    keys
      .sort((a, b) => (cache[a].cachedAt || 0) - (cache[b].cachedAt || 0))
      .slice(0, keys.length - MAX_TIMESTAMP_CACHE_ENTRIES)
      .forEach((k) => delete cache[k]);
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.TIMESTAMP_CACHE]: cache });
});

export async function getCachedSeasonKeys(seasonKey) {
  if (!seasonKey) return new Set();
  const res = await chrome.storage.local.get(STORAGE_KEYS.TIMESTAMP_CACHE);
  const cache = res[STORAGE_KEYS.TIMESTAMP_CACHE] || {};
  const prefix = `${seasonKey}:e`;
  const now = Date.now();
  const out = new Set();
  for (const k of Object.keys(cache)) {
    if (k.startsWith(prefix) && now - (cache[k]?.cachedAt || 0) <= CACHE_TTL_MS) {
      out.add(k);
    }
  }
  return out;
}

export const clearTimestampCache = () => inOrder(() => chrome.storage.local.remove([
  STORAGE_KEYS.TIMESTAMP_CACHE,
  STORAGE_KEYS.CATALOG_DYNAMIC
]));

export async function getSeasonOffset(seasonKey) {
  if (!seasonKey) return 0;
  const res = await chrome.storage.local.get(STORAGE_KEYS.SEASON_OFFSETS);
  const map = res[STORAGE_KEYS.SEASON_OFFSETS] || {};
  const v = Number(map[seasonKey]);
  return Number.isFinite(v) ? v : 0;
}

export async function saveSeasonOffset(seasonKey, offsetSec) {
  if (!seasonKey) return 0;
  const clamped = Math.max(-30, Math.min(30, Math.round(Number(offsetSec) || 0)));
  const res = await chrome.storage.local.get(STORAGE_KEYS.SEASON_OFFSETS);
  const map = res[STORAGE_KEYS.SEASON_OFFSETS] || {};
  if (clamped === 0) delete map[seasonKey];
  else map[seasonKey] = clamped;
  await chrome.storage.local.set({ [STORAGE_KEYS.SEASON_OFFSETS]: map });
  return clamped;
}
