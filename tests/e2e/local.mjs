// Mise à jour pendant une page ouverte, dans un vrai Helium, sans réseau : faux site et petite vidéo servis ici, toutes les
// adresses y sont renvoyées. Ne dit rien des vrais lecteurs ni du vrai site.
//   node tests/e2e/local.mjs CAS DOSSIER_AVANT DOSSIER_APRES
//   CAS : ouverte (onglet vivant), gelee (onglet gelé pendant la mise à jour), refus (page impossible à reprendre)
//         pause : l'épisode est en pause quand une version neuve arrive, pour AutoSkip et pour une autre extension de la maison
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const [cas, avant, apres] = process.argv.slice(2);
const VIDEO = process.env.VIDEO || path.join(os.homedir(), 'banc-autoskip/local/v.mp4');
const DEPART = Number(process.env.EP || 8);
const SAISON = '/catalogue/my-hero-academia/saison4/vostfr/';
const donnees = JSON.parse(fs.readFileSync(`${apres}/src/data/38408.json`, 'utf8')).episodes;
const suite = donnees[DEPART + 1].found;

const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const verifier = (nom, bon, vu) => { dire(bon ? 'bon ' : 'RATÉ', nom, '|', JSON.stringify(vu)); if (!bon) process.exitCode = 1; };

const PAGE = `<!doctype html><meta charset="utf-8"><title>My Hero Academia</title><body>
<div id="titreOeuvre">My Hero Academia</div><select id="selectEpisodes"></select><select id="selectLecteurs"></select>
<button id="nextEpisode">Suivant</button><div id="ctLecteurInfos"></div>
<div class="ct-lecteur" style="width:960px;height:540px"><iframe id="playerDF" allowfullscreen allow="autoplay; fullscreen" style="width:100%;height:100%"></iframe></div>
<script>
var lecteursInfos = { 'uqload.vc': { nom: 'Uqload', hd: true }, 'ansembed.net': { nom: 'Vidmoly', hd: true }, 'voe.sx': { nom: 'VOE', hd: false } }, epsMeta = {};
var hotes = ['uqload.vc', 'ansembed.net', 'voe.sx'];
hotes.forEach((h, k) => { window['eps' + (k + 1)] = Array.from({ length: 25 }, (_, i) => 'https://' + h + '/e/' + (i + 1)); });
const E = document.getElementById('selectEpisodes'), L = document.getElementById('selectLecteurs');
for (let i = 1; i <= 25; i++) E.add(new Option('Episode ' + i));
hotes.forEach((_, k) => L.add(new Option('Lecteur ' + (k + 1))));
E.selectedIndex = Number(localStorage['savedEpNb' + location.pathname] ?? ${DEPART - 1});
function placer() { document.getElementById('playerDF').src = window['eps' + (L.selectedIndex + 1)][E.selectedIndex]; localStorage['savedEpNb' + location.pathname] = E.selectedIndex; }
var selectEpisode = placer, selectLecteur = placer;
var nextEp = () => { E.selectedIndex++; placer(); };
E.onchange = placer; L.onchange = placer; document.getElementById('nextEpisode').onclick = nextEp;
window.tics = 0; setInterval(() => tics++, 100);
placer();
</script>`;
const LECTEUR = `<!doctype html><meta charset="utf-8"><body style="margin:0"><video src="/v.mp4" controls style="width:100%;height:100vh"></video>`;

