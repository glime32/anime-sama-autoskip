// « un bouton qui cache tout les truc peut importe ce qui se passe quand on est en plein ecran » (27/12)
// Tout est caché, puis on fait tout ce qui montre d'habitude quelque chose : pause, souris, volume, saut, épisode suivant.
//   node tests/e2e/cacher.mjs my-hero-academia/saison3 4 dossier-images [--lecteur Uqload] [--par bouton] [--limite 100]
//   EXT=dossier1,dossier2 : avec une autre extension à côté, comme l'Upscaler ; son bouton doit se cacher aussi
//   --par bouton : plein écran par le bouton du lecteur, et l'œil cliqué ; sinon F et H
import fs from 'node:fs';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const lecteur = option('--lecteur', 'Vidmoly');
const par = option('--par', 'touches');
const limiteSec = Number(option('--limite', 100));
const [chemin, ep, dossier] = args;
fs.mkdirSync(dossier, { recursive: true });

const debut = Date.now();
let rates = 0;
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const verdict = (bon, ...a) => { if (!bon) rates++; dire(bon ? 'bon  ' : 'RATÉ ', ...a); };
const h = await ouvrirHelium({ extension: process.env.EXT || path.resolve(import.meta.dirname, '../..'), limiteSec, options: ['--screen-info={1920x1080}'], surErreur: (e) => dire('ERREUR', String(e).slice(0, 300)) });
const { js, page, cdp } = h;
const nu = (u) => { try { return new URL(u).pathname; } catch { return null; } };
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && nu(c.url) === nu(src)).pop();
  return t ? h.entrer(t) : null;
};
const souris = (type, x, y) => cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, page);
const clic = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await souris(type, x, y); };
const agiter = async () => { for (let i = 0; i < 6; i++) { await souris('mouseMoved', 500 + i * 30, 420 + (i % 2) * 25); await attendre(60); } };
const TOUCHES = { f: ['f', 'KeyF', 70], h: ['h', 'KeyH', 72], m: ['m', 'KeyM', 77], espace: [' ', 'Space', 32], droite: ['ArrowRight', 'ArrowRight', 39], haut: ['ArrowUp', 'ArrowUp', 38] };
const touche = async (nom) => {
  const [key, code, vk] = TOUCHES[nom];
  await cdp('Input.dispatchKeyEvent', { type: key.length === 1 ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, ...(key.length === 1 ? { text: key } : {}) }, page);
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }, page);
};
const video = async () => (await js(await cadre(), `(() => { const v = document.querySelector('video'); return v && { t: v.currentTime, pause: v.paused, pret: v.readyState, fin: v.duration }; })()`)) || { t: 0, pause: true, pret: 0 };
// Ce qui se voit en plus de la vidéo, de ses parents et des sous-titres
const VISIBLES = `(() => {
  const garde = document.querySelector('#playerDF') || document.querySelector('video');
  return [...document.querySelectorAll((document.fullscreenElement && document.querySelector('#playerDF')) ? '.ct-lecteur *' : 'html *')].filter((e) => {
    if (e === garde || e.contains(garde) || e.matches('.as-preload-frame') || e.closest('.jw-captions, .vjs-text-track-display, .plyr__captions')) return false;
    const r = e.getBoundingClientRect();
    // Le bouton de l'Upscaler : un hôte sans taille, posé à côté de body, son contenu est fermé
    const greffe = e.parentNode === document.documentElement && !e.matches('head, body') && e.tagName === 'DIV';
    return (greffe || (r.width > 1 && r.height > 1)) && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  }).map((e) => (e.parentNode === document.documentElement && 'GREFFE') || e.id || String(e.className?.baseVal ?? e.className) || e.tagName);
})()`;
const visibles = async () => {
  const [a, b] = [await js(page, VISIBLES), await js(await cadre(), VISIBLES)];
  return a && b ? [...a, ...b] : null;
};
const pointeur = async () => [await js(page, `getComputedStyle(document.querySelector('.ct-lecteur')).cursor`), await js(await cadre(), `getComputedStyle(document.elementFromPoint(innerWidth / 2, innerHeight / 2)).cursor`)].join('+');
const image = async (nom) => {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' }, page);
  fs.writeFileSync(`${dossier}/${lecteur.toLowerCase()}-${par}-${nom}.png`, Buffer.from(data, 'base64'));
};
const cache = async (quoi, photo) => {
  const v = await visibles();
  verdict(v && !v.length, `${quoi} : ${v ? v.length ? `${v.length} visibles, ${v.slice(0, 6).join(' | ')}` : 'rien que la vidéo' : 'pas de cadre'}, pointeur ${await pointeur()}`);
  if (photo) await image(photo);
};
const joue = async (n = 40) => { for (let i = 0; i < n; i++) { const v = await video(); if (!v.pause && v.pret >= 3) return true; await attendre(250); } return false; };
const enPlein = () => js(page, 'Boolean(document.fullscreenElement)');
// L'extension défend ses sauts contre tout déplacement sans geste : on insiste
const placer = async (t) => { for (let i = 0; i < 8; i++) { await js(await cadre(), `document.querySelector('video').currentTime = ${t}`); await attendre(1000); if (Math.abs((await video()).t - t) < 6) return; } };

