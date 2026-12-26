// Pubs d'un épisode ouvert sur un téléphone imité, uBlock d'Helium éteint : combien de scripts de régie passent, combien de
// fenêtres s'ouvrent au toucher, et quand vient la première image.
//   node tests/e2e/ads.mjs faux regie|page                       sans réseau : pub venue d'une régie, ou du lecteur lui-même
//   node tests/e2e/ads.mjs jujutsu-kaisen/saison1 Uqload     la vraie page
// EXT : l'extension à essayer (celle-ci sinon, « aucune » pour rien) ; ORDI=1 : à la souris, en grand ; IMAGE : une capture
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const [quoi, choix = 'regie'] = process.argv.slice(2);
const faux = quoi === 'faux';
const ordi = Boolean(process.env.ORDI);
const TOUCHERS = Number(process.env.TOUCHERS || 5);
const SITE = 'https://anime-sama.tv';
const url = `${SITE}/catalogue/${faux ? 'my-hero-academia/saison4' : quoi}/vostfr/`;
const options = ['--disable-component-update', '--disable-background-networking'];
if (!ordi) options.push('--user-agent=Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36');

// Ce que fait une régie : une fausse case par-dessus la vidéo, et à chaque toucher une façon différente d'ouvrir sa page
const REGIE = `(() => {
  const pub = 'https://regie-ailleurs.example/gagne';
  const lien = () => Object.assign(document.createElement('a'), { href: pub, target: '_blank' });
  const facons = [
    () => open(pub), () => lien().click(), () => lien().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })),
    () => { const f = document.createElement('iframe'); document.body.append(f); f.contentWindow.open(pub); },
    () => { const f = document.createElement('iframe'); document.body.append(f); const a = f.contentDocument.createElement('a'); a.href = pub; a.target = '_blank'; f.contentDocument.body.append(a); a.click(); }
  ];
  let n = 0;
  addEventListener('click', () => { try { facons[n++ % facons.length](); } catch {} }, true);
  addEventListener('DOMContentLoaded', () => { const c = lien(); c.className = 'pub-regie'; c.textContent = 'Je ne suis pas un robot'; c.style.cssText = 'position:fixed;inset:0;background:#fff;z-index:9'; c.addEventListener('click', () => c.remove()); document.body.append(c); });
})();`;
const LECTEUR = `<!doctype html><meta charset="utf-8"><body style="margin:0">
${choix === 'page' ? `<script>${REGIE}</script>` : '<script src="https://regie-du-jour.example/r.js"></script>'}
<script src="https://cdnjs.cloudflare.com/lecteur.js"></script>`;
const BIBLIOTHEQUE = `document.body.insertAdjacentHTML('beforeend', '<video src="/v.mp4" muted style="width:100%;height:100vh"></video>');
const v = document.querySelector('video'); v.onclick = () => v.paused ? v.play() : v.pause();`;
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>My Hero Academia</title><body>
<div class="ad-container">Pub</div><div id="titreOeuvre">My Hero Academia</div><select id="selectEpisodes"><option>Episode 1</select><select id="selectLecteurs"><option>Lecteur 1</select>
<div class="ct-lecteur"><iframe id="playerDF" src="https://uqload.vc/e/1" allowfullscreen allow="autoplay; fullscreen" style="width:100%;height:220px"></iframe></div>
<div id="blocBottom"><div class="ad-container"><iframe src="/pub/cadre-btag.html"></iframe></div></div><div id="pubCollee">Pub</div>`;

let serveur;
if (faux) {
  const tls = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-pubs-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', `${tls}/cle`, '-out', `${tls}/cert`], { stdio: 'ignore' });
  const video = fs.readFileSync(process.env.VIDEO || path.join(os.homedir(), 'banc-autoskip/local/v.mp4'));
  serveur = https.createServer({ key: fs.readFileSync(`${tls}/cle`), cert: fs.readFileSync(`${tls}/cert`) }, (req, res) => {
    const hote = req.headers.host;
    if (req.url === '/v.mp4') {
      const [, de, a] = /bytes=(\d+)-(\d*)/.exec(req.headers.range || 'bytes=0-');
      const fin = Math.min(a ? Number(a) : Infinity, video.length - 1);
      res.writeHead(206, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-range': `bytes ${de}-${fin}/${video.length}`, 'content-length': fin - de + 1 });
      return res.end(video.subarray(Number(de), fin + 1));
    }
    const corps = { [`anime-sama.tv${new URL(url).pathname}`]: PAGE, 'anime-sama.tv/pub/cadre-btag.html': 'Pub', 'uqload.vc/e/1': LECTEUR, 'regie-du-jour.example/r.js': REGIE, 'cdnjs.cloudflare.com/lecteur.js': BIBLIOTHEQUE, 'regie-ailleurs.example/gagne': 'Pub' }[hote + req.url];
    res.writeHead(corps ? 200 : 404, { 'content-type': req.url.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' });
    res.end(corps || '');
  });
  await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
  options.push(`--host-resolver-rules=MAP * 127.0.0.1:${serveur.address().port}`, '--ignore-certificate-errors');
}

const ext = process.env.EXT || path.resolve(import.meta.dirname, '../..');
const h = await ouvrirHelium({ extension: ext === 'aucune' ? null : path.resolve(ext), limiteSec: 70, options });
const { js, page, cdp } = h;
const cadres = new Map();
const scripts = new Map();
const fenetres = [];
const domaine = (hote) => hote.split('.').slice(-2).join('.');
const CONNUS = /(^|\.)(jwpcdn\.com|gstatic\.com|staticmoly\.me|vidmoly\.me|cdnjs\.cloudflare\.com|jsdelivr\.net)$/;
let ouvert = false;
h.ecouter(({ method, params: p, sessionId }) => {
  if (method === 'Target.targetCreated' && ouvert && p.targetInfo.type === 'page') fenetres.push(p.targetInfo.targetId);
  if (method === 'Target.attachedToTarget') {
    cadres.set(p.sessionId, p.targetInfo);
    cdp('Network.enable', {}, p.sessionId);
    cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, p.sessionId);
    cdp('Runtime.runIfWaitingForDebugger', {}, p.sessionId);
  }
  if (method === 'Target.detachedFromTarget') cadres.delete(p.sessionId);
  if (method === 'Network.requestWillBeSent' && p.type === 'Script' && /^https?:/.test(p.request.url)) {
    const de = URL.canParse(p.documentURL) ? new URL(p.documentURL) : null, vers = new URL(p.request.url).hostname;
    const duSite = de?.hostname.endsWith('anime-sama.tv') && !de.pathname.startsWith('/pub/');
    if (de && !duSite && domaine(de.hostname) !== domaine(vers) && !CONNUS.test(vers)) scripts.set(sessionId + p.requestId, vers);
  }
  if (method === 'Network.loadingFailed') scripts.delete(sessionId + p.requestId);
});

const etat = async () => {
  let images = 0, s = 0;
  for (const [ses, t] of cadres) if (t.type === 'iframe') {
    const v = await js(ses, `(() => { const v = document.querySelector('video'); return v ? [v.getVideoPlaybackQuality().totalVideoFrames * (v.currentTime > 0), v.currentTime] : null; })()`, 1200);
    if (v?.[1] > s) [images, s] = v;
  }
  return { images, s };
};
const toucher = async () => {
  const [x, y] = JSON.parse(await js(page, `(() => { const b = document.querySelector('#playerDF').getBoundingClientRect(); return JSON.stringify([b.x + b.width / 2, b.y + b.height / 2]); })()`));
  if (ordi) for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, page, 3000);
  else for (const [type, touchPoints] of [['touchStart', [{ x, y }]], ['touchEnd', []]]) { await cdp('Input.dispatchTouchEvent', { type, touchPoints }, page, 3000); await attendre(50); }
};

let raison = 0;
try {
  await h.aller('chrome://extensions');
  await attendre(1000);
  await js(page, `chrome.management.setEnabled('blockjmkbacgjkknlgpkjjiijinjdanf', false).then(() => 1, () => 0)`);
  await cdp('Target.setDiscoverTargets', { discover: true });
  await cdp('Network.enable', {}, page);
  await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, page);
  if (!ordi) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: 412, height: 900, deviceScaleFactor: 1, mobile: true }, page);
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, page);
  }
  ouvert = true;
  const depart = Date.now();
  await h.aller(url);
  for (let i = 0; i < 40 && !(await js(page, `!!document.querySelector('#playerDF')?.src`)); i++) await attendre(150);
  if (!faux) {
    await attendre(1500);
    const pris = await js(page, `(() => { const l = document.querySelector('#selectLecteurs'); const i = [...l.options].findIndex((o) => o.text.includes('${choix}')); if (i < 0) return ''; l.selectedIndex = i; l.dispatchEvent(new Event('change', { bubbles: true })); return l.options[i].text; })()`);
    if (!pris) console.log('pas de lecteur', choix);
  }
  await js(page, `document.querySelector('#playerDF').scrollIntoView({ block: 'center' })`);
  await attendre(faux ? 1500 : 4500);
  if (process.env.IMAGE) fs.writeFileSync(process.env.IMAGE, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, page)).data, 'base64'));

  // Un toucher toutes les deux secondes et demie, comme quelqu'un qui insiste ; la fenêtre ouverte est fermée aussitôt
  let premiere = null, touchers = 0;
  for (let i = 0; i < TOUCHERS; i++) {
    if (premiere === null && (await etat()).images) premiere = { ms: Date.now() - depart, touchers };
    await toucher();
    touchers++;
    await attendre(700);
    for (const id of fenetres) await cdp('Target.closeTarget', { targetId: id }, undefined, 1000);
    await cdp('Page.bringToFront', {}, page, 1000);
    for (let k = 0; k < 6 && premiere === null; k++) { if ((await etat()).images) premiere = { ms: Date.now() - depart, touchers }; else await attendre(250); }
  }
  const lecteur = await js(page, `document.querySelector('#selectLecteurs')?.selectedOptions[0]?.text`);
  const bannieres = await js(page, `[...document.querySelectorAll('.ad-container, #pubCollee, #blocBottom')].filter((e) => e.getClientRects().length).length`);
  const encore = await js(page, `location.href`);
  const regies = [...new Set(scripts.values())];
  console.log(JSON.stringify({ lecteur, bannieres, scriptsDeRegie: scripts.size, fenetres: new Set(fenetres).size, premiereImage: premiere && `${(premiere.ms / 1000).toFixed(1)} s, ${premiere.touchers} toucher(s)`, lue: `${(await etat()).s.toFixed(1)} s`, regies: regies.slice(0, 8) }));
  raison = bannieres || scripts.size || fenetres.length || !premiere || encore !== url ? 1 : 0;
  console.log(raison ? 'RATÉ' : 'bon');
} finally {
  serveur?.close();
  h.fermer();
  process.exit(raison);
}
