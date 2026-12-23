// Essai réel : le vrai site, le vrai lecteur, dans un Helium sans fenêtre, muet, au profil jetable
// (aucune position de reprise gardée).
//   node tests/e2e/essai.mjs my-hero-academia/saison2 [--lecteur Uqload] [--limite 100] ÉTAPE…
// Étapes : 16:0:30         épisode 16, départ à 0 s, 30 s de lecture
//          16:ecoute:60    attend (60 s au plus) que l'épisode 16 ait été écouté et comparé à ses voisins
//          suite:1300:40   dans l'épisode en cours, va à 1300 s et regarde 40 s (enchaînement compris)
//          recharger:0:15  recharge la page et regarde 15 s sans rien toucher
//          recule:2:6      deux appuis sur la flèche gauche, puis regarde 6 s
//          plein           touche F, et dit si la page est en plein écran
//          MAJ             recharge l'extension en pleine lecture
//          journal         le journal de l'extension
//          cpu             le temps de processeur pris jusque-là
// EXT=dossier[,dossier…]   une autre version, ou d'autres extensions à côté
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ouvrirHelium, attendre } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const lecteurVoulu = option('--lecteur', null);
const limiteSec = Number(option('--limite', 100));
const [chemin, ...plan] = args;
const [serie, saison, langue = 'vostfr'] = chemin.split('/');
const extension = process.env.EXT || path.resolve(import.meta.dirname, '../..');

const debut = Date.now();
const dire = (...a) => console.log(`${String(Math.round((Date.now() - debut) / 1000)).padStart(3)}s`, ...a);
const h = await ouvrirHelium({ extension, limiteSec, surErreur: (e) => dire('ERREUR', String(e).slice(0, 400)) });
const { js, page } = h;

const fondDe = async () => {
  const t = (await h.cibles()).find((c) => c.type === 'service_worker' && c.url.includes('service-worker'));
  return t && h.entrer(t);
};
const bandeau = () => js(page, `[...document.querySelectorAll('.as-chip-text')].map((e) => e.textContent).join(' // ')`);
const lecteur = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  // VOE renvoie vers un autre domaine : même chemin, autre adresse
  const chemin = (u) => { try { return new URL(u).pathname; } catch { return null; } };
  const cadres = (await h.cibles()).filter((c) => c.type === 'iframe');
  const t = cadres.find((c) => c.url === src) || cadres.find((c) => src && chemin(c.url) === chemin(src));
  return t && h.entrer(t);
};
const SUIVI = `(() => {
  const v = document.querySelector('video');
  if (!v || window.sauts) return;
  window.sauts = [];
  window.blocages = 0;
  let t = v.currentTime;
  let vu = performance.now();
  v.addEventListener('timeupdate', () => {
    const recul = t - v.currentTime;
    if (Math.abs(recul) > 2.5 || recul > 0.3) sauts.push(t.toFixed(1) + '→' + v.currentTime.toFixed(1));
    if (performance.now() - vu > 2500 && !v.paused) blocages++;
    t = v.currentTime;
    vu = performance.now();
  });
})()`;

const PLEIN = `(document.fullscreenElement && (document.fullscreenElement.id || document.fullscreenElement.className)) || ''`;
// Ce qui reste affiché par-dessus la vidéo
const BOUTONS = `(() => {
  const vu = (e) => { const s = e && getComputedStyle(e); return Boolean(e && e.offsetParent !== null && s.visibility !== 'hidden' && Number(s.opacity) > 0.05); };
  const jw = document.querySelector('.jwplayer');
  return {
    calquePause: vu(document.querySelector('.anime-pause-overlay')),
    boutons: jw ? !jw.classList.contains('jw-flag-user-inactive') : null,
    reprise: vu(document.getElementById('resume-overlay')),
    pause: document.querySelector('video').paused
  };
})()`;

// Par le lecteur, comme un vrai clic : lancée directement, la vidéo ne garde que quelques secondes de réserve
const LANCER = `(() => {
  const v = document.querySelector('video');
  if (!v) return;
  v.muted = true;
  const jw = window.jwplayer?.();
  if (jw?.getState && jw.getState() !== 'playing') jw.play(true);
  else if (v.paused) v.play().catch(() => {});
})()`;

