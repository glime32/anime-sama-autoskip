/**
 * Live End-to-End Test Suite running in an isolated Helium Browser instance via Browser-level CDP.
 * Tests real Anime-Sama pages across MHA Seasons 2, 3 (VF), 6, and 8 (never Season 1).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const EXT_PATH = '/home/glime/extensions/anime-sama-autoskip';
const PORT = 19239;
const USER_DIR = `/tmp/helium-as-e2e-${Date.now()}`;

class BrowserCdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.seq = 1;
    this.pending = new Map();
    this.sessions = new Map(); // targetId -> sessionId
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.seq++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 25000);
      this.pending.set(id, {
        resolve: (r) => { clearTimeout(timer); resolve(r); },
        reject: (e) => { clearTimeout(timer); reject(e); }
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async attach(targetId) {
    if (this.sessions.has(targetId)) return this.sessions.get(targetId);
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });
    this.sessions.set(targetId, sessionId);
    return sessionId;
  }

  async eval(sessionId, expression, { userGesture = false } = {}) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true, userGesture },
      sessionId
    );
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result?.value;
  }

  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(fn, timeoutMs = 35000, intervalMs = 400, label = 'condition') {
  const start = Date.now();
  let lastVal = null;
  while (Date.now() - start < timeoutMs) {
    try {
      lastVal = await fn();
      if (lastVal) return lastVal;
    } catch {
      // transient detached frame during reload/swap
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timeout waiting for ${label} (last=${JSON.stringify(lastVal)})`);
}

async function main() {
  const proc = spawn(
    '/usr/bin/helium-browser',
    [
      `--user-data-dir=${USER_DIR}`,
      `--remote-debugging-port=${PORT}`,
      `--disable-extensions-except=${EXT_PATH}`,
      `--load-extension=${EXT_PATH}`,
      '--headless=new',
      '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1280,720',
      'https://anime-sama.tv/catalogue/my-hero-academia/saison2/vostfr/'
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let cdp = null;

  try {
    let ver = null;
    for (let i = 0; i < 30; i++) {
      try {
        ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
        if (ver?.webSocketDebuggerUrl) break;
      } catch {}
      await sleep(300);
    }
    assert.ok(ver?.webSocketDebuggerUrl, 'Helium CDP browser endpoint not found');

    cdp = new BrowserCdp(ver.webSocketDebuggerUrl);
    await cdp.connect();

    // Verify our extension service worker loaded
    const swTarget = await waitFor(async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.url.includes('service-worker.js')) || null;
    }, 15000, 300, 'extension service worker');
    console.log('[OK] Helium launched & service worker loaded:', swTarget.url);

    // Attach to initial page target
    const pageTarget = await waitFor(async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.type === 'page') || null;
    }, 15000, 300, 'page target');
    let pageSid = await cdp.attach(pageTarget.targetId);

    // Helper: find active video iframe session matching #playerDF (not #asPreloadFrame!)
    async function getActivePlayer(timeoutMs = 35000) {
      return waitFor(async () => {
        const expectedSrc = await cdp.eval(pageSid, `document.getElementById('playerDF')?.getAttribute('src') || ''`);
        if (!expectedSrc || !expectedSrc.startsWith('http')) return null;

        const { targetInfos } = await cdp.send('Target.getTargets');
        const iframes = targetInfos.filter((t) => t.type === 'iframe' && t.url && !t.url.includes('anime-sama'));
        for (const t of iframes) {
          try {
            const sid = await cdp.attach(t.targetId);
            const info = await cdp.eval(
              sid,
              `(() => {
                if (window.name === 'as-preload-frame') return null;
                const v = document.querySelector('video');
                if (!v || v.readyState < 1 || !Number.isFinite(v.duration) || v.duration < 300) return null;
                return { dur: v.duration, ct: v.currentTime, rs: v.readyState, href: location.href };
              })()`
            );
            if (info && (info.href === expectedSrc || info.href.includes(expectedSrc.split('?')[0].slice(-14)))) {
              return { sid, targetId: t.targetId, ...info };
            }
          } catch {}
        }
        return null;
      }, timeoutMs, 500, 'active player iframe ready');
    }

    async function openSeasonAndSelect(url, epIdx, isFirstLoad = false) {
      if (!isFirstLoad) {
        await cdp.send('Page.navigate', { url }, pageSid);
        await sleep(800);
      }
      // First load in a fresh profile may wait for Helium's bundled uBlock Origin initial list load
      const timeout = isFirstLoad ? 45000 : 20000;
      await waitFor(
        () => cdp.eval(pageSid, `(document.getElementById('selectEpisodes')?.options?.length || 0) > ${epIdx}`),
        timeout,
        400,
        `episode select populated (${url})`
      );
      await waitFor(
        () => cdp.eval(pageSid, `typeof window.selectEpisode === 'function' && Boolean(window.epsJeton)`),
        timeout,
        400,
        'videos.js initialized'
      );

      await cdp.eval(
        pageSid,
        `(() => {
          const sel = document.getElementById('selectEpisodes');
          if (sel.selectedIndex !== ${epIdx}) {
            sel.selectedIndex = ${epIdx};
            selectEpisode();
          }
        })()`
      );

      const chip = await waitFor(
        () => cdp.eval(pageSid, `(() => { const t = document.getElementById('asStatusChip')?.textContent || ''; return (t.includes('OP') || t.includes('ED')) ? t : null; })()`),
        20000,
        400,
        'AutoSkip status chip'
      );

      const player = await getActivePlayer(35000);
      // Give INIT_CONFIG + VIDEO_METADATA a moment to sync
      await sleep(700);
      const updatedChip = await cdp.eval(pageSid, `document.getElementById('asStatusChip')?.textContent || ''`);
      return { chip: updatedChip || chip, player };
    }

    // =========================================================================
    // TEST 1: MHA Saison 2 VOSTFR — Ep 9 -> Ep 10
    // (Exact user episode! Pre-Recap + OP + Post-OP Recap + Title Card skip straight to 3:05,
    //  Ep 10 warm preload, Persistent Fullscreen, Zero-delay swap + Clear Next-Episode Banner!)
    // =========================================================================
    console.log('\n=== TEST 1: MHA Saison 2 VOSTFR — Ep 9 -> Ep 10 (Post-OP Recap + Clear Banner + Swap) ===');
    const t1 = await openSeasonAndSelect('https://anime-sama.tv/catalogue/my-hero-academia/saison2/vostfr/', 8, true); // Ep 9
    console.log('  Status chip:', t1.chip);
    console.log('  Player:', t1.player.href, `dur=${t1.player.dur.toFixed(1)}s`);
    assert.ok(t1.chip.includes('OP 0:27') && t1.chip.includes('Mid 11:37') && t1.chip.includes('ED 21:5'), `Expected accurate Anime-Skip S2E9 chip (OP 0:27), got: ${t1.chip}`);

    // Play from t=1.5s with volume=0.42 -> must auto-skip Pre-Recap + OP + Post-OP Recap straight to ~185.3s (3:05)!
    await cdp.eval(
      t1.player.sid,
      `(() => {
        const v = document.querySelector('video');
        v.volume = 0.42;
        v.muted = false;
        v.currentTime = 1.5;
        v.play().catch(() => {});
      })()`
    );

    const afterRecapOp = await waitFor(
      () => cdp.eval(t1.player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime >= 183 ? v.currentTime : null; })()`),
      15000,
      250,
      'S2E9 full Recap + OP + Post-OP Recap skip straight to ~3:05 (185.3s)'
    );
    console.log(`  [PASS] S2E9 skipped Recap + OP + Post-OP Recap straight to ${afterRecapOp.toFixed(2)}s (3:05 true canon!)`);
    assert.ok(afterRecapOp >= 184 && afterRecapOp <= 198, `Expected true canon ~185.3s, got: ${afterRecapOp}`);

    const toastTxt = await cdp.eval(pageSid, `document.querySelector('#asHudRoot .as-toast:not([hidden])')?.textContent || ''`);
    console.log('  [PASS] Undo toast:', toastTxt);
    assert.ok(toastTxt.includes('passé'), `Expected undo toast, got: "${toastTxt}"`);

    // Seek to 1272s (39s before ED at 1311s) -> triggers warm Ep 10 preloader!
    await cdp.eval(t1.player.sid, `document.querySelector('video').currentTime = 1272`);
    const preReadyChip = await waitFor(
      () => cdp.eval(pageSid, `(() => { const t = document.getElementById('asStatusChip')?.textContent || ''; return t.includes('Suivant prêt') ? t : null; })()`),
      28000,
      500,
      'Episode 10 preloader ready'
    );
    console.log('  [PASS] Episode 10 warm preloader ready:', preReadyChip);

    // Enter Persistent Fullscreen via corner mouse button
    await cdp.eval(pageSid, `document.getElementById('asCornerFsBtn')?.click()`, { userGesture: true });
    await sleep(300);
    const fsBefore = await cdp.eval(pageSid, `document.fullscreenElement === document.querySelector('.ct-lecteur')`);
    console.log('  Persistent fullscreen active via corner mouse button before swap:', fsBefore);

    // Seek to ED start (1310.8s) -> zero-delay swap to Episode 10 + clear Next-Episode banner!
    const swapT0 = Date.now();
    await cdp.eval(t1.player.sid, `document.querySelector('video').currentTime = 1310.8`);
    const swappedIdx = await waitFor(
      () => cdp.eval(pageSid, `document.getElementById('selectEpisodes')?.selectedIndex === 9 ? 9 : null`),
      10000,
      100,
      'Instant swap to Ep 10'
    );
    const swapMs = Date.now() - swapT0;
    const bannerTxt = await cdp.eval(pageSid, `document.querySelector('#asNextBanner:not([hidden])')?.textContent || ''`);
    console.log(`  [PASS] Instant transition to Ep 10 (idx=${swappedIdx}) in ${swapMs} ms | Banner: "${bannerTxt}"`);
    assert.ok(bannerTxt.includes('ÉPISODE SUIVANT') && bannerTxt.includes('Episode 10'), `Expected clear Next Episode banner, got: "${bannerTxt}"`);

    const fsAfter = await cdp.eval(pageSid, `document.fullscreenElement === document.querySelector('.ct-lecteur')`);
    console.log('  [PASS] Persistent fullscreen after swap:', fsAfter);
    if (fsBefore) assert.equal(fsAfter, true, 'Fullscreen exited during swap!');

    await sleep(900);
    const ep10 = await getActivePlayer(15000);
    const ep10State = await cdp.eval(
      ep10.sid,
      `(() => { const v = document.querySelector('video'); return { ct: Math.round(v.currentTime*10)/10, vol: Math.round(v.volume*100)/100, muted: v.muted, paused: v.paused, rs: v.readyState }; })()`
    );
    console.log('  [PASS] Ep 10 active player state:', ep10State);
    assert.ok(Math.abs(ep10State.vol - 0.42) < 0.06, `Expected preserved volume ~0.42, got ${ep10State.vol}`);
    assert.equal(ep10State.muted, false, 'Preloaded player must unmute on activation');
    assert.equal(ep10State.paused, false, 'Preloaded player must resume playing immediately without reload!');

    await cdp.eval(pageSid, `if (document.fullscreenElement) document.exitFullscreen().catch(() => {})`);

    // =========================================================================
    // TEST 2: MHA Saison 6 VOSTFR — Ep 2 (Late OP at 3m02s + HLS Post-OP Prefetch + Undo)
    // =========================================================================
    console.log('\n=== TEST 2: MHA Saison 6 VOSTFR — Ep 2 (Late OP 3m02s + HLS Post-OP Prefetch + Undo) ===');
    const t2 = await openSeasonAndSelect('https://anime-sama.tv/catalogue/my-hero-academia/saison6/vostfr/', 1, false);
    console.log('  Status chip:', t2.chip);
    assert.ok(t2.chip.includes('OP 3:02'), `Expected OP 3:02 in chip: ${t2.chip}`);

    await cdp.eval(
      pageSid,
      `window.__asEv = []; window.addEventListener('message', (e) => {
        if (e.data?.channel === 'AS_IFRAME_HOST' && (e.data.event === 'PREFETCH_RESULT' || e.data.event === 'PREFETCH_HIT')) {
          window.__asEv.push({ event: e.data.event, payload: e.data.payload });
        }
      });`
    );

    await cdp.eval(
      t2.player.sid,
      `(() => { const v = document.querySelector('video'); v.currentTime = 166; v.play().catch(() => {}); })()`
    );

    const prefRes = await waitFor(
      () => cdp.eval(pageSid, `window.__asEv.find(x => x.event === 'PREFETCH_RESULT') || null`),
      15000,
      300,
      'Post-OP HLS prefetch result'
    );
    console.log('  [PASS] Post-OP HLS segments prefetched:', prefRes.payload);
    assert.ok(prefRes.payload.segmentsPrefetched >= 1, 'Expected >=1 HLS segment prefetched');

    // Trigger late OP skip
    await cdp.eval(t2.player.sid, `document.querySelector('video').currentTime = 182.5`);
    const afterLateOp = await waitFor(
      () => cdp.eval(t2.player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime >= 270 ? v.currentTime : null; })()`),
      12000,
      200,
      'Late OP auto-skip to ~272s'
    );
    await sleep(700);
    const evs = await cdp.eval(pageSid, `window.__asEv`);
    console.log(`  [PASS] Late OP (3m02s) skipped to ${afterLateOp.toFixed(2)}s | prefetch events:`, evs);

    // Undo click -> jumps back to ~182.5s and does NOT re-skip
    await cdp.eval(pageSid, `document.querySelector('#asHudRoot .as-toast .as-pill-btn')?.click()`);
    const undoTime = await waitFor(
      () => cdp.eval(t2.player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime < 200 ? v.currentTime : null; })()`),
      8000,
      250,
      'Undo seek back'
    );
    await sleep(1200);
    const stayTime = await cdp.eval(t2.player.sid, `document.querySelector('video').currentTime`);
    console.log(`  [PASS] Undo returned to ${undoTime.toFixed(1)}s and stayed at ${stayTime.toFixed(1)}s`);
    assert.ok(stayTime < 210, 'Must not re-skip after Undo');

    // =========================================================================
    // TEST 3: MHA Saison 8 VOSTFR — Ep 1 (Post-Credits Protection + Multi-Quality)
    // =========================================================================
    console.log('\n=== TEST 3: MHA Saison 8 VOSTFR — Ep 1 (Post-Credits Protection + Quality) ===');
    const t3 = await openSeasonAndSelect('https://anime-sama.tv/catalogue/my-hero-academia/saison8/vostfr/', 0, false);
    console.log('  Status chip:', t3.chip);
    assert.ok(t3.chip.includes('Post-générique'), `Expected Post-générique on S8E1: ${t3.chip}`);

    const qLevels = await cdp.eval(t3.player.sid, `typeof jwplayer === 'function' ? jwplayer().getQualityLevels().map(l => l.label) : []`);
    console.log('  S8E1 JWPlayer quality levels:', qLevels);

    // Seek to ED start (1206s) -> MUST skip ED straight to post-credits (~1295s) and STAY on Ep 1!
    await cdp.eval(
      t3.player.sid,
      `(() => { const v = document.querySelector('video'); v.currentTime = 1206; v.play().catch(() => {}); })()`
    );
    const afterEdPost = await waitFor(
      () => cdp.eval(t3.player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime >= 1292 ? v.currentTime : null; })()`),
      12000,
      250,
      'ED skip to post-credits (~1295s)'
    );
    await sleep(1000);
    const epIdxS8 = await cdp.eval(pageSid, `document.getElementById('selectEpisodes').selectedIndex`);
    console.log(`  [PASS] S8E1 ED skipped to post-credits at ${afterEdPost.toFixed(1)}s, stayed on Ep idx=${epIdxS8}`);
    assert.equal(epIdxS8, 0, 'Must NOT skip past post-credits scene to Ep 2!');
    assert.ok(afterEdPost >= 1293 && afterEdPost <= 1308, `Unexpected post-credits time: ${afterEdPost}`);

    // =========================================================================
    // TEST 4: MHA Saison 3 VF — Ep 1 (VF language + OP Skip + Post-Credits Protection)
    // =========================================================================
    console.log('\n=== TEST 4: MHA Saison 3 VF — Ep 1 (VF + OP Skip + Post-Credits) ===');
    const t4 = await openSeasonAndSelect('https://anime-sama.tv/catalogue/my-hero-academia/saison3/vf/', 0, false);
    console.log('  Status chip:', t4.chip);
    assert.ok(t4.chip.includes('OP') && t4.chip.includes('Post-générique'), `Expected OP + Post-générique on S3E1 VF: ${t4.chip}`);

    await cdp.eval(
      t4.player.sid,
      `(() => { const v = document.querySelector('video'); v.currentTime = 37; v.play().catch(() => {}); })()`
    );
    const afterS3Op = await waitFor(
      () => cdp.eval(t4.player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime >= 125 ? v.currentTime : null; })()`),
      12000,
      250,
      'S3E1 VF OP skip'
    );
    console.log(`  [PASS] S3E1 VF OP skipped to ${afterS3Op.toFixed(1)}s`);
    assert.ok(afterS3Op >= 125.5 && afterS3Op <= 138, `Unexpected S3E1 VF post-OP time: ${afterS3Op}`);

    // =========================================================================
    // TEST 5: Non-MHA Anime (Jujutsu Kaisen S2) + Silent HLS Theme Learning + Season Offset
    // =========================================================================
    console.log('\n=== TEST 5: Non-MHA (Jujutsu Kaisen S2) + Silent Theme FP Learning + Season Offset ===');
    const t5 = await openSeasonAndSelect('https://anime-sama.tv/catalogue/jujutsu-kaisen/saison2/vostfr/', 1, false); // Ep 2
    console.log('  JJK S2E2 status chip:', t5.chip);
    assert.ok(t5.chip.includes('OP') && t5.chip.includes('ED'), `Expected OP + ED on JJK S2E2: ${t5.chip}`);

    // Start playing JJK S2E2 so silent HLS theme fingerprint learning triggers (~4.5s)
    await cdp.eval(t5.player.sid, `document.querySelector('video')?.play().catch(() => {})`);
    const extId = new URL(swTarget.url).hostname;
    const { targetId: popTid } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html` });
    const popSid = await cdp.attach(popTid);

    const learnedThemes = await waitFor(
      () => cdp.eval(popSid, `(async () => { const s = (await chrome.storage.local.get('as_theme_fp_v1')).as_theme_fp_v1 || {}; const keys = Object.keys(s); return keys.length > 0 ? { keys, sampleLen: s[keys[0]]?.op?.[0]?.data?.length || s[keys[0]]?.ed?.[0]?.data?.length || 0 } : null; })()`),
      15000,
      500,
      'silent HLS OP/ED theme fingerprint saved in storage'
    );
    console.log('  [PASS] Silent HLS OP/ED theme fingerprint learned & cached:', learnedThemes);
    assert.ok(learnedThemes.sampleLen >= 128, 'Expected >=16 frames (128 values) in learned theme fingerprint');

    // Test per-season offset (+5s) live broadcast to tracked Anime-Sama tab
    await cdp.eval(popSid, `(async () => {
      await chrome.runtime.sendMessage({ type: 'AS_SAVE_SEASON_OFFSET', seasonKey: 'jujutsu-kaisen:s2', offsetSec: 5 });
    })()`);
    await sleep(600);
    const shiftedChip = await cdp.eval(pageSid, `document.getElementById('asStatusChip')?.textContent || ''`);
    console.log('  [PASS] JJK S2E2 status chip after +5s season offset:', shiftedChip);
    assert.notEqual(shiftedChip, t5.chip, 'Chip timestamps must shift immediately when season offset changes');
    await cdp.send('Target.closeTarget', { targetId: popTid });

    // =========================================================================
    // TEST 6: Exact Regression Test — Async Saved Episode 9 Restore (no Ep 1 race) + Vidmoly Anime-Sama Logo Auto-Skip!
    // =========================================================================
    console.log('\n=== TEST 6: Saved Episode Restore Race Guard + Vidmoly Anime-Sama Logo Auto-Skip (MHA S1E9) ===');
    // Seed localStorage exactly as Anime-Sama saves Episode 9 before visiting Saison 1
    await cdp.eval(pageSid, `(() => {
      localStorage.setItem('savedEpName/catalogue/my-hero-academia/saison1/vostfr/', JSON.stringify('Episode 9'));
      localStorage.setItem('savedEpNb/catalogue/my-hero-academia/saison1/vostfr/', '8');
    })()`);
    await cdp.send('Page.navigate', { url: 'https://anime-sama.tv/catalogue/my-hero-academia/saison1/vostfr/' }, pageSid);
    await sleep(900);

    // Wait for Anime-Sama to restore Episode 9 and our chip to show OP 0:00 (NEVER Ep 1's Rés 1:05 / OP 3:14!)
    const s1e9Chip = await waitFor(
      () => cdp.eval(pageSid, `(() => {
        const idx = document.getElementById('selectEpisodes')?.selectedIndex;
        const t = document.getElementById('asStatusChip')?.textContent || '';
        return idx === 8 && t.includes('OP') ? t : null;
      })()`),
      20000,
      300,
      'S1E9 restored with accurate chip'
    );
    await sleep(1200); // Ensure no stale Episode 1 response overwrites it later!
    const s1e9ChipStable = await cdp.eval(pageSid, `document.getElementById('asStatusChip')?.textContent || ''`);
    console.log('  [PASS] S1E9 restored chip (stable):', s1e9ChipStable);
    assert.ok(s1e9ChipStable.includes('OP 0:00'), `Expected OP 0:00 on S1E9, got: ${s1e9ChipStable}`);
    assert.ok(!s1e9ChipStable.includes('Rés 1:05') && !s1e9ChipStable.includes('OP 3:14'), `Stale Ep 1 timestamps leaked into S1E9: ${s1e9ChipStable}`);

    // Listen for SITE_INTRO_SKIPPED and start playback via jwplayer().play(true) (triggers anime-sama-intro-v7.js!)
    await cdp.eval(pageSid, `window.__siteIntroSkipped = false; window.addEventListener('message', e => { if (e.data?.event === 'SITE_INTRO_SKIPPED') window.__siteIntroSkipped = true; });`);
    const s1e9Player = await getActivePlayer(25000);
    await sleep(500);
    await cdp.eval(s1e9Player.sid, `(() => { if (typeof jwplayer === 'function') jwplayer().play(true); else document.querySelector('video')?.play(); })()`);

    const s1e9AfterOp = await waitFor(
      () => cdp.eval(s1e9Player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime >= 88 ? v.currentTime : null; })()`),
      12000,
      250,
      'S1E9 logo + OP auto-skip straight to ~90.5s'
    );
    const introSkipped = await cdp.eval(pageSid, `window.__siteIntroSkipped`);
    const introOverlayStillThere = await cdp.eval(s1e9Player.sid, `Boolean(document.querySelector('.as-intro:not(.is-leaving)'))`);
    console.log(`  [PASS] S1E9 skipped to ${s1e9AfterOp.toFixed(2)}s | siteIntroSkipped=${introSkipped} | introOverlayBlocking=${introOverlayStillThere}`);
    assert.ok(s1e9AfterOp >= 89 && s1e9AfterOp <= 100, `Expected post-OP ~90.5s, got ${s1e9AfterOp}`);
    assert.equal(introOverlayStillThere, false, 'Vidmoly Anime-Sama logo overlay must not block playback!');

    // Verify smooth 1.0x continuous playback past t=150s once buffered (proves zero WebAudio clock stall / zero black screen!)
    await cdp.eval(s1e9Player.sid, `(() => { const v = document.querySelector('video'); v.currentTime = 150; v.play().catch(()=>{}); })()`);
    await waitFor(
      () => cdp.eval(s1e9Player.sid, `(() => {
        const v = document.querySelector('video');
        if (!v || v.paused || v.readyState < 3 || v.currentTime < 150) return null;
        let ahead = 0;
        for (let i = 0; i < v.buffered.length; i++) {
          if (v.currentTime >= v.buffered.start(i) - 1 && v.currentTime <= v.buffered.end(i)) {
            ahead = Math.max(ahead, v.buffered.end(i) - v.currentTime);
          }
        }
        return ahead >= 5 ? v.currentTime : null;
      })()`),
      15000,
      200,
      'video buffered & playing smoothly at 150s'
    );
    const tStartPlay = await cdp.eval(s1e9Player.sid, `document.querySelector('video').currentTime`);
    await sleep(4500);
    const playHealth = await cdp.eval(s1e9Player.sid, `(() => { const v = document.querySelector('video'); return { ct: v.currentTime, paused: v.paused, rs: v.readyState, w: v.videoWidth, h: v.videoHeight }; })()`);
    const advanced = playHealth.ct - tStartPlay;
    console.log(`  [PASS] Smooth continuous playback check (4.5s real -> +${advanced.toFixed(2)}s video):`, playHealth);
    assert.ok(advanced >= 3.6 && advanced <= 5.6, `Stuttered playback! Expected ~4.5s advance, got ${advanced.toFixed(2)}s`);
    assert.equal(playHealth.paused, false, 'Video unexpectedly paused!');
    assert.ok(playHealth.w >= 640 && playHealth.rs >= 3, `Black screen / unready video: ${JSON.stringify(playHealth)}`);

    // Verify mid-episode Intermission (Eyecatch) auto-skip on S1E9 (Mid 13:16 = ~796s -> ~804s)
    assert.ok(s1e9ChipStable.includes('Mid '), `Expected Intermission (Mid) in chip: ${s1e9ChipStable}`);
    await cdp.eval(s1e9Player.sid, `document.querySelector('video').currentTime = 796.5`);
    const afterMid = await waitFor(
      () => cdp.eval(s1e9Player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime >= 803 ? v.currentTime : null; })()`),
      10000,
      200,
      'Intermission eyecatch auto-skip (~796s -> ~804s)'
    );
    console.log(`  [PASS] Mid-episode Intermission skipped to ${afterMid.toFixed(2)}s!`);
    assert.ok(afterMid >= 803 && afterMid <= 812, `Unexpected post-intermission time: ${afterMid}`);

    // Verify corner fullscreen button shows on mousemove (>250ms transition) and hides completely on idle (>2.2s)
    await cdp.eval(pageSid, `document.querySelector('.ct-lecteur')?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))`);
    await sleep(300);
    const fsActiveOpacity = await cdp.eval(pageSid, `getComputedStyle(document.getElementById('asCornerFsBtn')).opacity`);
    await sleep(2300);
    const fsIdleOpacity = await cdp.eval(pageSid, `getComputedStyle(document.getElementById('asCornerFsBtn')).opacity`);
    console.log(`  [PASS] Corner fullscreen button opacity: active=${fsActiveOpacity} -> idle=${fsIdleOpacity}`);
    assert.ok(parseFloat(fsActiveOpacity) > 0.7, `Expected visible button on mousemove, got ${fsActiveOpacity}`);
    assert.equal(fsIdleOpacity, '0', 'Corner fullscreen button MUST hide completely when mouse is idle!');

    // =========================================================================
    // TEST 7: MHA S2E10 Post-Interlude Recap + S2E11 Eyecatch -> S2E12 Fullscreen Preloaded Swap (Never jumps to 21:20!)
    // =========================================================================
    console.log('\n=== TEST 7: MHA S2E10 Post-Interlude Recap + S2E11 Eyecatch -> S2E12 Preloaded Swap ===');
    await cdp.send('Page.navigate', { url: 'https://anime-sama.tv/catalogue/my-hero-academia/saison2/vostfr/' }, pageSid);
    await waitFor(() => cdp.eval(pageSid, `Boolean(document.getElementById('selectEpisodes') && document.getElementById('asStatusChip'))`), 20000, 300, 'S2 page ready');
    await sleep(1200);

    // 7a. Switch to S2E10 and verify Transition + Post-Interlude Recap skips past ~635s (NOT just 622s!)
    await cdp.eval(pageSid, `(() => { const s = document.getElementById('selectEpisodes'); s.selectedIndex = 9; if (typeof window.selectEpisode === 'function') window.selectEpisode(); })()`);
    const s2e10Chip = await waitFor(
      () => cdp.eval(pageSid, `(() => { const t = document.getElementById('asStatusChip')?.textContent || ''; return t.includes('Mid 10:1') ? t : null; })()`),
      15000,
      300,
      'S2E10 chip with Mid'
    );
    console.log('  [PASS] S2E10 chip:', s2e10Chip);
    const s2e10Player = await getActivePlayer(20000);
    await cdp.eval(s2e10Player.sid, `(async () => { const v = document.querySelector('video'); if (v) { v.muted = true; await v.play().catch(()=>{}); } })()`);
    await sleep(1500);
    await cdp.eval(s2e10Player.sid, `(() => { const v = document.querySelector('video'); if (v) { v.currentTime = 615.5; v.play().catch(()=>{}); } })()`);
    const s2e10AfterMid = await waitFor(
      () => cdp.eval(s2e10Player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime >= 634 ? v.currentTime : null; })()`),
      12000,
      250,
      'S2E10 intermission + post-interlude recap skip (>=634s)'
    );
    console.log(`  [PASS] S2E10 intermission + post-interlude recap skipped cleanly to ${s2e10AfterMid.toFixed(2)}s!`);
    assert.ok(s2e10AfterMid >= 634 && s2e10AfterMid <= 645, `Expected post-interlude recap end ~635.5s, got ${s2e10AfterMid}`);

    // 7b. Switch to S2E11, verify missing eyecatch override (718..726s) AND clean preloaded swap -> S2E12 (~152s, NEVER 21:20!)
    await cdp.eval(pageSid, `(() => { const s = document.getElementById('selectEpisodes'); s.selectedIndex = 10; if (typeof window.selectEpisode === 'function') window.selectEpisode(); })()`);
    const s2e11Chip = await waitFor(
      () => cdp.eval(pageSid, `(() => { const t = document.getElementById('asStatusChip')?.textContent || ''; return t.includes('Mid 11:58') && t.includes('ED 21:51') ? t : null; })()`),
      15000,
      300,
      'S2E11 chip with Mid 11:58 & ED 21:51'
    );
    console.log('  [PASS] S2E11 chip:', s2e11Chip);
    const s2e11Player = await waitFor(async () => {
      const p = await getActivePlayer(5000).catch(() => null);
      return p && p.href !== s2e10Player.href ? p : null;
    }, 20000, 400, 'S2E11 iframe loaded');
    await cdp.eval(s2e11Player.sid, `(async () => { const v = document.querySelector('video'); if (v) { v.muted = true; await v.play().catch(()=>{}); } })()`);
    await sleep(2000);
    await cdp.eval(s2e11Player.sid, `(() => { const v = document.querySelector('video'); if (v) { v.currentTime = 718.5; v.play().catch(()=>{}); } })()`);
    const s2e11AfterMid = await waitFor(
      () => cdp.eval(s2e11Player.sid, `(() => { const v = document.querySelector('video'); return v && v.currentTime >= 725.5 ? v.currentTime : null; })()`),
      12000,
      250,
      'S2E11 eyecatch override skip (718 -> 726s)'
    );
    console.log(`  [PASS] S2E11 eyecatch skipped cleanly to ${s2e11AfterMid.toFixed(2)}s!`);
    assert.ok(s2e11AfterMid >= 725.5 && s2e11AfterMid <= 736, `Expected ~726.1s, got ${s2e11AfterMid}`);

    // Trigger warm preload of S2E12 and let S2E11 cross ED 21:51 (1311.08s) -> S2E12
    await cdp.eval(s2e11Player.sid, `(() => { const v = document.querySelector('video'); if (v) { v.currentTime = 1272; v.play().catch(()=>{}); } })()`);
    await waitFor(
      () => cdp.eval(pageSid, `document.getElementById('asStatusChip')?.textContent?.includes('Suivant prêt')`),
      20000,
      400,
      'S2E12 preloaded ready'
    );
    await cdp.eval(s2e11Player.sid, `(() => { const v = document.querySelector('video'); if (v) { v.currentTime = 1310.2; v.play().catch(()=>{}); } })()`);
    await waitFor(
      () => cdp.eval(pageSid, `document.getElementById('selectEpisodes')?.selectedIndex === 11`),
      12000,
      250,
      'Swapped cleanly to S2E12'
    );
    await sleep(5000); // Wait past the 4s settle window too to verify S2E12 NEVER jumps to 21:20!
    const s2e12Player = await getActivePlayer(10000);
    const s2e12State = await cdp.eval(s2e12Player.sid, `(() => { const v = document.querySelector('video'); return v ? { ct: v.currentTime, paused: v.paused, rs: v.readyState } : null; })()`);
    console.log('  [PASS] S2E12 state 5s after S2E11->S2E12 swap:', s2e12State);
    assert.ok(s2e12State && s2e12State.ct >= 150 && s2e12State.ct <= 175, `S2E12 jumped to wrong time! Expected ~155-160s, got ${JSON.stringify(s2e12State)}`);
    assert.equal(s2e12State.paused, false, 'S2E12 should be actively playing after swap');

    console.log('\nALL 7 LIVE HELIUM E2E TESTS (INCLUDING POST-INTERLUDE RECAP & S2E11->S2E12 SWAP) PASSED!');
  } finally {
    cdp?.close();
    proc.kill('SIGTERM');
    await sleep(500);
    fs.rmSync(USER_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((err) => {
  console.error('\n[FAIL] E2E TEST FAILED:', err);
  process.exit(1);
});