try {
  // Une page ouverte avant l'extension resterait sans elle
  for (let i = 0; i < 25 && !(await h.cibles()).some((c) => c.type === 'service_worker' && c.url.includes('service-worker')); i++) await attendre(200);
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1200);
  await js(page, `(() => {
    const l = document.getElementById('selectLecteurs');
    const i = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes(${JSON.stringify(lecteur.toLowerCase())}));
    if (i >= 0) { l.selectedIndex = i; l.dispatchEvent(new Event('change', { bubbles: true })); }
    const s = document.getElementById('selectEpisodes');
    s.selectedIndex = ${ep - 1};
    s.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' });
  })()`);
  await attendre(3000);
  for (let i = 0; i < 6 && !(await joue(8)); i++) {
    const b = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await clic(b.x, b.y);
  }
  dire(`${lecteur}, ${await js(page, `document.getElementById('selectLecteurs').selectedOptions[0].textContent`)}, en lecture :`, await joue(4));
  await placer(400);
  await joue();

  if (par === 'bouton') {
    const b = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    for (const f of [0.4, 0.5]) await souris('mouseMoved', b.x + b.w * f, b.y + b.h * 0.6);
    await attendre(400);
    const q = await js(await cadre(), `(() => { const e = [...document.querySelectorAll('.jw-icon-fullscreen, .vjs-fullscreen-control, [data-plyr="fullscreen"]')].find((x) => x.getBoundingClientRect().width); const r = e?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (q) await clic(b.x + q.x, b.y + q.y);
  } else await touche('f');
  await attendre(1500);
  verdict(await enPlein(), 'plein écran');
  // Ce que l'espace fait sans rien cacher : VOE l'ignore déjà
  const bascule = async (geste) => { const a = (await video()).pause; await geste(); await attendre(700); return (await video()).pause !== a; };
  await joue();
  // Un lecteur qui charge ignore l'espace, caché ou pas : deuxième essai une fois reparti
  const espace = async () => { const appui = () => bascule(() => touche('espace')); return (await appui()) || (await joue(20), appui()); };
  const espaceMarche = await espace();
  if (espaceMarche) await espace(); else dire('note  ce lecteur ignore déjà la touche espace');
  await agiter();
  await attendre(300);
  const dabord = await visibles();
  dire('avant :', dabord?.length, 'éléments visibles', dabord?.includes('GREFFE') ? 'dont le bouton d’une autre extension' : '');
  await image('0-avant');
  if (par === 'bouton') {
    const b = await js(page, `(() => { const r = document.getElementById('asBareBtn').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, gauche: r.x, bas: r.bottom }; })()`);
    // Upscaler : 12 px du bord, 253 de large avec son texte le plus long
    verdict(b.gauche > 265 && b.gauche < 300 && b.bas < 60, `l’œil est à ${b.gauche} px du bord gauche, juste après l’Upscaler`);
    await agiter();
    await attendre(200);
    await clic(b.x, b.y);
  } else await touche('h');
  await attendre(500);
  await cache('caché, en lecture');

  verdict((await espace()) || !espaceMarche, 'espace : comme avant');
  await cache('après espace');
  if (espaceMarche) await espace();
  verdict(await bascule(() => clic(640, 400)), 'un clic met en pause');
  await agiter();
  await cache('pause et souris agitée', '1-pause');
  verdict(await bascule(() => clic(640, 400)), 'un clic relance');
  await joue();
  let v = await video();
  await touche('droite');
  await attendre(900);
  verdict((await video()).t - v.t > 3.5, `flèche droite : ${v.t.toFixed(1)} → ${(await video()).t.toFixed(1)}`);
  await cache('après la flèche');
  for (const t of ['haut', 'm', 'm']) { await touche(t); await attendre(200); }
  await cache('volume et muet');

  const op = await js(page, `[...document.querySelectorAll('.as-chip-text span')].map((x) => x.textContent).find((x) => x.startsWith('OP'))`);
  const [min, sec] = (op?.match(/(\d+):(\d+)/) || []).slice(1).map(Number);
  if (op) {
    await placer(min * 60 + sec - 4);
    await joue();
    let bandeau = false;
    for (let i = 0; i < 80 && !bandeau; i++) { await attendre(250); bandeau = await js(page, `!document.querySelector('.as-toast').hidden`); }
      dire('      ', JSON.stringify(await video()));
    verdict(bandeau, `opening passé tout seul (${op}), à ${(await video()).t.toFixed(0)} s`);
    await cache('juste après le saut', '2-saut');
  } else verdict(false, 'pas d’opening connu, saut pas essayé');

  const avant = await js(page, `document.getElementById('playerDF').src`);
  const { fin } = await video();
  const ed = await js(page, `[...document.querySelectorAll('.as-chip-text span')].map((x) => x.textContent).find((x) => x.startsWith('ED'))`);
  const [edMin, edSec] = (ed?.match(/(\d+):(\d+)/) || []).slice(1).map(Number);
  await placer(ed ? edMin * 60 + edSec - 14 : fin - 60);
  let vus = new Set();
  let change = false;
  let coups = 0;
  const jusque = Date.now() + 45000;
  while (Date.now() < jusque && coups < 12) {
    for (const x of (await visibles()) || []) vus.add(x);
    change ||= (await js(page, `document.getElementById('playerDF')?.src`)) !== avant;
    if (change) coups++;
    await attendre(120);
  }
  verdict(change, 'épisode suivant,', await js(page, `document.getElementById('selectEpisodes').selectedOptions[0].textContent`), '| plein écran', await enPlein());
  verdict(!vus.size, `pendant le passage : ${vus.size ? [...vus].slice(0, 8).join(' | ') : 'rien ne s’est montré'}`);
  verdict(await joue(80), 'il joue', JSON.stringify(await video()));
  verdict((await espace()) || !espaceMarche, 'épisode suivant, espace : comme avant');
  if (!(await video()).pause) verdict(await bascule(() => clic(640, 400)), 'épisode suivant, un clic met en pause');
  await agiter();
  await cache('épisode suivant, en pause', '3-suivant');

  await touche('h');
  await agiter();
  await attendre(400);
  const la = (await visibles())?.length;
  verdict(la > 3, `H : tout revient, ${la} éléments, pointeur ${await pointeur()}`);
  await image('4-revenu');
  await touche('h');
  await attendre(400);
  await cache('H encore');
  await js(page, 'document.exitFullscreen()');
  await attendre(1500);
  const apres = await visibles();
  verdict(apres?.length > 3 && !(await js(page, `Boolean(document.querySelector('.as-nu'))`)), `plein écran quitté : ${apres?.length} éléments, pointeur ${await pointeur()}`);
  await touche('h');
  await attendre(300);
  verdict((await visibles())?.length > 3, 'H hors du plein écran ne fait rien');
  await attendre(5200);
  await touche('f');
  await attendre(1200);
  await agiter();
  verdict(await enPlein() && (await visibles())?.length > 3, 'plein écran suivant : les boutons sont là');
} catch (e) {
  verdict(false, 'échec', e.stack);
} finally {
  h.fermer();
}
dire(rates ? `${rates} RATÉS` : 'tout est bon');
process.exit(rates ? 1 : 0);
