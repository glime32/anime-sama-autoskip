// La position notée par « Nouvel onglet » suit-elle encore la vidéo après un rechargement de cette extension en pleine
// lecture ? Le 23/12 à 22 h 58 elle s'est figée à 13:31 ; la page rouverte à 23 h 11 y est revenue au lieu de 20:53.
//   NOUVEL=~/chemin/nouvel-onglet node tests/e2e/reprise.mjs my-hero-academia/saison3 17 [--sans-autoskip]
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const seul = args.includes('--sans-autoskip');
const [chemin, ep] = args.filter((x) => !x.startsWith('--'));
const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const autoskip = path.resolve(import.meta.dirname, '../..');
const h = await ouvrirHelium({ extension: seul ? process.env.NOUVEL : `${process.env.NOUVEL},${autoskip}`, limiteSec: 100, surErreur: (e) => dire('ERREUR', String(e).slice(0, 200)) });
const { js, page, cdp } = h;
const fond = async () => {
  for (let i = 0; i < 20; i++) {
    for (const c of (await h.cibles()).filter((x) => x.type === 'service_worker')) {
      const s = await h.entrer(c);
      if (s && (await js(s, `chrome.runtime.getManifest().name`))?.match(/onglet/i)) return s;
    }
    await attendre(400);
  }
  return null;
};
const notee = async () => { const s = await fond(); return s && js(s, `chrome.storage.local.get('reprise').then(({ reprise = {} }) => Object.entries(reprise).filter(([k]) => k.startsWith('as:')).map(([k, e]) => [e.episode, Math.round(e.pos), Math.round((Date.now() - e.maj) / 1000)]))`); };
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && c.url.split('?')[0] === src.split('?')[0]).pop();
  return t ? h.entrer(t) : null;
};
const ou = async () => { const l = await cadre(); return l && js(l, `Math.round(document.querySelector('video')?.currentTime)`); };
let bon = false;
try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1500);
  await js(page, `(() => { const s = document.getElementById('selectEpisodes'); s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await attendre(4000);
  await js(page, `document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' })`);
  let l = await cadre();
  for (let i = 0; i < 6; i++) {
    l = (await cadre()) || l;
    if (await js(l, `Boolean(document.querySelector('video') && !document.querySelector('video').paused)`)) break;
    const r = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...r, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }, page);
    await attendre(2000);
  }
  await attendre(8000);
  dire('vidéo à', await ou(), '| notée [épisode, position, âge en s]', JSON.stringify(await notee()));
  const s = await fond();
  js(s, `chrome.runtime.reload()`, 800);
  dire('Nouvel onglet se recharge');
  await attendre(16000);
  const [vraie, n] = [await ou(), await notee()];
  if (process.env.VOIR) {
    const s2 = await fond();
    dire('cadres', JSON.stringify(await js(s2, `chrome.tabs.query({}).then(async (l) => { const t = l.find((x) => /anime-sama/.test(x.url)); const r = await Promise.race([chrome.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, func: () => [location.hostname, typeof window.repriseLecteur, window.repriseLecteur?.(), window.repriseTard, Boolean(document.querySelector('video')), window.name] }), new Promise((r) => setTimeout(() => r('bloqué'), 5000))]); return r === 'bloqué' ? r : r.map((x) => x.result || x.error?.message); }).catch((e) => String(e))`)));
    dire('script de page', JSON.stringify(await js(s2, `chrome.tabs.query({}).then((l) => { const t = l.find((x) => /anime-sama/.test(x.url)); return chrome.tabs.sendMessage(t.id, { type: 'rpEpisode' }, { frameId: 0 }); }).catch((e) => String(e))`)));
  }
  const proche = n?.find(([, p, age]) => Math.abs(p - vraie) < 8 && age < 8);
  bon = Boolean(proche);
  dire('16 s après, vidéo à', vraie, '| notée', JSON.stringify(n), bon ? '→ SUIVIE' : '→ FIGÉE');
} catch (e) { dire('échec', e.message); } finally { h.fermer(); }
process.exit(bon ? 0 : 1);
