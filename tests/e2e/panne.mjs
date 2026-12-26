// Une panne provoquée dans le lecteur, et ce qu'en fait l'extension.
//   node tests/e2e/panne.mjs my-hero-academia/saison3 17 1290 --panne lent [--plein] [--lecteur Vidmoly] [--limite 110]
//   lent : la playlist du lecteur suivant arrive 15 s trop tard, une fois (23/12, 20 h 20, « Video playback error »)
//   mort : le lecteur suivant ne répond jamais, même rechargé ; il faut passer à un autre
//   coupe : l'épisode en cours perd son lien au milieu (403), un lien neuf marche
//   refus : le serveur de l'épisode en cours tombe (502) pendant que la réserve joue encore, lien neuf compris (3x18, 23/12)
//   perime : longue pause, puis reprise avec un lien périmé ; la playlist répond, les morceaux non (403)
//   sd : tous les lecteurs HD tombent, il ne reste que VOE ; il doit être proposé, pas pris, puis marcher d'un clic
//   aucune : rien n'est cassé, pour comparer
//   --vus 5:0-20 : fait comme s'il avait regardé ce morceau de l'épisode 5 (une répétition n'est sautée que si l'original est vu)
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const drapeau = (nom) => { const i = args.indexOf(nom); if (i >= 0) args.splice(i, 1); return i >= 0; };
const panne = option('--panne', 'aucune');
const lecteur = option('--lecteur', 'Vidmoly');
const limiteSec = Number(option('--limite', 110));
const plein = drapeau('--plein');
const vus = option('--vus', null);
const [chemin, ep, position, langue = 'vostfr'] = args;

const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const h = await ouvrirHelium({
  extension: process.env.EXT || path.resolve(import.meta.dirname, '../..'), limiteSec, lectureLibre: false,
  surErreur: (e) => dire('ERREUR', String(e).slice(0, 300))
});
const { js, page, cdp } = h;

// Chaque cadre est retenu à sa naissance, le temps d'y poser l'écoute de ses requêtes
const cadres = [];
const demandes = new Map();
const VIDEO = /\.(m3u8|ts|m4s|mp4)(\?|$)/i;
let casse = null;
let coupe = false;
let refusees = 0;
let prets = false;
const morts = new Set();
const vieux = new Set();
const jeton = (u) => { try { return new URL(u).searchParams.get('t'); } catch { return null; } };
h.ecouter(async ({ method, params, sessionId }) => {
  if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'iframe') {
    const c = { session: params.sessionId, url: params.targetInfo.url, rang: prets ? cadres.length : 0 };
    cadres.push(c);
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, c.session);
    cdp('Runtime.enable', {}, c.session);
    cdp('Network.enable', {}, c.session);
    cdp('Runtime.runIfWaitingForDebugger', {}, c.session);
  } else if (method === 'Network.requestWillBeSent' && VIDEO.test(params.request.url)) {
    demandes.set(params.requestId, { url: params.request.url, t: Date.now(), cadre: cadres.findIndex((x) => x.session === sessionId) });
  } else if (method === 'Network.responseReceived' && demandes.has(params.requestId)) {
    const d = demandes.get(params.requestId);
    if (params.response.status >= 400 || Date.now() - d.t > 3000 || process.env.TOUT) dire(`réseau cadre ${d.cadre} : ${params.response.status} en ${Date.now() - d.t} ms ${new URL(d.url).hostname}${new URL(d.url).pathname.slice(-22)}`);
  } else if (method === 'Network.loadingFailed' && demandes.has(params.requestId)) {
    const d = demandes.get(params.requestId);
    if (!params.canceled) dire(`réseau cadre ${d.cadre} : ${params.errorText} ${params.blockedReason || ''} après ${Date.now() - d.t} ms ${new URL(d.url).pathname.slice(-22)}`);
  } else if (method === 'Runtime.consoleAPICalled' && /error/i.test(params.args?.[0]?.value || '')) {
    dire(`console cadre ${cadres.findIndex((x) => x.session === sessionId)} :`, params.args.map((a) => a.value ?? JSON.stringify(a.preview?.properties?.map((q) => [q.name, q.value]) || a.description)).join(' ').slice(0, 400));
  } else if (method === 'Fetch.requestPaused') {
    const c = cadres.find((x) => x.session === sessionId);
    const video = VIDEO.test(params.request.url);
    const liste = /\.m3u8(\?|$)/i.test(params.request.url);
    const suivre = () => cdp('Fetch.continueRequest', { requestId: params.requestId }, sessionId);
    if (video && c.rang > 0) casse ??= c.rang;
    const hote = new URL(params.request.url).hostname.split('.').slice(-2).join('.');
    if (panne === 'lent' && liste && c.rang === casse) { dire('playlist retenue 15 s, cadre', c.rang); await attendre(15000); return suivre(); }
    if (panne === 'mort' && video && c.rang > 0) {
      if (!morts.size) morts.add(hote);
      if (morts.has(hote) && !refusees++) dire('lecteur suivant mort :', hote, 'cadre', c.rang);
      if (morts.has(hote)) return cdp('Fetch.failRequest', { requestId: params.requestId, errorReason: 'ConnectionReset' }, sessionId);
    }
    if (video && !coupe && c.rang === 0) { vieux.add(jeton(params.request.url)); c.hote = hote; }
    if (panne === 'refus' && coupe && video && hote === cadres.find((x) => x.rang === 0 && x.hote)?.hote) return cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 502 }, sessionId);
    if (panne === 'perime' && coupe && video && !liste && vieux.has(jeton(params.request.url))) return cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 403 }, sessionId);
    if (panne === 'sd' && coupe && video && /ansembed|vidmoly|uqload/.test(params.request.headers.Referer || '')) return cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 502 }, sessionId);
    if (panne === 'coupe' && coupe && video && c.rang === 0) return cdp('Fetch.fulfillRequest', { requestId: params.requestId, responseCode: 403 }, sessionId);
    return suivre();
  }
  return undefined;
});
await cdp('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }] }, page);

const chemins = (u) => { try { return new URL(u).pathname; } catch { return null; } };
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && chemins(c.url) === chemins(src)).pop();
  return t ? h.entrer(t) : null;
};
const etat = async () => {
  const l = await cadre();
  const v = l && (await js(l, `(() => { const v = document.querySelector('video'); const e = document.getElementById('error'); return v && { t: +v.currentTime.toFixed(1), pause: v.paused, pret: v.readyState, muet: v.muted, volume: v.volume, erreur: (e && getComputedStyle(e).display !== 'none' && e.textContent) || undefined }; })()`, 2500));
  const p = await js(page, `({ ep: document.getElementById('selectEpisodes')?.selectedIndex + 1, lecteur: document.getElementById('selectLecteurs')?.selectedOptions[0]?.textContent.replace(/^.*·\\s*/, '').trim(), hote: (() => { try { return new URL(document.getElementById('playerDF').src).hostname; } catch { return null; } })(), plein: Boolean(document.fullscreenElement), avis: document.getElementById('asNextBanner')?.classList.contains('as-visible') ? document.getElementById('asNextBanner').innerText.replace(/\\n/g, ' ') : undefined })`);
  return { ...p, ...v };
};

