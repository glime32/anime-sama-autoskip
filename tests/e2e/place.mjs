// Helium tué net en pleine lecture, puis rouvert sur le même épisode : la place revient-elle à 10 s près ? La position est
// notée par « Nouvel onglet ». Le 28/12, arrêté une seconde avant l'ending, l'épisode est reparti de zéro.
//   NOUVEL=~/extensions/nouvel-onglet node tests/e2e/place.mjs my-hero-academia/saison3 4 1309 [--pause] [--avec-autoskip]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const [chemin, ep, vers] = args.filter((x) => !x.startsWith('--'));
const extension = [process.env.NOUVEL, ...(args.includes('--avec-autoskip') ? [path.resolve(import.meta.dirname, '../..')] : [])].join(',');
const garde = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-place-'));
const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);

async function ouvrir() {
  const h = await ouvrirHelium({ extension, limiteSec: 110 });
  const { js, page, cdp } = h;
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1500);
  await js(page, `(() => { const s = document.getElementById('selectEpisodes'); if (s.selectedIndex === ${ep - 1}) return; s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await attendre(4000);
  await js(page, `document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' })`);
  const cadre = async () => {
    const src = await js(page, `document.getElementById('playerDF')?.src`);
    const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && c.url.split('?')[0] === src.split('?')[0]).pop();
    return t ? h.entrer(t) : null;
  };
  let l = null;
  for (let i = 0; i < 8; i++) {
    l = (await cadre()) || l;
    if (l && (await js(l, `Boolean(document.querySelector('video')?.currentTime > 0 && !document.querySelector('video').paused)`))) break;
    const r = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...r, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }, page);
    await attendre(2500);
  }
  return { ...h, video: (code) => js(l, `(() => { const v = document.querySelector('video'); ${code} })()`) };
}

let bon = false;
let h;
try {
  h = await ouvrir();
  await attendre(4000);
  await h.video(`v.currentTime = ${vers};`);
  // Bloquée au saut, elle ne prouverait rien : douze secondes vraiment jouées
  let t = 0;
  for (let i = 0; i < 40 && !(t > Number(vers) + 12); i++) { await attendre(1000); t = await h.video('if (v.paused) v.play().catch(() => {}); return v.currentTime;'); }
  if (!(t > Number(vers) + 12)) throw new Error(`la vidéo ne joue pas : ${t}, ${JSON.stringify(await h.video('return [v.paused, v.seeking, v.readyState, v.buffered.length];'))}`);
  if (args.includes('--pause')) { await h.video(`v.currentTime = ${vers}; v.pause();`); await attendre(2500); }
  const avant = await h.video('return v.currentTime;');
  process.env.GARDER = garde;
  h.fermer();
  dire('tué net à', avant);
  delete process.env.GARDER;
  process.env.MODELE = garde;
  h = await ouvrir();
  await attendre(1500);
  const apres = await h.video('return v.currentTime;');
  bon = avant > 60 && Math.abs(apres - avant) <= 10;
  dire('rouvert à', apres, bon ? '→ REVENUE' : '→ PERDUE');
} catch (e) { dire('échec', e.message); } finally { h?.fermer(); fs.rmSync(garde, { recursive: true, force: true }); }
process.exit(bon ? 0 : 1);
