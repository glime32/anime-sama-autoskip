// La fenêtre « Reprendre la lecture ? » du lecteur (« Resume watching? » chez Uqload) reste devant l'image alors que la lecture
// a déjà repris au bon endroit (27/12, 23 h 34 : « il vien de partir mais sa a pris 500ans »).
//   node tests/e2e/reprendre.mjs my-hero-academia/saison3 4 dossier-images [--lecteur Vidmoly] [--limite 90] [--laisser] [--tot]
//   Il regarde jusqu'à 6:20, passe à un autre lecteur et revient ; la vidéo est remise à sa place comme le fait la reprise.
//   --tot : Vidmoly, la lecture part seule et la fenêtre arrive à la première image
//   --laisser : personne ne remet la vidéo à sa place ; la fenêtre reste, et « Reprendre » marche
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const drapeau = (nom) => { const i = args.indexOf(nom); if (i >= 0) args.splice(i, 1); return i >= 0; };
const lecteur = option('--lecteur', 'Vidmoly');
const limiteSec = Number(option('--limite', 90));
const laisser = drapeau('--laisser');
const tot = drapeau('--tot');
const [chemin, ep, dossier] = args;
fs.mkdirSync(dossier, { recursive: true });

const debut = Date.now();
let rates = 0;
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const verdict = (bon, ...a) => { if (!bon) rates++; dire(bon ? 'bon  ' : 'RATÉ ', ...a); };
const extensions = (process.env.EXT || path.resolve(import.meta.dirname, '../..')).split(',');
const copie = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-reprendre-'));
for (const f of ['src', 'icons', 'manifest.json']) fs.cpSync(`${extensions[0]}/${f}`, `${copie}/${f}`, { recursive: true });
extensions[0] = copie;
process.on('exit', () => fs.rmSync(copie, { recursive: true, force: true }));
const h = await ouvrirHelium({ extension: extensions.join(','), limiteSec, options: ['--screen-info={1920x1080}'], surErreur: (e) => dire('ERREUR', String(e).slice(0, 300)) });
const { js, page, cdp } = h;
const nu = (u) => { try { return new URL(u).pathname; } catch { return null; } };
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && nu(c.url) === nu(src)).pop();
  return t ? h.entrer(t) : null;
};
const video = async () => (await js(await cadre(), `(() => { const v = document.querySelector('video'); return v && { t: v.currentTime, pause: v.paused, pret: v.readyState }; })()`)) || { t: 0, pause: true, pret: 0 };
const clic = async () => {
  const r = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height * 0.35 }; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...r, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, page);
};
const joue = async (n) => { for (let i = 0; i < n; i++) { const v = await video(); if (!v.pause && v.pret >= 3) return true; await attendre(250); } return false; };
const lancer = async () => { for (let i = 0; i < 6 && !(await joue(10)); i++) await clic(); return joue(4); };
const placer = async (t) => { for (let i = 0; i < 8; i++) { await js(await cadre(), `document.querySelector('video').currentTime = ${t}`); await attendre(900); if (Math.abs((await video()).t - t) < 6) return; } };
const choisir = (nom) => js(page, `(() => { const l = document.getElementById('selectLecteurs'); l.selectedIndex = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes('${nom.toLowerCase()}')); l.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const FENETRE = `(() => {
  const e = document.querySelector('#resume-overlay, .uqrs');
  return e ? { vue: e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().height > 5, texte: e.textContent.replace(/\\s+/g, ' ').trim().slice(0, 90) } : null;
})()`;

try {
  for (let i = 0; i < 25 && !(await h.cibles()).some((c) => c.type === 'service_worker' && c.url.includes('service-worker')); i++) await attendre(200);
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1200);
  await js(page, `(() => { const s = document.getElementById('selectEpisodes'); s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' }); })()`);
  await choisir(lecteur);
  await attendre(2500);
  dire('en lecture :', await lancer());
  await placer(377);
  for (let i = 0; i < 60 && !((await video()).t > 383); i++) await attendre(250);
  // Vidmoly note la place à chaque instant ; bridé, il n'en a pas toujours le temps
  await js(await cadre(), `typeof ID !== 'undefined' && localStorage.setItem('position_' + ID, 380)`);
  const vu = (await video()).t;
  dire(`vu jusqu'à ${vu.toFixed(1)} | gardé par le lecteur :`, await js(await cadre(), `JSON.stringify(Object.entries(localStorage).filter(([k]) => !/bandwidth|LocalId/.test(k)).map(([k, v]) => [k.slice(0, 50), v.slice(0, 80)]))`));
  await choisir(/uqload/i.test(lecteur) ? 'Vidmoly' : 'Uqload');
  await attendre(2000);
  await choisir(lecteur);
  // Quand la durée manque encore, Vidmoly pose sa fenêtre à la première image, juste après l'avoir ôtée : on la remet là
  for (let i = 0; tot && i < 80; i++) {
    if (await js(await cadre(), `(() => {
      const p = window.jwplayer?.();
      if (!p?.play) return false;
      const w = document.getElementById('resume-overlay');
      if (!w) return false;
      p.once('firstFrame', () => { document.body.append(w); });
      const v = document.querySelector('video');
      v.addEventListener('loadedmetadata', () => { v.currentTime = ${vu}; }, { once: true });
      p.play(true);
      return true;
    })()`, 800)) break;
    await attendre(50);
  }
  if (!tot) await attendre(1500);

  let f = null;
  let depuis = null;
  let parti = null;
  let remis = tot;
  let vue = false;
  let dernier = null;
  let clique = 0;
  let recul = 0;
  for (const fin = Date.now() + 32000; Date.now() < fin && !(depuis && parti && Date.now() - Math.max(depuis, parti) > 1500);) {
    const c = await cadre();
    const [w, v] = [await js(c, FENETRE), await video()];
    if (w?.vue && !f) { f = w; dire('fenêtre :', w.texte, '| vidéo', JSON.stringify(v)); fs.writeFileSync(`${dossier}/${lecteur}-fenetre.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, page)).data, 'base64')); }
    vue ||= Boolean(w?.vue);
    if (!laisser && v.pret >= 1 && v.pause && Date.now() - clique > 2500) { clique = Date.now(); await clic(); }
    if (!laisser && !remis && v.pret >= 2 && !v.pause) { remis = true; await js(c, `document.querySelector('video').currentTime = ${vu}`); await attendre(300); continue; }
    if (laisser ? f && v.pret >= 3 : !v.pause && v.pret >= 3 && v.t >= vu - 2) depuis ??= Date.now();
    if (dernier !== null && depuis && v.t < dernier - 2) recul = dernier - v.t;
    dernier = v.t;
    if (vue && w?.vue) parti = null;
    else if (vue) parti ??= Date.now();
    if (laisser && depuis && Date.now() - depuis > 5000) break;
    await attendre(100);
  }
  const v = await video();
  verdict(vue, vue ? 'la fenêtre est venue' : 'la fenêtre n’est jamais venue');
  if (laisser) {
    verdict((await js(await cadre(), FENETRE))?.vue, `vidéo au début, en pause : la fenêtre est encore là`, JSON.stringify(v));
    await js(await cadre(), `document.querySelector('#resume-yes, .uqrs-c').click()`);
    await attendre(4000);
    const w = await video();
    verdict(w.t > 370 && !(await js(await cadre(), FENETRE)), `« Reprendre » : ${v.t.toFixed(1)} → ${w.t.toFixed(1)}, fenêtre fermée`);
  }
  else {
    const delai = Math.max(0, parti - depuis) / 1000;
    if (vue) verdict(parti && depuis && delai <= 1.3, !parti ? 'jamais partie (32 s)' : `partie ${delai.toFixed(1)} s après la reprise`);
    await attendre(2500);
    if (vue) verdict(!(await js(await cadre(), FENETRE))?.vue, 'elle n’est pas revenue');
    const w = await video();
    verdict(!recul && w.t > vu - 2 && !w.pause, `la vidéo continue à sa place : ${vu.toFixed(1)} → ${w.t.toFixed(1)}`, recul ? `recul de ${recul.toFixed(0)} s` : '');
  }
  fs.writeFileSync(`${dossier}/${lecteur}-fin.png`, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, page)).data, 'base64'));
} catch (e) {
  verdict(false, 'échec', e.stack);
} finally {
  h.fermer();
}
dire(rates ? `${rates} RATÉS` : 'tout est bon');
process.exit(rates ? 1 : 0);