async function pret() {
  for (let i = 0; i < 100; i++) {
    const l = await lecteur();
    if (l && (await js(l, `document.querySelector('video')?.readyState >= 1`))) return l;
    if (l) await js(l, LANCER);
    await attendre(400);
  }
  return null;
}

async function choisir(ep) {
  // Le site remet parfois l'épisode 1 pendant son démarrage
  for (let calme = 0; calme < 4; calme++) {
    const change = await js(page, `(() => {
      const s = document.getElementById('selectEpisodes');
      if (s.selectedIndex === ${ep - 1}) return false;
      s.selectedIndex = ${ep - 1};
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    if (change) calme = -1;
    await attendre(700);
  }
}

async function regarder(position, duree) {
  let l = await pret();
  if (!l) return dire('le lecteur ne répond pas');
  await js(l, `${SUIVI}; ${LANCER}`);
  if (position) {
    await attendre(1500);
    await js(l, `document.querySelector('video').currentTime = ${position}`);
  }
  let avant = await js(page, `document.getElementById('playerDF')?.src`);
  let quitte = null;
  let boutons = 0;
  const fin = Date.now() + duree * 1000;
  while (Date.now() < fin) {
    await attendre(250);
    const src = await js(page, `document.getElementById('playerDF')?.src`);
    if (src !== avant) {
      avant = src;
      quitte = Date.now();
      dire('→ épisode', await js(page, `document.getElementById('selectEpisodes').selectedIndex + 1`), '| bannière :', await js(page, `document.getElementById('asNextBanner')?.innerText?.replace(/\\n/g, ' · ')`));
      l = await pret();
      await js(l, SUIVI);
    }
    if (quitte && l && (await js(l, `(() => { const v = document.querySelector('video'); return !v.paused && v.readyState >= 3; })()`))) {
      dire(`l'image repart en ${((Date.now() - quitte) / 1000).toFixed(1)} s à`, await js(l, `document.querySelector('video').currentTime.toFixed(1)`));
      quitte = null;
      boutons = Date.now() + 4000;
    }
    if (boutons && Date.now() > boutons) {
      boutons = 0;
      dire('4 s après :', JSON.stringify(await js(l, BOUTONS)), '| plein écran :', (await js(page, PLEIN)) || 'non');
    }
  }
  const etat = await js(l, `(() => { const v = document.querySelector('video'); return { t: v.currentTime.toFixed(1), d: Math.round(v.duration), pause: v.paused, v: v.volume, sauts: sauts.join(' '), blocages }; })()`);
  dire(`épisode ${await js(page, `document.getElementById('selectEpisodes').selectedIndex + 1`)} |`, await bandeau(), '|', JSON.stringify(etat));
}

