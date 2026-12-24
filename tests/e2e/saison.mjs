// Passage à la suite (saison suivante, ou épisode suivant si ce n'est pas le dernier), sans rien toucher : le banc ne lance pas la lecture à la place de l'extension, et le
// navigateur garde sa vraie règle de lecture automatique.
//   node tests/e2e/saison.mjs my-hero-academia/saison2 25 1392 [--plein] [--sortir] [--lecteur Uqload] [--limite 110]
//   --plein : en plein écran ; --sortir : le quitte 12 s après le passage ; --image f.png : la page, puis ses boutons
import fs from 'node:fs';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const lecteurVoulu = option('--lecteur', null);
const limiteSec = Number(option('--limite', 110));
const image = option('--image', null);
const drapeau = (nom) => { const i = args.indexOf(nom); if (i >= 0) args.splice(i, 1); return i >= 0; };
const plein = drapeau('--plein');
const sortir = drapeau('--sortir');
const [chemin, ep, position, langue = 'vostfr'] = args;

const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const h = await ouvrirHelium({
  extension: process.env.EXT || path.resolve(import.meta.dirname, '../..'), limiteSec, lectureLibre: false,
  surErreur: (e) => dire('ERREUR', String(e).slice(0, 300))
});
const { js, page } = h;
await h.cdp('Page.enable', {}, page);
h.ecouter((m) => { if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) dire('page ouverte :', new URL(m.params.frame.url).pathname); });
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const chemins = (u) => { try { return new URL(u).pathname; } catch { return null; } };
  const t = (await h.cibles()).find((c) => c.type === 'iframe' && src && chemins(c.url) === chemins(src));
  return t ? h.entrer(t) : null;
};
const etat = async () => {
  const l = await cadre();
  const v = l && (await js(l, `(() => { const v = document.querySelector('video'); return v && { t: +v.currentTime.toFixed(1), pause: v.paused, pret: v.readyState }; })()`));
  const p = await js(page, `({ page: location.pathname.split('/').slice(3, 5).join('/'), plein: Boolean(document.fullscreenElement), choix: document.getElementById('selectEpisodes')?.selectedIndex + 1, pastille: document.querySelector('.as-chip-text')?.textContent, banniere: document.getElementById('asNextBanner')?.innerText?.split('\\n')[0] })`);
  return { ...p, ...v };
};
const touche = async (key, code, vk) => { for (const type of ['rawKeyDown', 'keyUp']) await h.cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk }, page); };

try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/${langue}/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1500);
  await js(page, `(() => {
    const l = document.getElementById('selectLecteurs');
    const i = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes(${JSON.stringify((lecteurVoulu || 'vidmoly').toLowerCase())}));
    if (i >= 0) l.selectedIndex = i;
    const s = document.getElementById('selectEpisodes');
    s.selectedIndex = ${ep - 1};
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await attendre(4000);
  let l = null;
  for (let i = 0; i < 40 && !l; i++) { l = await cadre(); await attendre(250); }
  // Son seul geste à lui : lancer cet épisode-ci
  await h.cdp('Runtime.evaluate', { userGesture: true, expression: `(() => { const j = window.jwplayer?.(); document.querySelector('video').muted = true; j?.play ? j.play(true) : document.querySelector('video').play(); })()` }, l);
  for (let i = 0; i < 40 && !(await js(l, `document.querySelector('video').readyState >= 3 && document.querySelector('video').duration > 300`)); i++) await attendre(300);
  // Un déplacement par script juste après un saut (résumé, opening) serait défait : on attend que ça se calme
  await attendre(6000);
  if (plein) {
    const r = await h.cdp('Runtime.evaluate', { userGesture: true, awaitPromise: true, returnByValue: true, expression: `document.querySelector('.ct-lecteur').requestFullscreen().then(() => 'oui', (e) => e.message)` }, page);
    dire('plein écran :', r?.result?.value);
    await attendre(600);
  }
  dire('départ', JSON.stringify(await etat()));
  await js(l, `document.querySelector('video').currentTime = ${position}`);

  let avant = '';
  let passe = null;
  let sorti = false;
  let bouge = Date.now();
  while (Date.now() - debut < (limiteSec - 14) * 1000) {
    await attendre(400);
    const e = await etat();
    const cle = [e.page, e.plein, e.pause, e.pret > 2, e.banniere].join('|');
    if (cle !== avant) { dire(JSON.stringify(e)); bouge = Date.now(); }
    avant = cle;
    if (Date.now() - bouge > 16000) break;
    const nouvelle = e.banniere || !chemin.endsWith(e.page?.split('/')[0]);
    if (nouvelle && !e.pause && e.pret > 2 && !passe) { passe = Date.now(); dire('LA SUITE JOUE'); }
    if (passe && sortir && !sorti && Date.now() - passe > 12000) { sorti = true; dire('il quitte le plein écran'); await js(page, 'document.exitFullscreen()'); }
    if (passe && Date.now() - passe > (sortir ? 30000 : 8000)) break;
  }
  const fini = await etat();
  dire('fin', JSON.stringify(fini));
  if (!passe || fini.pause || Boolean(fini.plein) !== (plein && !sortir)) { dire('RATÉ : la suite ne joue pas comme avant'); process.exitCode = 1; }
  if (image) {
    if (await js(page, 'Boolean(document.fullscreenElement)')) await js(page, 'document.exitFullscreen()');
    await js(page, 'window.scrollTo(0, 0)');
    await attendre(700);
    const { data } = await h.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1280, height: 1500, scale: 0.8 } }, page);
    fs.writeFileSync(image, Buffer.from(data, 'base64'));
    // La page doit continuer à marcher comme celle du site : son bouton « Suivant », puis « Dernier épisode »
    await js(page, `document.getElementById('nextEpisode').click()`);
    await attendre(4000);
    dire('bouton Suivant :', JSON.stringify(await etat()), await js(page, `document.getElementById('playerDF').src.replace(/^https?:..([^/]+).*/, '$1')`));
    await js(page, `document.getElementById('lastEpisode').click()`);
    await attendre(1500);
    dire('dernier :', await js(page, `[document.getElementById('selectEpisodes').selectedIndex + 1, document.getElementById('nextEpisode').disabled, document.getElementById('ctSaisonSuivante').textContent, document.querySelectorAll('.ct-ep').length, document.title, localStorage.getItem('savedEpNb' + location.pathname)].join(' | ')`));
  }
  // Le programme de fond dort peut-être : un réglage redemandé par le lecteur le réveille
  let fond = null;
  for (let i = 0; i < 10 && !fond; i++) {
    fond = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker'));
    if (!fond) { await js(page, `document.getElementById('selectEpisodes').dispatchEvent(new Event('change'))`); await attendre(500); }
  }
  const lignes = (await js(await h.entrer(fond), `journal.vider().then(() => journal.lire())`)) || [];
  for (const { t, n, e, d } of lignes.filter((x) => /suite|page|lecture_|plein|precharge|connexion|refus|erreur/.test(x.e))) console.log(`      ${t.slice(11, 23)} ${n || ''} ${e} ${JSON.stringify(d).slice(0, 260)}`);
} catch (e) {
  dire('échec', e.message);
  process.exitCode ??= 1;
} finally {
  h.fermer();
}
void touche;
process.exit();
