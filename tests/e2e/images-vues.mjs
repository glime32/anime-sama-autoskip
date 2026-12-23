// Quelles images s'affichent vraiment autour d'un eyecatch ? Écoute l'épisode, le lit, et note chaque image présentée :
// combien montrent encore le carton, et ce que le saut a pris à la scène d'avant et à celle d'après.
//   node tests/e2e/images-vues.mjs my-hero-academia/saison3 1 [--lecteur Vidmoly] [--limite 110] [--sans-saut] [--pose sortie.json]
// --sans-saut : mesure les vrais changements de plan dans l'horloge de ce lecteur
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const lecteurVoulu = option('--lecteur', 'Vidmoly');
const limiteSec = Number(option('--limite', 110));
const connu = option('--bords', null);
const [chemin, ep, langue = 'vostfr'] = args;
const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const h = await ouvrirHelium({ extension: path.resolve(import.meta.dirname, '../..'), limiteSec });
const { js, page } = h;
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).find((c) => c.type === 'iframe' && c.url === src);
  return t ? h.entrer(t) : null;
};
const trouve = async () => {
  const t = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker'));
  return t && js(await h.entrer(t), `chrome.storage.local.get(null).then((o) => { const k = Object.keys(o).find((x) => x.startsWith('as_found_v1:')); return o[k]?.[${ep}]?.found.eyecatch || null; })`);
};

try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/${langue}/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1200);
  await js(page, `(() => { const l = document.getElementById('selectLecteurs'); const i = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes(${JSON.stringify(lecteurVoulu.toLowerCase())})); if (i >= 0) l.selectedIndex = i; const s = document.getElementById('selectEpisodes'); s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  let carton = connu ? { start: Number(connu.split('-')[0]), end: Number(connu.split('-')[1]) } : null;
  while (!carton?.sharp && !connu && Date.now() - debut < (limiteSec - 60) * 1000) { await attendre(1000); carton = (await trouve()) || carton; }
  dire('carton mesuré sur la version légère :', JSON.stringify(carton));
  if (!carton) throw new Error('pas de carton');
  let l = null;
  for (let i = 0; i < 40; i++) {
    l = await cadre();
    if (l && (await js(l, `(() => { const j = window.jwplayer?.(); const v = document.querySelector('video'); if (v) v.muted = true; j?.play ? j.play(true) : v?.play(); return v?.readyState >= 3 && v.currentTime > 0.2; })()`))) break;
    await attendre(400);
  }
  // Un déplacement par script juste après un saut serait pris pour celui d'une autre extension, et défait
  await attendre(6000);
  await js(l, `document.querySelector('video').currentTime = ${carton.start - 4.5}`);
  await js(l, `(() => {
    const v = document.querySelector('video');
    window.vues = [];
    const c = new OffscreenCanvas(16, 9).getContext('2d', { willReadFrequently: true });
    const noter = (_, m) => {
      c.drawImage(v, 0, 0, 16, 9);
      const d = c.getImageData(0, 0, 16, 9).data;
      vues.push([+m.mediaTime.toFixed(3), Array.from({ length: 144 }, (_, i) => Math.round((d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10))]);
      v.requestVideoFrameCallback(noter);
    };
    v.requestVideoFrameCallback(noter);
  })()`);
  for (let i = 0; i < 60; i++) {
    await attendre(500);
    const { t, pause } = await js(l, `(() => { const v = document.querySelector('video'); return { t: v.currentTime, pause: v.paused }; })()`);
    if (t > carton.end + 2.5) break;
    if (pause) await js(l, `(() => { const j = window.jwplayer?.(); j?.play ? j.play(true) : document.querySelector('video').play(); })()`);
  }
  const vues = await js(l, 'vues');
  const ecart = (a, b) => a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) / 144;
  const coupes = vues.slice(1).map(([t, im], i) => ({ avant: vues[i][0], t, ecart: Math.round(ecart(im, vues[i][1])) })).filter((x) => x.ecart >= 12);
  dire(`${vues.length} images vues de ${vues[0]?.[0]} à ${vues.at(-1)?.[0]} ; changements de plan :`, coupes.map((c) => `${c.avant}→${c.t} (${c.ecart})`).join('  '));
  const saut = vues.slice(1).map(([t], i) => [vues[i][0], t]).find(([a, b]) => b - a > 2);
  if (saut) {
    const dedans = vues.filter(([t]) => t >= carton.start && t < carton.end - 0.001);
    dire(`saut de l'image ${saut[0]} à l'image ${saut[1]} ; images du carton affichées : ${dedans.length}`);
  }
} catch (e) {
  dire('échec', e.message);
} finally {
  h.fermer();
}
process.exit(0);
