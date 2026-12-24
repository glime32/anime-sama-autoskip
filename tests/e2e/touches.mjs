// Ses touches marchent-elles encore après le passage à l'épisode suivant ? De vraies touches et de vrais clics, envoyés au
// navigateur comme par le clavier et la souris : c'est lui qui décide quel cadre les reçoit.
//   node tests/e2e/touches.mjs my-hero-academia/saison3 1 1392 [--plein] [--suivant] [--lecteur Uqload] [--limite 100]
//   --suivant : il clique sur le bouton « Suivant » de la page au lieu d'attendre la fin
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const drapeau = (nom) => { const i = args.indexOf(nom); if (i >= 0) args.splice(i, 1); return i >= 0; };
const lecteurVoulu = option('--lecteur', 'Vidmoly').toLowerCase();
const limiteSec = Number(option('--limite', 100));
const plein = drapeau('--plein');
const suivant = drapeau('--suivant');
const [chemin, ep, position, langue = 'vostfr'] = args;

const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const h = await ouvrirHelium({ extension: process.env.EXT || path.resolve(import.meta.dirname, '../..'), limiteSec, lectureLibre: false });
const { js, page } = h;
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const nom = (u) => { try { return new URL(u).pathname; } catch { return null; } };
  const t = (await h.cibles()).find((c) => c.type === 'iframe' && src && nom(c.url) === nom(src));
  return t ? h.entrer(t) : null;
};
const VIDEO = `(() => { const v = document.querySelector('video'); return v ? { t: v.currentTime, pause: v.paused, pret: v.readyState } : null; })()`;
const video = async () => { const l = await cadre(); return (l && (await js(l, VIDEO))) || { t: 0, pause: true, pret: 0 }; };
const TOUCHES = { droite: ['ArrowRight', 'ArrowRight', 39], gauche: ['ArrowLeft', 'ArrowLeft', 37], espace: [' ', 'Space', 32] };
const touche = async (nom) => {
  const [key, code, vk] = TOUCHES[nom];
  await h.cdp('Input.dispatchKeyEvent', { type: nom === 'espace' ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, ...(nom === 'espace' ? { text: ' ' } : {}) }, page);
  await h.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }, page);
};
const clic = async (selecteur) => {
  const { x, y } = await js(page, `(() => { const e = document.querySelector(${JSON.stringify(selecteur)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await attendre(200);
  for (const type of ['mousePressed', 'mouseReleased']) await h.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, page);
};

async function essayer(titre) {
  const ou = await js(page, `(document.activeElement?.id || document.activeElement?.tagName) + ''`);
  const faits = [];
  for (const [nom, bon] of [['droite', (a, b) => b.t - a.t > 3.5], ['gauche', (a, b) => a.t - b.t > 2], ['espace', (a, b) => b.pause && !a.pause], ['espace', (a, b) => !b.pause && a.pause]]) {
    const a = await video();
    await touche(nom);
    await attendre(1500);
    const b = await video();
    faits.push(`${nom} ${bon(a, b) ? 'OUI' : 'NON'} (${a.t.toFixed(1)}${a.pause ? ' pause' : ''} → ${b.t.toFixed(1)}${b.pause ? ' pause' : ''})`);
  }
  if (faits.some((x) => x.includes(' NON '))) process.exitCode = 1;
  dire(`${titre} | plein écran ${await js(page, 'Boolean(document.fullscreenElement)')} | focus sur ${ou} |`, faits.join(' | '));
}
const joue = async () => { for (let i = 0; i < 40; i++) { const v = await video(); if (!v.pause && v.pret >= 3) return true; await attendre(300); } return false; };

try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/${langue}/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1500);
  await js(page, `(() => { const l = document.getElementById('selectLecteurs'); const i = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes(${JSON.stringify(lecteurVoulu)})); if (i >= 0) l.selectedIndex = i; const s = document.getElementById('selectEpisodes'); s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await attendre(3000);
  let l = null;
  for (let i = 0; i < 80; i++) { l = await cadre(); if (l && (await js(l, `Boolean(document.querySelector('.jwplayer video, video'))`))) break; await attendre(300); }
  // Il clique sur la vidéo : elle part, et le clavier est à elle
  for (let i = 0; i < 6; i++) {
    await clic('#playerDF');
    await attendre(1200);
    await h.cdp('Runtime.evaluate', { userGesture: true, expression: `(() => { const j = window.jwplayer?.(); document.querySelector('video').muted = true; j?.play ? j.play(true) : document.querySelector('video').play(); })()` }, l);
    const joueBien = await joue();
    const actif = await js(page, `document.activeElement?.id || document.activeElement?.tagName`);
    if (joueBien && actif === 'playerDF') break;
    dire('clic', i + 1, '| joue', joueBien, '| focus', actif, '|', JSON.stringify(await video()), await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return e?.id || e?.className; })()`));
  }
  if (plein) { await h.cdp('Runtime.evaluate', { userGesture: true, awaitPromise: true, expression: `document.querySelector('.ct-lecteur').requestFullscreen()` }, page); await attendre(600); }
  await js(l, `document.querySelector('video').currentTime = 300`);
  await joue();
  await essayer('épisode de départ');
  const avant = await js(page, `document.getElementById('playerDF').src`);
  if (suivant) await clic('#nextEpisode');
  else await js(await cadre(), `document.querySelector('video').currentTime = ${position}`);
  let change = false;
  for (let i = 0; i < 120 && !change; i++) { await attendre(300); change = (await js(page, `document.getElementById('playerDF')?.src`)) !== avant; }
  if (suivant) { await attendre(2500); await h.cdp('Runtime.evaluate', { userGesture: true, expression: `(() => { const j = window.jwplayer?.(); document.querySelector('video').muted = true; j?.play ? j.play(true) : document.querySelector('video').play(); })()` }, await cadre()); }
  const ok = await joue();
  await attendre(2500);
  if (!change || !ok) process.exitCode = 1;
  dire(change && ok ? 'passé à' : 'PAS PASSÉ', await js(page, `location.pathname + ' épisode ' + (document.getElementById('selectEpisodes').selectedIndex + 1)`));
  await essayer('épisode suivant');
} catch (e) {
  dire('échec', e.message);
  process.exitCode = 1;
} finally {
  h.fermer();
}
process.exit();