const tls = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-local-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', `${tls}/cle`, '-out', `${tls}/cert`], { stdio: 'ignore' });
const taille = fs.statSync(VIDEO).size;
const ailleurs = new Set();
const serveur = https.createServer({ key: fs.readFileSync(`${tls}/cle`), cert: fs.readFileSync(`${tls}/cert`) }, (req, res) => {
  const hote = req.headers.host || '';
  const html = (t) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(t); };
  if (hote === 'anime-sama.tv' && req.url.startsWith(SAISON)) return html(PAGE);
  if (/^(uqload\.vc|ansembed\.net|voe\.sx)$/.test(hote)) {
    if (req.url.startsWith('/e/')) { dire('  serveur :', hote + req.url); req.on('close', () => { if (!res.writableEnded) dire('  coupé :', req.url); }); return html(LECTEUR); }
    if (req.url === '/v.mp4') {
      const [, a, b] = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '') || [null, 0, ''];
      const de = Number(a);
      const a2 = b ? Number(b) : taille - 1;
      res.writeHead(req.headers.range ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': a2 - de + 1, ...(req.headers.range ? { 'content-range': `bytes ${de}-${a2}/${taille}` } : {}) });
      return fs.createReadStream(VIDEO, { start: de, end: a2 }).on('error', () => res.destroy()).pipe(res);
    }
  }
  if (!/^(anime-sama\.tv|uqload\.vc|ansembed\.net|voe\.sx)$/.test(hote)) ailleurs.add(hote);
  res.writeHead(404); res.end();
});
await new Promise((r) => serveur.listen(0, '127.0.0.1', r));

