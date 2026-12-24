// Le plein écran tient-il, vidéo à moitié hors de l'écran ? F, bouton du lecteur, coin de l'extension ; souris et doigt.
// « des fois quand je mets en plein ecran mon anime sama sa m enleve de plein ecran » (23/12, n° 32)
//   node tests/e2e/plein.mjs my-hero-academia/saison3 4 [--sans] [--lecteur Vidmoly] [--limite 170] [--cas f-page,bouton]
//   --suite : le bouton et F mêlés, l'état du lecteur doit suivre ; --pub : une page de pub s'ouvre par-dessus
//   --sans : sans l'extension ; HELIUM=/chemin/helium : un autre navigateur
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const drapeau = (nom) => { const i = args.indexOf(nom); if (i >= 0) args.splice(i, 1); return i >= 0; };
const sans = drapeau('--sans');
const suite = drapeau('--suite');
const pub = drapeau('--pub');
const lecteur = option('--lecteur', 'Vidmoly');
const limiteSec = Number(option('--limite', 170));
const cas = option('--cas', 'f-page,f-lecteur,bouton,doigt').split(',').filter((c) => !(sans && /f-page|coin/.test(c)));
const defiles = option('--defile', 'entier,haut,bas').split(',');
const [chemin, ep, langue = 'vostfr'] = args;

