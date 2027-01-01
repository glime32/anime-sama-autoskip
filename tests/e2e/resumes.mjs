// Les deux chiffres en vraie lecture : le vrai site, le vrai lecteur, à vitesse normale, sans fenêtre et muet. Ce qui est passé
// à l'écran est comparé à la vérité (tests/banc/verite-repetes.json, et src/data pour l'opening).
//   node tests/e2e/resumes.mjs my-hero-academia/saison4 38408 [--lecteur Vidmoly] [--images dossier] CAS…
// Cas : 3            épisode 3, du début jusqu'après l'opening
//       3:s:45       pareil, avec la touche S à 45 s ; au-delà de 100 s, on part 12 s avant
//       5:fleche     deux flèches droites juste avant l'opening
//       6:apres      le résumé qui suit l'opening, en partant juste avant lui ; s'il n'y en a pas, les 35 s d'après
// Dans l'ordre : un épisode joué à moitié ne compte plus comme vu, et le résumé du suivant reste alors à l'écran.
import fs from 'node:fs';
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const voulu = option('--lecteur', null);
const images = option('--images', null);
const jusque = Number(option('--jusque', 0)); // s'arrêter là plutôt qu'après l'opening
const [chemin, mal, ...cas] = args;
const racine = path.resolve(import.meta.dirname, '../..');
const mesures = JSON.parse(fs.readFileSync(`${racine}/src/data/${mal}.json`, 'utf8')).episodes;
const verite = JSON.parse(fs.readFileSync(`${racine}/tests/banc/verite-repetes.json`, 'utf8'))[mal] || {};
if (images) fs.mkdirSync(images, { recursive: true });

const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const sans = (l, trous) => trous.reduce((r, [c, d]) => r.flatMap(([a, b]) => [[a, Math.min(b, c)], [Math.max(a, d), b]].filter(([x, y]) => y - x > 0.01)), l);
const total = (l) => l.reduce((n, [a, b]) => n + (b - a > 0.6 ? b - a : 0), 0);
const dit = (l) => l.filter(([a, b]) => b - a > 0.6).map(([a, b]) => `${mn(a)}→${mn(b)}`).join(' ') || 'rien';

