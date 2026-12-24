// Mise à jour en place, page ouverte : la vidéo reste, et la page suit les règles de la version neuve sans être rechargée.
//   node tests/e2e/maj.mjs dossier-de-l-ancienne-version [--limite 90]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const [ancienne] = process.argv.slice(2);
const neuve = path.resolve(import.meta.dirname, '../..');
const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-maj-'));
const poser = (de) => { for (const f of ['src', 'icons', 'manifest.json']) fs.cpSync(`${de}/${f}`, `${dossier}/${f}`, { recursive: true }); };
poser(ancienne);

const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const h = await ouvrirHelium({ extension: dossier, limiteSec: 90, surErreur: (e) => dire('ERREUR', String(e).slice(0, 300)) });
const { js, page } = h;
const verifier = (nom, bon, vu) => { dire(bon ? 'bon ' : 'RATÉ', nom, '|', JSON.stringify(vu)); if (!bon) process.exitCode = 1; };
const nu = (u) => { try { return new URL(u).pathname; } catch { return null; } };
const video = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && nu(c.url) === nu(src)).pop();
  return t ? js(await h.entrer(t), `(() => { const v = document.querySelector('video'); if (!v) return null; v.muted = true; if (v.paused) v.play().catch(() => {}); return v.readyState >= 2 ? v.currentTime : null; })()`) : null;
};
const fond = async () => { const t = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker')); return t && h.entrer(t); };
const numero = async () => { const f = await fond(); return f && js(f, 'chrome.runtime.getManifest().version'); };
const pastille = () => js(page, `[...document.querySelectorAll('.as-chip-text')].map((e) => e.textContent).join(' // ')`);

try {
  await h.aller('https://anime-sama.tv/catalogue/my-hero-academia/saison6/vostfr/');
  for (let i = 0; i < 80 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 3`)); i++) await attendre(300);
  await attendre(1500);
  await js(page, `(() => { const l = document.getElementById('selectLecteurs'); l.selectedIndex = [...l.options].findIndex((o) => /uqload/i.test(o.textContent)); const e = document.getElementById('selectEpisodes'); e.selectedIndex = 5; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  let t = null;
  for (let i = 0; i < 90 && t === null; i++) { await attendre(300); t = await video(); }
  await attendre(2000);
  dire('avant :', await numero(), '| vidéo à', t, '|', await pastille());
  const adresse = await js(page, `document.getElementById('playerDF').src`);

  poser(neuve);
  h.cdp('Runtime.evaluate', { expression: 'chrome.runtime.reload()' }, await fond());
  await attendre(7000);
  let v = null;
  for (let i = 0; i < 20 && !(v = await numero().catch(() => null)); i++) await attendre(500);
  verifier('version neuve chargée', v === JSON.parse(fs.readFileSync(`${neuve}/manifest.json`, 'utf8')).version, v);
  verifier('même vidéo, page pas rechargée', (await js(page, `document.getElementById('playerDF').src`)) === adresse && (await video()) !== null, await video());

  // Ce que la page répond au secours quand Vidmoly et Uqload sont tombés
  const r = await js(page, `new Promise((fini) => {
    const infos = [...document.getElementById('selectLecteurs').options].map((o, k) => ({ k, nom: o.textContent }));
    const avoid = infos.filter((x) => !/voe/i.test(x.nom)).map((x) => x.k);
    const recues = [];
    addEventListener('message', (e) => { if (e.data?.dir === 'from-main' && e.data.reqId === 987654) recues.push(e.data.payload); });
    for (const channel of ['AS_HOST_BRIDGE_2']) postMessage({ channel, dir: 'to-main', reqId: 987654, action: 'RESOLVE_EPISODE', payload: { episodeIndex: 5, preferredHostName: 'Vidmoly', avoid } }, '*');
    setTimeout(() => fini(recues.map((x) => ({ ok: x.ok, sd: x.sd?.playerName }))), 3000);
  })`);
  verifier('une seule réponse, VOE proposé et pas pris', r?.length === 1 && r[0].ok === false && r[0].sd === 'VOE', r);

  const avant = await pastille();
  await js(page, `document.getElementById('nextEpisode').click()`);
  let apres = avant;
  for (let i = 0; i < 30 && (apres === avant || !/OP|Rés/.test(apres)); i++) { await attendre(400); apres = await pastille(); }
  verifier('« Suivant » du site : la pastille suit', apres !== avant && /AutoSkip · /.test(apres), [avant, apres]);
} catch (e) {
  dire('échec', e.message);
  process.exitCode = 1;
} finally {
  h.fermer();
  fs.rmSync(dossier, { recursive: true, force: true });
}
process.exit();