try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/${langue}/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1500);
  await js(page, `(() => {
    const l = document.getElementById('selectLecteurs');
    const i = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes(${JSON.stringify(lecteur.toLowerCase())}));
    if (i >= 0) l.selectedIndex = i;
    const s = document.getElementById('selectEpisodes');
    s.selectedIndex = ${ep - 1};
    s.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await attendre(3000);
  let l = null;
  for (let i = 0; i < 40 && !l; i++) { l = await cadre(); await attendre(250); }
  // Un vrai clic, au milieu du lecteur : un geste simulé par script ne vaut rien pour un autre lecteur, ni pour le plein écran
  await js(page, `document.querySelector('.ct-lecteur').scrollIntoView({ block: 'center' })`);
  await attendre(400);
  const clic = async () => {
    const r = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...r, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }, page);
  };
  for (let i = 0; i < 5; i++) {
    if (await js(l, `(() => { const v = document.querySelector('video'); return Boolean(v && !v.paused); })()`)) break;
    await clic();
    await attendre(1500);
  }
  for (let i = 0; i < 40 && !(await js(l, `document.querySelector('video').readyState >= 3 && document.querySelector('video').duration > 300`)); i++) await attendre(300);
  // Un déplacement juste après un saut serait défait
  await attendre(12000);
  if (plein) {
    for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, ...(type === 'keyDown' ? { text: 'f' } : {}) }, page);
    await attendre(1200);
    dire('plein écran :', await js(page, 'Boolean(document.fullscreenElement)'));
  }
  // Ce qui a été chargé pendant la mise en place ne compte pas comme « suivant »
  cadres.forEach((c) => { c.rang = 0; });
  prets = true;
  casse = null;
  morts.clear();
  if (vus) {
    const [n, de, a] = vus.split(/[:-]/).map(Number);
    let sw = null;
    for (let i = 0; i < 10 && !sw; i++) { sw = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker')); if (!sw) await attendre(300); }
    dire('déjà vus :', await js(await h.entrer(sw), `chrome.storage.local.get(null).then(async (o) => { const k = Object.keys(o).find((x) => x.startsWith('as_vus_v1:')); if (!k) return 'aucune clé'; o[k][${n}] = [[${de}, ${a}]]; await chrome.storage.local.set({ [k]: o[k] }); return k + ' ' + JSON.stringify(o[k]); })`));
  }
  // L'extension défend chacun de ses sauts quatre fois contre un déplacement sans geste, et deux sauts peuvent se suivre :
  // on revise jusqu'à ce que la position tienne (26/12)
  for (let i = 0; i < 12; i++) {
    await js(l, `document.querySelector('video').currentTime = ${position}`);
    await attendre(panne === 'coupe' || panne === 'sd' || panne === 'refus' ? 2500 : 4000);
    const e = await etat();
    if (e.t >= position) break;
    dire('ramenée derrière', JSON.stringify(e));
    if (i === 11) throw new Error(`la vidéo ne reste pas à ${position} s`);
  }
  dire('départ', JSON.stringify(await etat()));
  if (panne === 'coupe' || panne === 'sd') { await attendre(4000); coupe = true; dire('lien coupé'); await js(l, `document.querySelector('video').currentTime += 60`); }

  if (panne === 'refus') { await attendre(5000); coupe = true; dire('le serveur tombe'); }
  if (panne === 'perime') {
    await attendre(5000);
    await clic();
    await attendre(1500);
    dire('en pause', JSON.stringify(await etat()));
    coupe = true;
    await attendre(6000);
    await clic();
    dire('il relance, lien périmé');
  }
  let avant = '';
  if (panne === 'sd') {
    const VOE = /voe|teresapolitical/i;
    const BOUTON = `(() => { const e = document.querySelector('.as-sd'); return e && !e.hidden ? e.textContent : ''; })()`;
    let propose = '';
    let e = await etat();
    while (!propose && !VOE.test(e.lecteur + e.hote) && Date.now() - debut < (limiteSec - 35) * 1000) {
      await attendre(500);
      propose = await js(page, BOUTON);
      e = await etat();
    }
    dire(propose ? `proposé : « ${propose} »` : 'rien proposé', '| lecteur en place :', e.lecteur, e.hote);
    const visible = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); const x = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return x?.id; })()`);
    dire('au milieu du lecteur :', visible);
    if (process.env.IMAGE) (await import('node:fs')).writeFileSync(process.env.IMAGE, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, page)).data, 'base64'));
    if (!propose || VOE.test(e.lecteur + e.hote) || visible !== 'playerDF') { dire('RATÉ : un lecteur SD pris sans lui, ou pas proposé'); process.exitCode = 1; }
    if (propose) await js(page, `document.querySelector('.as-sd button').click()`);
  }
  while (Date.now() - debut < (limiteSec - 12) * 1000) {
    await attendre(500);
    const e = await etat();
    const cle = [e.ep, e.lecteur, e.hote, e.plein, e.pause, e.pret > 2, e.erreur, e.avis].join('|');
    if (cle !== avant) dire(JSON.stringify(e));
    avant = cle;
    // L'épisode suivant joue pour de bon ailleurs que chez le mort
    if (panne === 'mort' && e.ep === Number(ep) + 1 && refusees && !e.pause && e.pret > 2 && e.t > 15) break;
  }
  const [a, b] = [await etat(), await attendre(3000).then(etat)];
  dire('fin', JSON.stringify(b));
  // Quelle que soit la panne, à la fin ça joue
  const joue = !b.pause && b.pret > 2 && b.t > a.t + 1;
  if (!joue) dire('RATÉ : la lecture ne repart pas');
  process.exitCode ||= joue ? 0 : 1;
  if (/^(mort|lent)$/.test(panne) && b.ep !== Number(ep) + 1) { dire(`RATÉ : jamais passé à l'épisode ${Number(ep) + 1}, la panne n'a pas été essayée`); process.exitCode = 1; }
  if (panne === 'mort') { dire(`${refusees} demandes refusées chez`, [...morts].join(', ') || 'personne'); if (!refusees) { dire('RATÉ : aucun lecteur suivant mort'); process.exitCode = 1; } }
} catch (e) {
  dire('échec', e.message);
  process.exitCode ??= 1;
}
try {
  let fond = null;
  for (let i = 0; i < 10 && !fond; i++) {
    fond = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker'));
    if (!fond) { await js(page, `document.getElementById('selectEpisodes').dispatchEvent(new Event('change'))`); await attendre(500); }
  }
  const lignes = (await js(await h.entrer(fond), `journal.vider().then(() => journal.lire())`)) || [];
  for (const { t, n, e, d } of lignes.filter((x) => /suite|page|lecture|pause|plein|precharge|refus|erreur|secours|panne|muet|malade|serveur|saut|chaud/.test(x.e))) console.log(`      ${t.slice(11, 23)} ${n || ''} ${e} ${JSON.stringify(d).slice(0, 260)}`);
} catch (e) {
  dire('journal illisible', e.message);
} finally {
  h.fermer();
}
process.exit();