const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-maj-'));
const poser = (de) => { for (const f of ['src', 'icons', 'manifest.json']) fs.cpSync(`${de}/${f}`, `${dossier}/${f}`, { recursive: true }); };
poser(avant);
// L'autre extension : seulement la recharge commune, tournée vers cet AutoSkip-ci
const idDe = (d) => [...createHash('sha256').update(d).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
const autre = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-autre-'));
const poserAutre = (v) => fs.writeFileSync(`${autre}/manifest.json`, JSON.stringify({ manifest_version: 3, name: 'autre', version: v, permissions: ['alarms', 'storage', 'tabs'], background: { service_worker: 'autre.js' } }));
if (cas === 'pause') {
  const commun = fs.readFileSync(process.env.COMMUN || path.join(os.homedir(), 'claude/tools/recharge-seule/recharge-seule.js'), 'utf8');
  fs.writeFileSync(`${autre}/autre.js`, commun.replace(/(AUTOSKIP = ')[a-p]{32}/, `$1${idDe(dossier)}`));
  poserAutre('1.0');
}
const h = await ouvrirHelium({
  extension: cas === 'pause' ? `${dossier},${autre}` : dossier, limiteSec: 115, lectureLibre: false, surErreur: (e) => dire('ERREUR', String(e).slice(0, 300)),
  options: [...(cas === 'muette' ? ['--autoplay-policy=user-gesture-required'] : []), `--host-resolver-rules=MAP * 127.0.0.1:${serveur.address().port}`, '--ignore-certificate-errors', '--disable-component-update', '--disable-background-networking']
});
const { js, page, cdp } = h;
const pastille = () => js(page, `document.getElementById('asStatusChip')?.textContent`);
const lecteur = async (sur) => {
  const src = await js(page, `document.getElementById('playerDF')?.src || document.querySelector('.ct-lecteur iframe:not(.as-preload-frame)')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && c.url === src).pop();
  if (!t) return null;
  // Un cadre rechargé garde parfois son numéro, mais plus la même liaison
  for (let essai = 0; essai < 2; essai++) {
    if (!liaisons.has(t.targetId)) {
      const { sessionId } = (await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true })) || {};
      if (!sessionId) return null;
      liaisons.set(t.targetId, sessionId);
    }
    const vu = await js(liaisons.get(t.targetId), `(() => { const v = document.querySelector('video'); if (!v) return 'rien'; ${sur || ''}; return { t: v.currentTime, joue: !v.paused, pret: v.readyState, muet: v.muted }; })()`, 1500);
    if (vu) return vu === 'rien' ? null : vu;
    liaisons.delete(t.targetId);
  }
  return null;
};
const liaisons = new Map();
// Un vrai clic au milieu du lecteur : la règle de lecture automatique du navigateur compte ce geste
const cliquer = async () => {
  const b = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...b, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, page);
};
const fond = async () => { const t = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker')); return t && h.entrer(t); };
const numero = async () => { const f = await fond(); return f && js(f, 'chrome.runtime.getManifest().version', 3000); };
const touche = async (key) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), ...(type === 'keyDown' ? { text: key } : {}) }, page); };
const episode = () => js(page, `document.getElementById('selectEpisodes')?.selectedIndex + 1`);
const plein = () => js(page, 'Boolean(document.fullscreenElement)');

try {
  await cdp('Page.enable', {}, page);
  await h.aller(`https://anime-sama.tv${SAISON}`);
  let l = null;
  for (let i = 0; i < 60 && !(l?.pret >= 2); i++) { await attendre(300); l = await lecteur(); }
  if (!l?.joue) await cliquer(); // son clic sur le premier épisode, le seul
  await attendre(1500);
  for (let i = 0; i < 40 && !/OP/.test((await pastille()) || ''); i++) await attendre(300);
  await js(page, 'window.meme = true');
  const quand = (await lecteur())?.t;
  dire('avant :', await numero(), JSON.stringify(await lecteur()), '|', await pastille());

  if (cas === 'pause') {
    const versions = async () => {
      const sw = (await h.cibles()).filter((c) => c.type === 'service_worker');
      const lu = async (fin) => { const c = sw.find((x) => x.url.endsWith(fin)); return c ? js(await h.entrer(c), 'chrome.runtime.getManifest().version', 3000) : null; };
      return [await lu('service-worker.js'), await lu('autre.js')];
    };
    const sonner = async () => {
      for (const c of (await h.cibles()).filter((x) => x.type === 'service_worker' && /service-worker\.js$|autre\.js$/.test(x.url))) await js(await h.entrer(c), `chrome.alarms.create('recharge-seule', { when: Date.now() + 200, periodInMinutes: 5 })`, 3000);
      await attendre(7000);
    };
    if ((await lecteur())?.joue) await cliquer();
    await attendre(2500);
    verifier('en pause, sans son', (await lecteur())?.joue === false, await lecteur());
    const [ancienne] = await versions();
    poser(apres);
    const m = JSON.parse(fs.readFileSync(`${dossier}/manifest.json`, 'utf8'));
    fs.writeFileSync(`${dossier}/manifest.json`, JSON.stringify({ ...m, version: '99.0' }));
    poserAutre('2.0');
    await sonner();
    const pendant = await versions();
    verifier('épisode en pause : aucune des deux ne se recharge', pendant[0] === ancienne && pendant[1] === '1.0', pendant);
    await cdp('Page.navigate', { url: 'about:blank' }, page);
    await attendre(1500);
    await sonner();
    const ensuite = await versions();
    verifier('page fermée : les deux se rechargent', ensuite[0] === '99.0' && ensuite[1] === '2.0', ensuite);
    throw null;
  }

  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
  const moi = (await h.cibles()).find((c) => c.type === 'page' && c.url.includes(SAISON)).targetId;
  let tics = null;
  if (cas === 'muette') {
    await cdp('Target.activateTarget', { targetId: moi });
    await attendre(1500);
    const de = await lecteur();
    verifier('lancée seule, muette', de?.joue && de?.muet, de);
    await cdp('Target.activateTarget', { targetId });
    await attendre(1500);
    dire('cachée :', JSON.stringify(await lecteur()));
    // « Muet » retenu par erreur avant la 2.8.2
    await js(await fond(), `chrome.storage.local.set({ as_player_prefs_v1: { volume: 0.8, muted: true } })`, 3000);
    poser(apres);
    cdp('Runtime.evaluate', { expression: 'chrome.runtime.reload()' }, await fond(), 1000);
    await attendre(9000);
    verifier('version neuve en service', (await numero()) === JSON.parse(fs.readFileSync(`${apres}/manifest.json`, 'utf8')).version, await numero());
    dire('cachée, après la mise à jour :', JSON.stringify(await lecteur()));
    await cdp('Target.activateTarget', { targetId: moi });
    await attendre(5000);
    const devant = await lecteur();
    verifier('revenue devant : pas de son sans geste', !devant?.joue || devant.muet, devant);
    await cdp('Target.activateTarget', { targetId });
    await attendre(5000);
    const derriere = await lecteur();
    verifier('cachée de nouveau : arrêtée', derriere?.joue === false, derriere);
    const retenu = async () => js(await fond(), `chrome.storage.local.get('as_player_prefs_v1').then((o) => o.as_player_prefs_v1)`, 3000);
    verifier('« muet » retenu par erreur : réparé', (await retenu())?.muted === false, await retenu());
    await cdp('Target.activateTarget', { targetId: moi });
    await attendre(1500);
    await cliquer();
    await attendre(1500);
    const touchee = await lecteur();
    verifier('son premier clic rend le son', touchee?.muet === false && (await retenu())?.muted === false, [touchee, await retenu()]);
    throw null;
  }
  if (cas === 'cachee') {
    if ((await lecteur())?.joue) await cliquer();
    await attendre(800);
    // Compté dans le cadre : une lecture d'un instant se verrait aussi
    await lecteur('window.departs = 0; v.addEventListener("play", () => window.departs++)');
    await cdp('Target.activateTarget', { targetId });
    await attendre(800);
    const de = await lecteur();
    poser(apres);
    cdp('Runtime.evaluate', { expression: 'chrome.runtime.reload()' }, await fond(), 1000);
    await attendre(9000);
    verifier('version neuve en service', (await numero()) === JSON.parse(fs.readFileSync(`${apres}/manifest.json`, 'utf8')).version, await numero());
    verifier('page cachée', await js(page, 'document.hidden'), null);
    await cdp('Target.activateTarget', { targetId: moi });
    await attendre(5000);
    const a = await lecteur('window.vus = window.departs');
    const departs = await js([...liaisons.values()].pop(), 'window.vus');
    verifier('aucune lecture lancée', a?.joue === false && departs === 0 && Math.abs(a.t - de.t) < 0.1, { de, a, departs });
    throw null;
  }
  if (cas === 'gelee') {
    await cdp('Target.activateTarget', { targetId });
    await attendre(800);
    tics = await js(page, 'tics');
    await cdp('Page.setWebLifecycleState', { state: 'frozen' }, page);
  }
  poser(apres);
  if (cas === 'refus') {
    fs.writeFileSync(`${dossier}/src/background/essai-refus.js`, `chrome.scripting.executeScript = async () => { throw new Error('Cannot access contents of the page'); };\n`);
    const f = `${dossier}/src/background/service-worker.js`;
    fs.writeFileSync(f, `import './essai-refus.js';\n${fs.readFileSync(f, 'utf8')}`);
  }
  cdp('Runtime.evaluate', { expression: 'chrome.runtime.reload()' }, await fond(), 1000);
  await attendre(12000);
  if (cas === 'gelee') {
    // Une heure plus tard, le script de fond est mort depuis longtemps
    const f = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker'));
    dire('script de fond arrêté avant le réveil :', JSON.stringify(f ? await cdp('Target.closeTarget', { targetId: f.targetId }) : 'déjà mort'));
    await attendre(1000);
    await cdp('Page.setWebLifecycleState', { state: 'active' }, page);
    const fin = await js(page, 'tics');
    verifier('onglet vraiment gelé pendant la mise à jour', fin - tics < 40, { battements: fin - tics, 'attendus vivant': 120 });
  }
  await cdp('Target.activateTarget', { targetId: moi });
  await attendre(1500);
  dire('numéro lu tôt :', await numero());
  verifier('la vidéo est restée', (await js(page, 'window.meme')) === true && (await lecteur())?.t >= quand, [quand, await lecteur()]);

  await touche('f');
  await attendre(1500);
  const pleinAvant = await plein();
  dire('plein écran avant la suite :', pleinAvant, '|', await pastille());
  if (!(await lecteur())?.joue) { dire('en pause au réveil : il clique'); await cliquer(); await attendre(800); }
  await lecteur(`v.currentTime = ${donnees[DEPART].found.ed.start - 6}`);
  const fin = Date.now();
  let ep = null;
  for (let i = 0; i < 150 && ep !== DEPART + 1; i++) {
    await attendre(200);
    ep = await episode();
    if (i === 70 && ep !== DEPART + 1) { dire('pas de saut en 14 s : la vidéo est mise à sa dernière seconde'); await lecteur('v.currentTime = v.duration - 1'); }
  }
  dire('épisode', ep, `après ${((Date.now() - fin) / 1000).toFixed(1)} s`);
  const vus = [];
  let dernier = null;
  const jusque = Date.now() + (suite.op.start + 8) * 1000;
  while (Date.now() < jusque && Date.now() - debut < 104000) {
    const x = await lecteur();
    if (!x && !globalThis.dit) { globalThis.dit = 1; const c = (await h.cibles()).filter((t) => /e\/|saison4/.test(t.url)); dire('illisible :', JSON.stringify(c.map((t) => [t.type, t.url, t.targetId.slice(0, 6), t.attached])), await js(page, `document.getElementById('playerDF')?.src`)); }
    if (x && dernier && x.t - dernier.t > 5) { vus.push([Math.round(dernier.t), Math.round(x.t)]); if (x.t >= suite.op.end - 2) { dernier = x; break; } }
    if (x) dernier = x;
    await attendre(250);
  }
  const meme = await js(page, 'window.meme === true');
  const v = await numero();
  verifier('version neuve en service', v === JSON.parse(fs.readFileSync(`${apres}/manifest.json`, 'utf8')).version, v);
  verifier('épisode suivant en lecture, sans aide', ep === DEPART + 1 && dernier?.joue && dernier.t > 2, dernier);
  verifier(`opening sauté (${suite.op.start} → ${suite.op.end})`, vus.some(([a, b]) => Math.abs(a - suite.op.start) < 3 && Math.abs(b - suite.op.end) < 3) || (dernier?.t >= suite.op.end - 3 && dernier.t < suite.op.end + 20), vus);
  verifier(cas === 'refus' ? 'page rechargée une fois, seule' : 'page jamais rechargée', meme === (cas !== 'refus'), { meme });
  verifier('plein écran gardé', pleinAvant && (await plein()), [pleinAvant, await plein()]);
  dire('pastille :', await pastille());
  for (const c of (await h.cibles()).filter((t) => t.type === 'iframe')) {
    const { sessionId } = (await cdp('Target.attachToTarget', { targetId: c.targetId, flatten: true })) || {};
    for (let i = 0; i < 2; i++) { dire('cadre vu de dedans :', c.url, JSON.stringify(await js(sessionId, `(() => { const v = document.querySelector('video'); return { adresse: location.href, etat: document.readyState, ne: Math.round(performance.now() / 1000), t: v?.currentTime, joue: v && !v.paused }; })()`, 3000))); await attendre(1000); }
  }
  if (process.env.VOIR) dire('cibles :', JSON.stringify({ src: await js(page, `[...document.querySelectorAll('iframe')].map((f) => [f.id, f.className, f.src])`), cibles: (await h.cibles()).map((c) => [c.type, c.url, c.targetId.slice(0, 6), c.attached]) }));
  dire('journal :', (await js(await fond(), `chrome.storage.local.get(null).then((o) => JSON.stringify(Object.values(o).flat().filter((x) => x && /page|plein_ecran|sans_passages/.test(x.e || x.quoi || '')).slice(-12)))`, 3000))?.slice(0, 1500));
  dire('hors du faux site, tout refusé en local :', [...ailleurs].join(' ') || 'rien');
} catch (e) {
  if (e) { dire('échec', e.stack); process.exitCode = 1; }
} finally {
  h.fermer();
  for (const d of [dossier, autre, tls]) fs.rmSync(d, { recursive: true, force: true });
}
process.exit();
