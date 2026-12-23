// Ce qui est écrit à côté de « VF » pour chaque épisode, et des images de cette ligne sous plusieurs aspects.
//   node tests/e2e/canon.mjs dossier-des-images my-hero-academia/saison3:1,2,16 frieren/saison1:1 [--aspects aspects.json]
// aspects.json : { "a": "css…", "b": "css…" }, posés l'un après l'autre sur la même page
import fs from 'node:fs';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--aspects');
const aspects = i < 0 ? { actuel: '' } : JSON.parse(fs.readFileSync(args.splice(i, 2)[1], 'utf8'));
const [dossier, ...demandes] = args;
fs.mkdirSync(dossier, { recursive: true });
const h = await ouvrirHelium({ extension: path.resolve(import.meta.dirname, '../..'), limiteSec: 40 + demandes.length * 30 });
const { js, page } = h;
try {
  await h.cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false }, page);
  for (const demande of demandes) {
    const [chemin, eps] = demande.split(':');
    await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
    for (let k = 0; k < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); k++) await attendre(300);
    await attendre(1500);
    for (const ep of eps.split(',')) {
      await js(page, `(() => { const s = document.getElementById('selectEpisodes'); s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await attendre(400);
      let vu = null;
      for (let k = 0; k < 20 && !vu; k++) { await attendre(400); vu = await js(page, `(() => { const e = document.querySelector('.as-kind'); return e && [e.textContent, e.title]; })()`); }
      console.log(chemin, ep, '|', vu ? vu.join(' | ') : 'rien d’écrit');
      if (!vu) continue;
      for (const [nom, css] of Object.entries(aspects)) {
        await js(page, `(() => { let s = document.getElementById('essai-aspect'); if (!s) { s = document.head.appendChild(document.createElement('style')); s.id = 'essai-aspect'; } s.textContent = ${JSON.stringify(css)}; document.querySelector('.ct-choix').scrollIntoView({ block: 'center' }); })()`);
        await attendre(250);
        const r = await js(page, `(() => { const b = document.querySelector('.ct-choix').getBoundingClientRect(); return { x: b.x - 14 + scrollX, y: b.y - 14 + scrollY, width: Math.min(760, b.width) + 28, height: b.height + 28 }; })()`);
        const { data } = await h.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...r, scale: 1 } }, page);
        fs.writeFileSync(`${dossier}/${chemin.replace('/', '-')}-${ep}-${nom}.png`, Buffer.from(data, 'base64'));
      }
    }
  }
} catch (e) { console.log('échec', e.message); } finally { h.fermer(); }
process.exit(0);