try {
  await h.aller(`https://anime-sama.tv/catalogue/${serie}/${saison}/${langue}/`);
  for (let i = 0; i < 90 && !/OP|ED|Mid|Analyse/.test((await bandeau()) || ''); i++) await attendre(400);
  await attendre(1500);
  if (lecteurVoulu) {
    await js(page, `(() => {
      const s = document.getElementById('selectLecteurs');
      const i = [...s.options].findIndex((o) => o.textContent.toLowerCase().includes(${JSON.stringify(lecteurVoulu.toLowerCase())}));
      if (i >= 0 && s.selectedIndex !== i) { s.selectedIndex = i; s.dispatchEvent(new Event('change', { bubbles: true })); }
    })()`);
    await attendre(2500);
  }

  for (const etape of plan) {
    const [ep, position, duree] = etape.split(':');
    if (etape === 'MAJ') {
      const f = `${extension}/manifest.json`;
      const avant = fs.readFileSync(f, 'utf8');
      const m = JSON.parse(avant);
      m.version += '.1';
      fs.writeFileSync(f, JSON.stringify(m));
      h.cdp('Runtime.evaluate', { expression: 'chrome.runtime.reload()' }, await fondDe());
      await attendre(6000);
      fs.writeFileSync(f, avant);
      dire('mise à jour |', await bandeau());
    } else if (etape === 'cpu') {
      // Secondes de processeur, par sorte de processus du navigateur d'essai
      const total = {};
      for (const l of execFileSync('ps', ['-eo', 'cputimes,args']).toString().split('\n').filter((x) => x.includes(h.profil))) {
        const sorte = /extension-process/.test(l) ? 'extension' : l.match(/--type=(\S+)/)?.[1] || 'navigateur';
        total[sorte] = (total[sorte] || 0) + parseInt(l, 10);
      }
      dire('processeur, en secondes :', JSON.stringify(total));
    } else if (etape === 'journal') {
      await attendre(1500);
      const lignes = (await js(await fondDe(), `journal.vider().then(() => journal.lire())`)) || [];
      for (const { t, n, e, d } of lignes) {
        const { serie, saison, ep, t: position, ...reste } = d;
        console.log(`     ${t.slice(11, 23)} ${n ? n.toUpperCase() + ' ' : ''}${e}${ep ? ` E${ep}` : ''}${position != null ? ` à ${position}` : ''} ${JSON.stringify(reste)}`);
      }
    } else if (etape === 'plein') {
      // Touche F dans le lecteur, puis : la page est-elle en plein écran, et sur quoi ?
      const l = await lecteur();
      await js(page, `document.getElementById('playerDF').focus()`);
      await js(l, `document.querySelector('.jwplayer, video')?.focus()`);
      for (const type of ['rawKeyDown', 'keyUp']) await h.cdp('Input.dispatchKeyEvent', { type, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 }, page);
      await attendre(1200);
      dire('plein écran par F :', (await js(page, PLEIN)) || 'non');
      if (!(await js(page, PLEIN))) {
        const r = await h.cdp('Runtime.evaluate', { userGesture: true, awaitPromise: true, returnByValue: true, expression: `document.querySelector('.ct-lecteur').requestFullscreen().then(() => 'ok', (e) => e.message)` }, page);
        dire('plein écran demandé par la page :', r?.result?.value, (await js(page, PLEIN)) || 'non');
      }
    } else if (ep === 'recharger') {
      await js(page, 'location.reload()');
      await attendre(2500);
      await regarder(0, Number(duree));
    } else if (ep === 'recule') {
      // De vraies touches, envoyées à la page : elles arrivent au cadre qui a le focus
      const l = await lecteur();
      await js(page, `document.getElementById('playerDF').focus()`);
      await js(l, `document.querySelector('.jwplayer, video')?.focus()`);
      for (let i = 0; i < Number(position); i++) {
        for (const type of ['rawKeyDown', 'keyUp']) await h.cdp('Input.dispatchKeyEvent', { type, key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 }, page);
        await attendre(500);
        dire('flèche gauche, à', await js(l, `document.querySelector('video').currentTime.toFixed(1)`));
      }
      await regarder(0, Number(duree));
    } else if (position === 'ecoute') {
      if (ep !== 'suite') await choisir(Number(ep));
      const n = Number(ep) || (await js(page, `document.getElementById('selectEpisodes').selectedIndex + 1`));
      const t0 = Date.now();
      let r = null;
      while (Date.now() - t0 < Number(duree) * 1000) {
        r = await js(await fondDe(), `chrome.storage.local.get(null).then((o) => { const k = Object.keys(o).find((x) => x.startsWith('as_found_v1:')); const f = k && o[k]; return f ? Object.fromEntries(Object.entries(f).map(([e, x]) => [e, { voisins: x.neighbours, eyecatch: x.found.eyecatch }])) : null; })`);
        if (r?.[n]?.voisins.length >= 2) break;
        await attendre(1000);
      }
      dire(`écoute après ${Math.round((Date.now() - t0) / 1000)} s :`, JSON.stringify(r));
      dire(await bandeau());
    } else {
      if (ep !== 'suite') await choisir(Number(ep));
      await regarder(Number(position), Number(duree));
    }
  }
} catch (e) {
  dire('échec', e.message);
} finally {
  h.fermer();
}
process.exit(0);