const h = await ouvrirHelium({ extension: process.env.EXT || racine, limiteSec: 160 * cas.length, surErreur: (e) => console.log('ERREUR', String(e).slice(0, 300)) });
const { js, page, cdp } = h;
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const nu = (u) => { try { return new URL(u).pathname; } catch { return null; } };
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && nu(c.url) === nu(src)).pop();
  return t ? h.entrer(t) : null;
};
const LANCER = `(() => { const v = document.querySelector('video'); if (!v) return false; v.muted = true; const jw = window.jwplayer?.(); if (jw?.getState && jw.getState() !== 'playing') jw.play(true); else if (v.paused) v.play().catch(() => {}); return v.readyState >= 2 && !v.paused; })()`;
// Les morceaux vraiment joués, et l'état du bouton
const SUIVRE = `(() => {
  const v = document.querySelector('video');
  window.joues = [];
  let d = null;
  const lire = () => {
    if (v.seeking || v.paused) { d = null; return; }
    const t = v.currentTime;
    if (d && t >= d[1] && t - d[1] < 0.9) d[1] = t; else { d = [t, t]; joues.push(d); }
  };
  v.addEventListener('timeupdate', lire);
  setInterval(lire, 50);
})()`;
const BOUTON = `(() => { const p = document.querySelector('.as-prompt'); return p && !p.hidden ? p.textContent : ''; })()`;
const touche = async (key, code, n) => { for (const type of ['rawKeyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: n }, page); };
let rates = 0;

try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
  for (let i = 0; i < 80 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1500);
  if (voulu) await js(page, `(() => { const l = document.getElementById('selectLecteurs'); const i = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes('${voulu.toLowerCase()}')); if (i >= 0 && l.selectedIndex !== i) { l.selectedIndex = i; l.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
  for (const c of cas) {
    const [ep, geste, quand] = c.split(':');
    const f = mesures[ep].found;
    const { repete = [], libre = [] } = verite[ep] || {};
    await js(page, `(() => { const s = document.getElementById('selectEpisodes'); s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' }); })()`);
    await attendre(3500);
    let l = null;
    for (let i = 0; i < 120; i++) {
      l = await cadre();
      if (l && (await js(l, `document.querySelector('video')?.readyState >= 1`))) break;
      if (l) await js(l, LANCER);
      await attendre(300);
    }
    if (!l) { console.log(`${ep} : lecteur muet`); rates++; continue; }
    // D'où l'on part : juste avant ce qu'on veut voir, pour ne pas jouer quatre minutes d'épisode
    const suite = repete.find(([a]) => a > f.op.end - 1);
    const depart = geste === 'fleche' ? f.op.start - 7 : geste === 'apres' ? (suite ? suite[0] : f.op.end) - 6 : geste === 's' && quand > 100 ? quand - 12 : 0;
    if (depart) {
      await js(l, `document.querySelector('video').currentTime = ${depart}`);
      await attendre(2500);
    }
    await js(l, SUIVRE);
    for (let i = 0; i < 60 && !(await js(l, LANCER)); i++) await attendre(300);
    await js(page, `document.getElementById('playerDF').focus()`);
    await js(l, `document.querySelector('.jwplayer, .video-js, video')?.focus()`);
    // Un résumé peut aussi suivre l'opening
    const bout = jusque || Math.max(f.op.end + (geste === 'apres' && !suite ? 35 : 0), ...repete.map(([, b]) => b));
    const but = bout + 4;
    const boutons = [];
    let fait = false;
    let photo = false;
    let arrive = false;
    for (const debut = Date.now(); Date.now() - debut < 150000;) {
      const [t, b] = [await js(l, `document.querySelector('video').currentTime`), await js(page, BOUTON)];
      if (b && boutons.at(-1)?.b !== b) boutons.push({ b, de: t, a: t });
      if (b) boutons.at(-1).a = t;
      if (b && images && !photo) {
        photo = true;
        const { data } = await cdp('Page.captureScreenshot', { format: 'png' }, page);
        fs.writeFileSync(`${images}/bouton-${mal}-${ep}.png`, Buffer.from(data, 'base64'));
      }
      if (geste === 's' && !fait && t >= Number(quand)) { fait = true; await touche('s', 'KeyS', 83); }
      if (geste === 'fleche' && !fait) { fait = true; for (let i = 0; i < 2; i++) { await touche('ArrowRight', 'ArrowRight', 39); await attendre(500); } }
      if (t > but) { arrive = true; break; }
      await attendre(200);
    }
    const joues = (await js(l, 'joues')).filter(([a, b]) => b - a > 0.05);
    const vus = joues.map(([a, b]) => [a, Math.min(b, bout)]);
    const vrai = [...repete, [f.op.start, f.op.end]];
    const reste = sans(vrai.map(([a, b]) => [Math.max(a, depart), b]), [...sans([[0, bout + 1]], vus), ...libre]);
    // Les secondes de mise en place, après un départ déplacé, ne comptent pas
    const perdu = geste && geste !== 'apres' ? [] : sans([[depart ? depart + 5 : 0, bout]], [...vus, ...vrai, ...libre]);
    const prevu = (await js(page, `document.querySelector('.as-chip-text')?.textContent`)) || '';
    console.log(`${ep}${geste ? ` ${geste}` : ''} | resté ${total(reste).toFixed(1)} s ${dit(reste)} | perdu ${total(perdu).toFixed(1)} s ${dit(perdu)} | bouton ${boutons.map((x) => `« ${x.b} » ${mn(x.de)}→${mn(x.a)}`).join(', ') || 'jamais'} | joué ${dit(joues)} | ${prevu.slice(0, 60)}`);
    if (!arrive) console.log(`${ep} : pas arrivé à ${mn(but)} en 150 s, lecture trop lente, « perdu » ne juge rien`);
    if (total(perdu) > 1 || !arrive) rates++;
  }
} catch (e) { console.log('échec', e.message); rates++; } finally { h.fermer(); }
console.log(rates ? `${rates} raté(s)` : 'tout est bon');
process.exit(rates ? 1 : 0);
