import { MSG, DEFAULT_SETTINGS } from '../shared/constants.js';

const BOOL_KEYS = [
  'enabled',
  'skipSiteIntro',
  'protectPostCredits',
  'showEpisodeKind',
  'showBands',
  'preListen',
  'autoNextEpisode',
  'autoNextSeason',
  'preloadNextEpisode',
  'preloadPostOpening',
  'preserveVolume',
  'preserveQuality',
  'preservePlayer',
  'preserveFullscreen',
  'showUndoToast',
  'enableOtherAnimes'
];

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '--:--';
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function sendMsg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) resolve(null);
      else resolve(resp || null);
    });
  });
}

let currentSettings = { ...DEFAULT_SETTINGS };
let activeTabId = null;
let activeSeasonKey = null;
let activeSeasonOffset = 0;

function renderSettings(s) {
  currentSettings = { ...DEFAULT_SETTINGS, ...s };

  for (const key of BOOL_KEYS) {
    const el = document.getElementById(`opt-${key}`);
    if (el) el.checked = Boolean(currentSettings[key]);
  }

  const leadEl = document.getElementById('opt-preloadLeadSeconds');
  if (leadEl) leadEl.value = String(currentSettings.preloadLeadSeconds || 45);

  document.querySelectorAll('.seg-control').forEach((ctrl) => {
    const key = ctrl.dataset.setting;
    const val = currentSettings[key];
    ctrl.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === val);
    });
  });

  const dot = document.getElementById('brandDot');
  const body = document.getElementById('settingsBody');
  if (dot) dot.classList.toggle('on', Boolean(currentSettings.enabled));
  if (body) body.classList.toggle('disabled', !currentSettings.enabled);
}

function renderTabStatus(status) {
  const titleEl = document.getElementById('statusTitle');
  const badgeEl = document.getElementById('statusBadge');
  const metaEl = document.getElementById('statusMeta');
  const segsEl = document.getElementById('statusSegments');
  const offsetBar = document.getElementById('offsetBar');
  const offsetVal = document.getElementById('offsetVal');

  if (!status || !status.descriptor) {
    titleEl.textContent = 'Aucun épisode Anime-Sama actif';
    badgeEl.hidden = true;
    metaEl.textContent = 'Ouvre une page d’épisode sur anime-sama.tv';
    segsEl.innerHTML = '';
    if (offsetBar) offsetBar.hidden = true;
    activeSeasonKey = null;
    return;
  }

  const d = status.descriptor;
  const ts = status.timestamps;
  activeSeasonKey = d.seasonKey || null;
  activeSeasonOffset = Number(status.seasonOffsetSec) || 0;
  if (offsetBar && offsetVal && activeSeasonKey) {
    offsetBar.hidden = false;
    offsetVal.textContent = `${activeSeasonOffset > 0 ? '+' : ''}${activeSeasonOffset} s`;
  }

  const partLabel = d.partNumber ? ` P${d.partNumber}` : '';
  titleEl.textContent = `${d.title} · S${d.season || '?'}${partLabel}E${d.episode}`;

  if (status.preloadReady) {
    badgeEl.textContent = 'Suivant prêt';
    badgeEl.className = 'status-badge ready';
    badgeEl.hidden = false;
  } else if (d.curated) {
    badgeEl.textContent = 'Vérifié';
    badgeEl.className = 'status-badge';
    badgeEl.hidden = false;
  } else {
    badgeEl.hidden = true;
  }

  const metaParts = [];
  if (d.lang) metaParts.push(d.lang.toUpperCase());
  if (status.playerName) metaParts.push(status.playerName);
  if (status.seasonCachedCount > 0) {
    const totalTxt = status.totalEpisodes ? `/${status.totalEpisodes}` : '';
    metaParts.push(`Local ${status.seasonCachedCount}${totalTxt}`);
  }
  const names = { op: 'OP', intermission: 'Mid', ed: 'ED', preview: 'PV' };
  if (status.audioKinds?.length) metaParts.push(`Audio ${status.audioKinds.map((k) => names[k]).join('/')}`);
  metaEl.textContent = metaParts.join(' · ');

  segsEl.innerHTML = '';
  const addTag = (text, cls = '') => {
    const el = document.createElement('span');
    el.className = `seg-tag ${cls}`.trim();
    el.textContent = text;
    segsEl.appendChild(el);
  };

  if (ts?.recap) addTag(`Résumé ${fmtTime(ts.recap.start)}–${fmtTime(ts.recap.end)}`);
  if (ts?.opening) addTag(`OP ${fmtTime(ts.opening.start)}–${fmtTime(ts.opening.end)}`);
  if (ts?.postOpRecap) addTag(`Post-OP ${fmtTime(ts.postOpRecap.start)}–${fmtTime(ts.postOpRecap.end)}`);
  if (ts?.intermissions?.length) {
    ts.intermissions.forEach((im) => {
      if (im.recapEnd) addTag(`Mid ${fmtTime(im.start)}–${fmtTime(im.recapEnd)} (+rés.)`);
      else addTag(`Mid ${fmtTime(im.start)}–${fmtTime(im.end)}`);
    });
  }
  if (ts?.ending) addTag(`ED ${fmtTime(ts.ending.start)}–${fmtTime(ts.ending.end)}`);
  if (ts?.postCredits) addTag('Post-générique protégé', 'post');
  if (!ts?.opening && !ts?.ending && !ts?.recap) {
    addTag('Aucun timestamp disponible');
  }
}