const debut = Date.now();
const dire = (...a) => console.log(`${((Date.now() - debut) / 1000).toFixed(1).padStart(5)}s`, ...a);
const h = await ouvrirHelium({ extension: sans ? null : process.env.EXT || path.resolve(import.meta.dirname, '../..'), limiteSec, surErreur: (e) => dire('ERREUR', String(e).slice(0, 300)) });
const { js, page, cdp } = h;
const chemins = (u) => { try { return new URL(u).pathname; } catch { return null; } };
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && chemins(c.url) === chemins(src)).pop();
  return t ? h.entrer(t) : null;
};
const souris = async (type, p) => cdp('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 }, page);
const clic = async (p) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await souris(type, p); };
const doigt = async (p) => { await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }, page); await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, page); };
const touche = async (key) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0), ...(type === 'keyDown' ? { text: key } : {}) }, page); };
const boite = () => js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, vh: innerHeight }; })()`);
// Un point visible du lecteur
const visible = async (fx = 0.5) => { const b = await boite(); const y0 = Math.max(0, b.y); const y1 = Math.min(b.vh, b.y + b.h); return { x: b.x + b.w * fx, y: (y0 + y1) / 2 }; };

let rates = 0;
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
    window.suivi = [];
    for (const t of ['fullscreenchange', 'fullscreenerror']) document.addEventListener(t, () => suivi.push([Math.round(performance.now()), t === 'fullscreenerror' ? 'refus' : document.fullscreenElement ? 'entre:' + (document.fullscreenElement.id || document.fullscreenElement.className.split(' ')[0]) : 'SORT']));
    addEventListener('scroll', () => suivi.push([Math.round(performance.now()), 'défile ' + Math.round(scrollY)]));
  })()`);
  await attendre(3500);
  let l = null;
  for (let i = 0; i < 40 && !l; i++) { l = await cadre(); await attendre(250); }
  await js(page, `document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' })`);
  for (let i = 0; i < 6; i++) {
    if (await js(l, `(() => { const v = document.querySelector('video'); return Boolean(v && !v.paused && v.readyState > 2); })()`)) break;
    await clic(await visible());
    await attendre(2000);
  }
  dire('en lecture :', await js(l, `!document.querySelector('video').paused`), JSON.stringify(await boite()));
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, page);

  for (const d of defiles) {
    for (const c of cas) {
      if (Date.now() - debut > (limiteSec - 16) * 1000) { dire('plus le temps'); break; }
      // Le navigateur refuse le plein écran dans les 5 s qui suivent une sortie
      if (await js(page, 'Boolean(document.fullscreenElement)')) await js(page, 'document.exitFullscreen()');
      await attendre(5600);
      const b0 = await boite();
      const vers = { entier: `r.top + scrollY - (innerHeight - r.height) / 2`, haut: `r.top + scrollY + r.height * 0.45`, bas: `r.top + scrollY - innerHeight + r.height * 0.55` }[d];
      await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); scrollTo({ top: ${vers}, behavior: 'instant' }); })()`);
      await attendre(700);
      const b = await boite();
      void b0;
      // Là où est son clavier : dans la page, ou dans le lecteur
      if (c === 'f-page') await js(page, `(document.activeElement?.blur(), document.body.focus(), window.focus())`);
      if (c === 'f-lecteur') await js(page, `document.getElementById('playerDF').focus({ preventScroll: true })`);
      await js(page, 'suivi.length = 0');
      const depuis = await js(page, 'Math.round(performance.now())');
      if (c.startsWith('f-')) await touche('f');
      else {
        let p;
        if (c === 'coin') p = await js(page, `(() => { const r = document.getElementById('asCornerFsBtn')?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        else {
          await souris('mouseMoved', await visible(0.45));
          await souris('mouseMoved', await visible(0.5));
          await attendre(300);
          const q = await js(l, `(() => { const e = [...document.querySelectorAll('.jw-icon-fullscreen, .vjs-fullscreen-control, [data-plyr="fullscreen"]')].find((x) => x.getBoundingClientRect().width); const r = e?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2, cache: getComputedStyle(e.closest('.jw-controlbar') || e).opacity }; })()`);
          p = q && { x: b.x + q.x, y: b.y + q.y, cache: q.cache };
        }
        if (!p || p.y < 0 || p.y > b.vh) { dire(`${d.padEnd(6)} ${c.padEnd(9)} — bouton hors de l'écran`); continue; }
        if (c === 'doigt') { await doigt(p); await attendre(250); await doigt(p); } else await clic(p);
      }
      await attendre(5000);
      const s = (await js(page, 'suivi')) || [];
      const fin = await js(page, `Boolean(document.fullscreenElement)`);
      if (!fin) rates++;
      dire(`${d.padEnd(6)} ${c.padEnd(9)} ${fin ? 'tient ' : 'PERDU '} vidéo de ${Math.round(b.y)} à ${Math.round(b.y + b.h)} sur ${b.vh} | ${s.map(([t, e]) => `${t - depuis} ms ${e}`).join(', ') || 'rien ne se passe'}`);
    }
  }
  // Un même bouton, plusieurs fois, mêlé à F : l'état du lecteur doit suivre celui de la page
  const est = () => js(page, 'Boolean(document.fullscreenElement)');
  const bouton = async () => {
    await souris('mouseMoved', await visible(0.45));
    await souris('mouseMoved', await visible(0.5));
    await attendre(300);
    const q = await js(l, `(() => { const e = [...document.querySelectorAll('.jw-icon-fullscreen, .vjs-fullscreen-control, [data-plyr="fullscreen"]')].find((x) => x.getBoundingClientRect().width); const r = e?.getBoundingClientRect(); return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const b = await boite();
    if (q) await clic({ x: b.x + q.x, y: b.y + q.y });
  };
  if (suite) {
    if (await est()) await js(page, 'document.exitFullscreen()');
    await js(page, `document.getElementById('playerDF').scrollIntoView({ block: 'center' })`);
    await attendre(5600);
    let attendu = false;
    // « tenue » : la touche F gardée une demi-seconde, le clavier la répète
    const tenue = async () => {
      const f = { key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, text: 'f' };
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...f }, page);
      for (let i = 0; i < 5; i++) { await attendre(60); await cdp('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat: true, ...f }, page); }
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...f, text: undefined }, page);
    };
    for (const geste of ['bouton', 'f', 'bouton', 'bouton', 'f', 'bouton', 'tenue']) {
      if (geste === 'f') await touche('f'); else if (geste === 'tenue') await tenue(); else await bouton();
      attendu = !attendu;
      await attendre(2600);
      const vrai = await est();
      const cru = await js(l, `(() => { const j = window.jwplayer?.(); return j?.getFullscreen ? j.getFullscreen() : null; })()`);
      if (vrai !== attendu) rates++;
      dire(`suite  ${geste.padEnd(9)} ${vrai === attendu ? 'juste ' : 'FAUX  '} page ${vrai ? 'en plein écran' : 'normale'}, le lecteur croit : ${cru}`);
      attendu = vrai;
      if (!vrai) await attendre(3200);
    }
  }
  if (pub) {
    if (!(await est())) { await touche('f'); await attendre(1500); }
    dire('avant la pub, plein écran :', await est());
    await js(page, 'suivi.length = 0');
    await cdp('Runtime.evaluate', { userGesture: true, expression: `window.open('https://example.com/', '_blank')` }, l);
    await attendre(4000);
    dire('une pub ouvre une page :', JSON.stringify(await js(page, 'suivi.map((x) => x[1])')), '| plein écran :', await est(), '| visible :', await js(page, 'document.visibilityState'));
    for (const t of (await h.cibles()).filter((c) => c.type === 'page' && /example\.com/.test(c.url))) await cdp('Target.closeTarget', { targetId: t.targetId });
    await cdp('Page.bringToFront', {}, page);
    await attendre(7000);
    const revenu = await est();
    if (!revenu) rates++;
    dire('pub fermée, plein écran :', revenu, JSON.stringify(await js(page, 'suivi.map((x) => x[1])')));
  }
  dire(rates ? `${rates} PERDUS` : 'tout tient');
  process.exitCode = rates ? 1 : 0;
} catch (e) {
  dire('échec', e.stack);
  process.exitCode = 1;
} finally {
  h.fermer();
}
process.exit();
