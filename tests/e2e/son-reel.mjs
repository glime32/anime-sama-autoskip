// « Reprendre » sur le vrai site, avec la règle de lecture automatique d'Android et un écran tactile : qui coupe le son,
// et qu'en retient AutoSkip ? Navigateur muet, profil jetable. Environ une minute par passage.
//   doucement node tests/e2e/son-reel.mjs [DOSSIER_REPRISE]      SERIE=death-note/saison1/vostfr EP=5 LECTEUR=Vidmoly
//   SANS_TOUCHER=1 : la première ouverture est quittée sans avoir touché à rien
//   DEJA=1 : « muet » est déjà retenu par erreur ; il remet le son au bouton, puis pause et lecture
//   EXT=dossier : une autre version d'AutoSkip ; POLITIQUE=no-user-gesture-required : exception de son accordée au site
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const { SERIE = 'death-note/saison1/vostfr', LECTEUR = 'Vidmoly' } = process.env;
const EP = Number(process.env.EP || 5);
const ici = process.env.EXT || path.resolve(import.meta.dirname, '../..');
const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);

const extensions = [ici];
let reprise = null;
if (process.argv[2]) {
  reprise = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-reprise-'));
  fs.cpSync(process.argv[2], reprise, { recursive: true });
  // Jamais la vraie appli de ce PC
  for (const f of fs.readdirSync(reprise).filter((x) => x.endsWith('.js'))) {
    fs.writeFileSync(`${reprise}/${f}`, fs.readFileSync(`${reprise}/${f}`, 'utf8').replaceAll(/127\.0\.0\.1:\d+/g, '127.0.0.1:9'));
  }
  fs.writeFileSync(`${reprise}/jeton.js`, 'self.JETON = "essai";');
  extensions.push(reprise);
}

const h = await ouvrirHelium({ extension: extensions.join(','), limiteSec: 100, lectureLibre: false, options: [`--autoplay-policy=${process.env.POLITIQUE || 'user-gesture-required'}`, '--touch-events=enabled'] });
const { js, page, cdp } = h;

const fond = async () => { const t = (await h.cibles()).find((x) => x.type === 'service_worker' && x.url.endsWith('service-worker.js')); return t && h.entrer(t); };
const retenu = async () => js(await fond(), `chrome.storage.local.get(null).then((o) => { const p = Object.values(o).find((x) => x && typeof x === 'object' && 'muted' in x); return p ? { volume: p.volume, muet: p.muted } : null; })`, 3000);
const cadres = new Map();
const dedans = async (code) => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && c.url.split('#')[0] === src.split('#')[0]).pop();
  if (!t) return null;
  if (!cadres.has(t.targetId)) cadres.set(t.targetId, (await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true }))?.sessionId);
  return js(cadres.get(t.targetId), code, 1500);
};
const etat = () => dedans(`(() => {
  const v = document.querySelector('video'); if (!v) return null;
  if (!window.__son) { window.__son = []; for (const e of ['volumechange', 'play', 'pause']) v.addEventListener(e, () => __son.push([Math.round(performance.now()), e, v.muted, v.volume]));
    for (const e of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click']) window.addEventListener(e, (x) => __son.push([Math.round(performance.now()), e, navigator.userActivation.isActive, String(x.target.className).slice(0, 40)]), true); }
  const j = window.jwplayer?.();
  return { t: Math.round(v.currentTime), joue: !v.paused, muet: v.muted, vol: v.volume, jw: j?.getMute?.(), garde: localStorage['jwplayer.mute'], faits: __son.splice(0).map((x) => x.join(' ')) };
})()`);
const toucher = async (quoi) => {
  await js(page, `document.getElementById('playerDF').scrollIntoView({ block: 'center' })`);
  const b = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, gauche: r.x, haut: r.y }; })()`);
  if (quoi) {
    const c = await dedans(`(() => { const e = document.querySelector('${quoi}'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, vu: r.width > 0 && e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }; })()`);
    if (!c?.vu) return dire('bouton pas visible', JSON.stringify(c));
    Object.assign(b, { x: b.gauche + c.x, y: b.haut + c.y });
  }
  const point = { x: b.x, y: b.y };
  await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }, page);
  await attendre(60);
  await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, page);
};
const voir = async (nom) => dire(nom, JSON.stringify(await etat()), '| retenu', JSON.stringify(await retenu()));

try {
  await cdp('Page.enable', {}, page);
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true }, page);
  if (process.env.DEJA) {
    await attendre(1500);
    await js(await fond(), `chrome.storage.local.set({ as_player_prefs_v1: { volume: 0.9, muted: true } })`);
  }
  const geste = async (nom, quoi) => { await toucher(quoi); await attendre(1500); await voir(nom); };
  for (const tour of process.env.DEJA ? [1] : [1, 2]) {
    await cdp('Page.navigate', { url: 'about:blank' }, page);
    await attendre(500);
    await h.aller(`https://anime-sama.tv/catalogue/${SERIE}/#reprise=403.0,${EP - 1},${LECTEUR},Episode%20${EP}`);
    let e = null;
    for (let i = 0; i < 90 && !(e?.joue && e.t > 1); i++) { await attendre(250); e = (await etat()) || e; }
    dire(`— ouverture ${tour}`, JSON.stringify(e), '| retenu', JSON.stringify(await retenu()));
    await attendre(2500);
    await voir('avant de toucher');
    if (tour === 1 && process.env.SANS_TOUCHER) continue;
    if (process.env.DEJA) {
      await geste('pause');
      await geste('bouton du son', '.jw-icon-volume');
    }
    for (let i = 1; i <= 4; i++) await geste(`toucher ${i}`);
  }
} finally {
  h.fermer();
  if (reprise) fs.rmSync(reprise, { recursive: true, force: true });
}
process.exit();