async function updateSetting(partial) {
  const resp = await sendMsg({ type: MSG.SAVE_SETTINGS, settings: partial });
  if (resp?.settings) renderSettings(resp.settings);
}

async function init() {
  const verEl = document.getElementById('extVersion');
  if (verEl && chrome.runtime?.getManifest) {
    verEl.textContent = `v${chrome.runtime.getManifest().version}`;
  }
  const setResp = await sendMsg({ type: MSG.GET_SETTINGS });
  renderSettings(setResp?.settings || DEFAULT_SETTINGS);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    activeTabId = tab.id;
    const stResp = await sendMsg({ type: MSG.GET_TAB_STATUS, tabId: tab.id });
    renderTabStatus(stResp?.status || null);
  }

  document.querySelectorAll('#offsetBar button').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!activeSeasonKey) return;
      const next = btn.dataset.reset ? 0 : activeSeasonOffset + parseInt(btn.dataset.delta, 10);
      const res = await sendMsg({
        type: MSG.SAVE_SEASON_OFFSET,
        seasonKey: activeSeasonKey,
        offsetSec: next,
        tabId: activeTabId
      });
      if (res?.ok) {
        activeSeasonOffset = res.offsetSec;
        const valEl = document.getElementById('offsetVal');
        if (valEl) valEl.textContent = `${activeSeasonOffset > 0 ? '+' : ''}${activeSeasonOffset} s`;
        setTimeout(async () => {
          if (activeTabId) {
            const stResp = await sendMsg({ type: MSG.GET_TAB_STATUS, tabId: activeTabId });
            renderTabStatus(stResp?.status || null);
          }
        }, 250);
      }
    });
  });

  for (const key of BOOL_KEYS) {
    const el = document.getElementById(`opt-${key}`);
    if (el) {
      el.addEventListener('change', () => updateSetting({ [key]: el.checked }));
    }
  }

  const leadEl = document.getElementById('opt-preloadLeadSeconds');
  if (leadEl) {
    leadEl.addEventListener('change', () => {
      updateSetting({ preloadLeadSeconds: parseInt(leadEl.value, 10) || 45 });
    });
  }

  document.querySelectorAll('.seg-control').forEach((ctrl) => {
    const key = ctrl.dataset.setting;
    ctrl.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => updateSetting({ [key]: btn.dataset.val }));
    });
  });

  // Le journal est écrit sur le disque au fil de l'eau : on y pousse la fin et on donne le chemin.
  // Sans le programme qui l'écrit, les lignes sont encore dans l'extension : on les enregistre dans un fichier.
  const btnJournal = document.getElementById('btnJournal');
  btnJournal.addEventListener('click', async () => {
    const { waiting = [] } = (await sendMsg({ type: MSG.FLUSH_LOG })) || {};
    const jour = new Date().toLocaleDateString('fr-CA');
    if (waiting.length) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([waiting.map((l) => JSON.stringify(l)).join('\n')], { type: 'application/x-ndjson' }));
      a.download = `autoskip-${jour}.jsonl`;
      a.click();
    } else await navigator.clipboard.writeText(`~/.local/state/journaux/autoskip/${jour}.jsonl`);
    btnJournal.textContent = waiting.length ? 'Fichier enregistré' : 'Chemin copié';
    setTimeout(() => { btnJournal.textContent = 'Journal'; }, 1800);
  });

  const btnClear = document.getElementById('btnClearCache');
  if (btnClear) {
    btnClear.addEventListener('click', async () => {
      await sendMsg({ type: MSG.CLEAR_CACHE });
      btnClear.textContent = 'Cache vidé';
      setTimeout(() => {
        btnClear.textContent = 'Vider le cache';
      }, 1500);
    });
  }
}

init();
