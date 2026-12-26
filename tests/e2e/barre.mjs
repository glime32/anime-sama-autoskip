// Les passages en couleur sur la vraie barre de chaque lecteur, et le bouton « Raté » cliqué pour de vrai.
//   node tests/e2e/barre.mjs my-hero-academia/saison3 4 dossier-images [--lecteurs Vidmoly,Uqload,VOE] [--limite 80]
import fs from 'node:fs';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const lecteurs = option('--lecteurs', 'Vidmoly').split(',');
const limiteSec = Number(option('--limite', 80));
const [chemin, ep, dossier] = args;
fs.mkdirSync(dossier, { recursive: true });
const h = await ouvrirHelium({ extension: process.env.EXT || path.resolve(import.meta.dirname, '../..'), limiteSec, surErreur: (e) => console.log('ERREUR', String(e).slice(0, 300)) });
const { js, page, cdp } = h;
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  // VOE renvoie vers un autre domaine : même chemin, autre adresse
  const nu = (u) => { try { return new URL(u).pathname; } catch { return null; } };
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && nu(c.url) === nu(src)).pop();
  return t ? h.entrer(t) : null;
};
const souris = (type, p) => cdp('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, page);
const boite = (id) => js(page, `(() => { const r = document.getElementById('${id}')?.getBoundingClientRect(); return r && { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
let rates = 0;

try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1200);
  for (const nom of lecteurs) {
    await js(page, `(() => {
      const l = document.getElementById('selectLecteurs');
      const i = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes(${JSON.stringify(nom.toLowerCase())}));
      if (i >= 0) { l.selectedIndex = i; l.dispatchEvent(new Event('change', { bubbles: true })); }
      const s = document.getElementById('selectEpisodes');
      s.selectedIndex = ${ep - 1};
      s.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' });
    })()`);
    await attendre(4000);
    let l = null;
    for (let i = 0; i < 5; i++) {
      l = await cadre();
      if (l && await js(l, `Boolean(document.querySelector('video') && !document.querySelector('video').paused && document.querySelector('video').duration > 300)`)) break;
      const b = await boite('playerDF');
      const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await souris(type, p);
      await attendre(2000);
    }
    await attendre(6000);
    const b = await boite('playerDF');
    // La souris bouge : les commandes du lecteur et le bouton « Raté » se montrent
    for (const f of [0.4, 0.45, 0.5]) { await souris('mouseMoved', { x: b.x + b.width * f, y: b.y + b.height * 0.6 }); await attendre(150); }
    const vu = l && await js(l, `(() => {
      const e = document.querySelector('.as-bands');
      const v = document.querySelector('video');
      if (!e) return { barre: false, classes: [...new Set([...document.querySelectorAll('[class*="slider"],[class*="progress"],[class*="seek"]')].map((x) => x.className).filter((x) => typeof x === 'string'))].slice(0, 12) };
      const r = e.getBoundingClientRect();
      const rail = e.parentNode.getBoundingClientRect();
      return { barre: true, large: Math.round(r.width), rail: Math.round(rail.width), haut: Math.round(r.height), dessous: Math.round(r.y - rail.y - rail.height / 2),
        parts: [...e.children].map((x) => { const q = x.getBoundingClientRect(); return [x.dataset.kind, Math.round((q.x - r.x) / r.width * v.duration), Math.round(q.width / r.width * v.duration)]; }) };
    })()`);
    if (!vu?.barre || vu.large !== vu.rail || vu.dessous < 5) rates++;
    console.log(`${nom} : ${JSON.stringify(vu)} | pastille : ${await js(page, `document.querySelector('.as-chip-text')?.textContent`)}`);
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' }, page);
    fs.writeFileSync(`${dossier}/barre-${nom.toLowerCase()}.png`, Buffer.from(data, 'base64'));

    // Vidmoly montre « Télécharger » en pause, dans le coin de nos boutons
    if (l) await js(l, `document.querySelector('video').pause()`);
    await attendre(1200);
    const dl = l && await js(l, `(() => { const e = document.querySelector('.dl-btn-container'); const r = e?.getBoundingClientRect(); return r && { x: r.x, y: r.y, width: r.width, height: r.height, vu: getComputedStyle(e).visibility === 'visible' }; })()`);
    for (const id of ['asMissBtn', 'asCornerFsBtn']) {
      const n = await boite(id);
      const haut = Math.round(n.y - b.y);
      if (haut !== 70) rates++;
      if (!dl) { console.log(`  ${id} à ${haut} px du haut`); continue; }
      const touche = n.x < b.x + dl.x + dl.width && n.x + n.width > b.x + dl.x && n.y < b.y + dl.y + dl.height && n.y + n.height > b.y + dl.y;
      if (touche || !dl.vu) rates++;
      console.log(`  ${id} ${touche ? 'TOUCHE' : `à ${haut} px du haut, sous`} « Télécharger »${dl.vu ? '' : ' (pas montré)'}`);
    }
    for (const f of [0.4, 0.45, 0.5]) { await souris('mouseMoved', { x: b.x + b.width * f, y: b.y + b.height * 0.6 }); await attendre(150); }
    const pause = await cdp('Page.captureScreenshot', { format: 'png' }, page);
    fs.writeFileSync(`${dossier}/pause-${nom.toLowerCase()}.png`, Buffer.from(pause.data, 'base64'));

    const m = await boite('asMissBtn');
    const quand = l && await js(l, `document.querySelector('video').currentTime`);
    if (m) for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await souris(type, { x: m.x + m.width / 2, y: m.y + m.height / 2 });
    await attendre(500);
    const avis = await js(page, `document.getElementById('asNextBanner')?.innerText.replace(/\\n/g, ' ')`);
    const clavier = await js(page, `document.activeElement?.id`);
    if (!/Noté à/.test(avis || '') || clavier !== 'playerDF') rates++;
    console.log(`  Raté cliqué à ${Math.round(quand)} s : « ${avis} », clavier : ${clavier}`);
    const image = await cdp('Page.captureScreenshot', { format: 'png' }, page);
    fs.writeFileSync(`${dossier}/rate-${nom.toLowerCase()}.png`, Buffer.from(image.data, 'base64'));
  }
  let fond = null;
  for (let i = 0; i < 10 && !fond; i++) { fond = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker')); if (!fond) await attendre(400); }
  const lignes = fond ? (await js(await h.entrer(fond), `journal.vider().then(() => journal.lire())`)) || [] : [];
  for (const { t, e, d } of lignes.filter((x) => /^(rate|barre_coloree)$/.test(x.e))) console.log(`      ${t.slice(11, 19)} ${e} ${JSON.stringify(d).slice(0, 500)}`);
  console.log(rates ? `${rates} RATÉS` : 'tout est bon');
} catch (e) { console.log('échec', e.message); rates++; } finally { h.fermer(); }
process.exit(rates ? 1 : 0);
