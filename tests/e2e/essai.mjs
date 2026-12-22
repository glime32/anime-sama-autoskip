// Essai réel dans un Helium sans fenêtre, muet, au profil jetable (aucune position de reprise gardée).
//   node tests/e2e/essai.mjs my-hero-academia/saison2 19:576:3 16:612:32
// Chaque étape : épisode:position de départ:secondes de lecture. MAJ recharge l'extension en pleine lecture.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [serie, ...plan] = process.argv.slice(2);
const ext = process.env.EXT || path.resolve(import.meta.dirname, '../..');
const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-essai-'));
const port = 19000 + (process.pid % 900);
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const debut = Date.now();
const dire = (...a) => console.log(`${Math.round((Date.now() - debut) / 1000)}s`, ...a);

fs.mkdirSync(`${profil}/Default`);
fs.writeFileSync(`${profil}/Default/Preferences`, JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
spawn('/usr/bin/helium-browser', [
  `--user-data-dir=${profil}`, `--remote-debugging-port=${port}`,
  `--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
  '--headless=new', '--mute-audio', '--no-first-run', '--autoplay-policy=no-user-gesture-required',
  '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
  'about:blank'
], { stdio: 'ignore', detached: true });

function finir(code) {
  try { execFileSync('pkill', ['-9', '-f', `user-data-dir=${profil}`]); } catch {}
  fs.rmSync(profil, { recursive: true, force: true, maxRetries: 5 });
  process.exit(code);
}
setTimeout(() => { dire('temps écoulé'); finir(1); }, 100000);

async function connecter() {
  for (let i = 0; i < 60; i++) {
    await attendre(200);
    try { return (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch {}
  }
  throw new Error("Helium n'a pas démarré");
}

try {
  const ws = new WebSocket(await connecter());
  await new Promise((r) => { ws.onopen = r; });
  let n = 0;
  const attentes = {};
  const sessions = {};
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      if ((d.url || d.stackTrace?.callFrames?.[0]?.url || '').startsWith('chrome-extension')) dire('ERREUR', d.exception?.description || d.text);
    }
    attentes[m.id]?.(m.result);
  };
  const cdp = (method, params = {}, sessionId) => new Promise((r) => {
    const id = ++n;
    attentes[id] = r;
    ws.send(JSON.stringify({ id, method, params, sessionId }));
    setTimeout(r, 9000);
  });
  const cibles = async () => (await cdp('Target.getTargets')).targetInfos;
  const entrer = async (t) => {
    if (!sessions[t.targetId]) {
      sessions[t.targetId] = (await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
      await cdp('Runtime.enable', {}, sessions[t.targetId]);
    }
    return sessions[t.targetId];
  };
  const js = async (s, expression) =>
    (await cdp('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression }, s))?.result?.value;

  const fond = await entrer((await cibles()).find((t) => t.type === 'service_worker' && t.url.includes('service-worker')));
  const page = await entrer((await cibles()).find((t) => t.type === 'page'));
  await cdp('Page.navigate', { url: `https://anime-sama.tv/catalogue/${serie}/vostfr/` }, page);
  const bandeau = () => js(page, `[...document.querySelectorAll('.as-chip-text')].map((e) => e.textContent).join(' // ')`);
  for (let i = 0; i < 80 && !(await bandeau())?.includes('OP'); i++) await attendre(500);

  const lecteur = async () => {
    const src = await js(page, `document.getElementById('playerDF')?.src`);
    const t = (await cibles()).find((c) => c.type === 'iframe' && c.url === src);
    return t && entrer(t);
  };

  for (const etape of plan) {
    if (etape === 'MAJ') {
      const f = `${ext}/manifest.json`;
      const avant = fs.readFileSync(f, 'utf8');
      const m = JSON.parse(avant);
      m.version += '.1';
      fs.writeFileSync(f, JSON.stringify(m));
      cdp('Runtime.evaluate', { expression: 'chrome.runtime.reload()' }, fond);
      await attendre(6000);
      fs.writeFileSync(f, avant);
      dire('mise à jour |', await bandeau());
      continue;
    }
    const [ep, position, duree] = etape.split(':').map(Number);
    // Le site remet parfois l'épisode 1 pendant son démarrage
    for (let calme = 0; calme < 6; calme++) {
      const change = await js(page, `(() => {
        const s = document.getElementById('selectEpisodes');
        if (s.selectedIndex === ${ep - 1}) return false;
        s.selectedIndex = ${ep - 1};
        s.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (change) calme = -1;
      await attendre(1000);
    }
    let l;
    let pret = false;
    for (let i = 0; i < 80 && !pret; i++) {
      l = await lecteur();
      pret = l && (await js(l, `document.querySelector('video')?.readyState >= 1`));
      if (l && !pret) await js(l, `void document.querySelector('video')?.play()`);
      if (!pret) await attendre(500);
    }
    if (!pret) {
      dire(`épisode ${ep} : le lecteur ne répond pas`, l ? '(vidéo pas chargée)' : '(cadre absent)');
      continue;
    }
    await js(l, `(() => {
      const v = document.querySelector('video');
      v.muted = true;
      v.play();
      if (window.sauts) return;
      window.sauts = [];
      let t = v.currentTime;
      v.addEventListener('timeupdate', () => {
        if (Math.abs(v.currentTime - t) > 2.5) sauts.push(t.toFixed(1) + '→' + v.currentTime.toFixed(1));
        t = v.currentTime;
      });
    })()`);
    if (position) {
      await attendre(2500);
      await js(l, `document.querySelector('video').currentTime = ${position}`);
    }
    await attendre(duree * 1000);
    dire(`épisode ${ep} |`, await bandeau(), '| à', await js(l, `document.querySelector('video').currentTime.toFixed(1)`), '| sauts', (await js(l, 'sauts')).join(' '));
  }
  finir(0);
} catch (e) {
  dire('échec', e.message);
  finir(1);
}
