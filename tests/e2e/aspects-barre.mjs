// Une vraie image par aspect possible de la barre et du bouton « Raté », dans le vrai lecteur, sans rien changer à l'extension.
//   node tests/e2e/aspects-barre.mjs my-hero-academia/saison4 3 dossier-images
import fs from 'node:fs';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const [chemin, ep, dossier] = process.argv.slice(2);
fs.mkdirSync(dossier, { recursive: true });
const h = await ouvrirHelium({ extension: process.env.EXT || path.resolve(import.meta.dirname, '../..'), limiteSec: 120, surErreur: (e) => console.log('ERREUR', String(e).slice(0, 300)) });
const { js, page, cdp } = h;
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const nu = (u) => { try { return new URL(u).pathname; } catch { return null; } };
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && nu(c.url) === nu(src)).pop();
  return t ? h.entrer(t) : null;
};
const ASPECTS = {
  'as4-a': ['', ''],
  'as4-b': [`document.querySelectorAll('.as-bands > *').forEach((x) => { x.dataset.avant = x.style.background; x.style.background = '#fbbf24'; })`, `document.querySelectorAll('.as-bands > *').forEach((x) => { x.style.background = x.dataset.avant; })`],
  'as4-c': [`document.querySelector('.as-bands').style.transform = 'translateY(9px)'`, `document.querySelector('.as-bands').style.transform = ''`],
  'as5-a': ['', ''],
  'as5-b': ['', '']
};

try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1200);
  await js(page, `(() => { const s = document.getElementById('selectEpisodes'); s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' }); })()`);
  await attendre(4000);
  let l = null;
  for (let i = 0; i < 60; i++) {
    l = await cadre();
    if (l && await js(l, `(() => { const v = document.querySelector('video'); if (!v) return false; v.muted = true; const jw = window.jwplayer?.(); if (jw?.getState && jw.getState() !== 'playing') jw.play(true); return v.readyState >= 3 && v.duration > 300; })()`)) break;
    await attendre(400);
  }
  // Après l'opening, sur une image calme : plus de bouton « Passer », seulement la barre
  // En pause au début : toute la barre est devant, rien n'est encore lu
  await js(l, `(() => { const v = document.querySelector('video'); v.currentTime = 4; v.pause(); })()`);
  await attendre(4000);
  let pas = 0;
  const boite = () => js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, vx: r.x, vy: r.y, width: r.width, height: r.height }; })()`);
  for (const [nom, [poser, enlever]] of Object.entries(ASPECTS)) {
    const b = await boite();
    if (nom === 'as5-a') {
      await js(l, `(() => { const v = document.querySelector('video'); v.currentTime = 420; const jw = window.jwplayer?.(); jw?.play ? jw.play(true) : v.play(); })()`);
      await attendre(6000);
    }
    if (nom === 'as5-b') await js(page, `Object.assign(document.getElementById('asMissBtn').style, { left: '12px', right: 'auto' })`);
    if (nom.startsWith('as5')) await js(page, `document.querySelectorAll('.as-corner-fs').forEach((x) => { x.style.opacity = '1'; x.style.visibility = 'visible'; })`);
    pas++;
    for (const f of [0.4, 0.45, 0.5]) { await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: b.vx + b.width * f + pas * 9, y: b.vy + b.height * 0.6 + pas * 7 }, page); await attendre(150); }
    if (poser) await js(l, poser);
    await attendre(250);
    const { data } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: b.x, y: nom.startsWith('as4') ? b.y + b.height * 0.55 : b.y, width: b.width, height: b.height * 0.45, scale: 1.6 } }, page);
    fs.writeFileSync(`${dossier}/${nom}.png`, Buffer.from(data, 'base64'));
    if (enlever) await js(l, enlever);
  }
  console.log('fait');
} catch (e) { console.log('échec', e.message); } finally { h.fermer(); }
process.exit(0);
