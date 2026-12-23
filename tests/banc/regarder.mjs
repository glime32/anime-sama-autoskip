// Planche d'images prises dans la vraie vidéo (Uqload, 360p), à des instants choisis, pour trancher à l'œil.
//   node tests/banc/regarder.mjs sortie.jpg my-hero-academia/saison6 3 0,8,16,24 [langue]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { attendre, ouvrirHelium } from './helium.mjs';

const [sortie, chemin, ep, liste, langue = 'vostfr'] = process.argv.slice(2);
const instants = liste.split(',').map(Number);
const mn = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const h = await ouvrirHelium({ extension: path.resolve(import.meta.dirname, '../..'), limiteSec: 50 + instants.length * 2 });
const { js, page } = h;
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).find((c) => c.type === 'iframe' && c.url === src);
  return t ? h.entrer(t) : null;
};
try {
  let fond = null;
  for (let i = 0; i < 40 && !fond; i++) {
    const t = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker'));
    fond = t && (await h.entrer(t));
    await attendre(200);
  }
  await js(fond, `chrome.storage.local.set({ as_settings_v1: { enabled: false } })`);
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/${langue}/`);
  for (let i = 0; i < 80 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await js(page, `(() => { const l = document.getElementById('selectLecteurs'); const i = [...l.options].findIndex((o) => /uqload/i.test(o.textContent)); if (i >= 0 && l.selectedIndex !== i) { l.selectedIndex = i; l.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
  for (let calme = 0; calme < 4; calme++) {
    if (await js(page, `(() => { const e = document.getElementById('selectEpisodes'); if (e.selectedIndex === ${ep - 1}) return false; e.selectedIndex = ${ep - 1}; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`)) calme = -1;
    await attendre(500);
  }
  for (let i = 0; i < 90; i++) {
    const l = await cadre();
    if (l && (await js(l, `(() => { const v = document.querySelector('video'); if (v?.paused) { v.muted = true; v.play().catch(() => {}); } return v?.readyState >= 2 && v.currentTime > 0.1; })()`))) break;
    await attendre(300);
  }
  const l = await cadre();
  const args = [];
  for (const t of instants) {
    const image = await js(l, `(async () => {
      const v = document.querySelector('video');
      v.currentTime = ${t};
      await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); setTimeout(r, 6000); });
      await new Promise((r) => setTimeout(r, 120));
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = 180;
      c.getContext('2d').drawImage(v, 0, 0, 320, 180);
      return c.toDataURL('image/jpeg', 0.8).split(',')[1];
    })()`, 9000);
    if (!image) continue;
    const f = `${h.profil}/v${String(t).padStart(6, '0')}.jpg`;
    fs.writeFileSync(f, Buffer.from(image, 'base64'));
    args.push('-label', mn(t), f);
  }
  execFileSync('magick', ['montage', ...args, '-tile', '7x', '-geometry', '+3+3', '-background', '#0b0f14', '-fill', '#e5e7eb', '-pointsize', '15', sortie]);
  console.log('planche :', sortie, args.length / 3, 'images');
} catch (e) {
  console.log('échec', e.message.slice(0, 200));
} finally {
  h.fermer();
}
process.exit(0);
