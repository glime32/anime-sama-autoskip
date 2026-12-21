import {
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
  CACHE_TTL_MS,
  MAX_TIMESTAMP_CACHE_ENTRIES,
  MAX_RECAP_FP_ENTRIES,
  MAX_THEME_FP_SEASONS
} from './constants.js';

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

export async function setCachedTimestampsBatch(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  const res = await chrome.storage.local.get(STORAGE_KEYS.TIMESTAMP_CACHE);
  const cache = res[STORAGE_KEYS.TIMESTAMP_CACHE] || {};
  const now = Date.now();
  for (const item of entries) {
    if (item?.key && item.data) {
      cache[item.key] = { cachedAt: now, data: item.data };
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
}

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

export async function clearTimestampCache() {
  await chrome.storage.local.remove([
    STORAGE_KEYS.TIMESTAMP_CACHE,
    STORAGE_KEYS.CATALOG_DYNAMIC,
    STORAGE_KEYS.THEME_FINGERPRINTS
  ]);
}

export async function saveRecapFingerprint(key, payload) {
  const res = await chrome.storage.local.get(STORAGE_KEYS.RECAP_FINGERPRINTS);
  const store = res[STORAGE_KEYS.RECAP_FINGERPRINTS] || {};
  store[key] = { ...payload, savedAt: Date.now() };

  const keys = Object.keys(store);
  if (keys.length > MAX_RECAP_FP_ENTRIES) {
    keys
      .sort((a, b) => (store[a].savedAt || 0) - (store[b].savedAt || 0))
      .slice(0, keys.length - MAX_RECAP_FP_ENTRIES)
      .forEach((k) => delete store[k]);
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.RECAP_FINGERPRINTS]: store });
}

export async function getRecapFingerprint(key) {
  const res = await chrome.storage.local.get(STORAGE_KEYS.RECAP_FINGERPRINTS);
  const store = res[STORAGE_KEYS.RECAP_FINGERPRINTS] || {};
  return store[key] || null;
}

export async function saveThemeFingerprint(seasonKey, kind, fingerprint) {
  if (!seasonKey || !['op', 'ed', 'intermission', 'preview'].includes(kind) || !fingerprint) return;
  const res = await chrome.storage.local.get(STORAGE_KEYS.THEME_FINGERPRINTS);
  const store = res[STORAGE_KEYS.THEME_FINGERPRINTS] || {};
  const entry = store[seasonKey] || {};
  // Keep up to 2 themes per kind per season (handles cour-1 & cour-2 OP/ED/eyecatch/preview changes cleanly!)
  const list = Array.isArray(entry[kind]) ? entry[kind] : [];
  const tag = fingerprint.tag || 'default';
  const filtered = list.filter((x) => x.tag !== tag);
  filtered.push({ ...fingerprint, tag, savedAt: Date.now() });
  entry[kind] = filtered.slice(-2);
  entry.updatedAt = Date.now();
  store[seasonKey] = entry;

  const keys = Object.keys(store);
  if (keys.length > MAX_THEME_FP_SEASONS) {
    keys
      .sort((a, b) => (store[a].updatedAt || 0) - (store[b].updatedAt || 0))
      .slice(0, keys.length - MAX_THEME_FP_SEASONS)
      .forEach((k) => delete store[k]);
  }
  await chrome.storage.local.set({ [STORAGE_KEYS.THEME_FINGERPRINTS]: store });
}

export async function getThemeFingerprints(seasonKey) {
  if (!seasonKey) return { op: [], ed: [], intermission: [], preview: [] };
  const res = await chrome.storage.local.get(STORAGE_KEYS.THEME_FINGERPRINTS);
  const store = res[STORAGE_KEYS.THEME_FINGERPRINTS] || {};
  const entry = store[seasonKey];
  return {
    op: Array.isArray(entry?.op) ? entry.op : [],
    ed: Array.isArray(entry?.ed) ? entry.ed : [],
    intermission: Array.isArray(entry?.intermission) ? entry.intermission : [],
    preview: Array.isArray(entry?.preview) ? entry.preview : []
  };
}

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
