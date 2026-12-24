// Ce que chaque lecteur montre vraiment : hauteur de l'image, seconde après seconde, et ce que le site en annonce.
//   node tests/e2e/hauteurs.mjs my-hero-academia/saison3 4 [--lecteurs Vidmoly,Uqload,VOE] [--duree 14] [--limite 100]
import path from 'node:path';
import { attendre, ouvrirHelium } from '../banc/helium.mjs';

const args = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
const lecteurs = option('--lecteurs', 'Vidmoly,Uqload,VOE').split(',');
const duree = Number(option('--duree', 14));
const limiteSec = Number(option('--limite', 100));
const [chemin, ep, langue = 'vostfr'] = args;
const h = await ouvrirHelium({ extension: process.env.EXT || path.resolve(import.meta.dirname, '../..'), limiteSec });
const { js, page } = h;
const nu = (u) => { try { return new URL(u).pathname; } catch { return null; } };
const cadre = async () => {
  const src = await js(page, `document.getElementById('playerDF')?.src`);
  const t = src && (await h.cibles()).filter((c) => c.type === 'iframe' && nu(c.url) === nu(src)).pop();
  return t ? h.entrer(t) : null;
};
const LANCER = `(() => { const v = document.querySelector('video'); if (!v) return false; v.muted = true; const j = window.jwplayer?.(); if (j?.getState && j.getState() !== 'playing') j.play(true); else if (v.paused) v.play().catch(() => {}); return v.readyState >= 2 && !v.paused; })()`;
const LIRE = `(() => { const v = document.querySelector('video'); const j = window.jwplayer?.(); return { t: +v.currentTime.toFixed(1), h: v.videoHeight, niveaux: j?.getQualityLevels?.().map((l) => l.height || l.label), choisi: j?.getCurrentQuality?.() }; })()`;

try {
  await h.aller(`https://anime-sama.tv/catalogue/${chemin}/${langue}/`);
  for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
  await attendre(1200);
  for (const nom of lecteurs) {
    const annonce = await js(page, `(() => {
      const infos = window.lecteursInfos || {};
      const l = document.getElementById('selectLecteurs');
      const i = [...l.options].findIndex((o) => o.textContent.toLowerCase().includes(${JSON.stringify(nom.toLowerCase())}));
      if (i < 0) return null;
      l.selectedIndex = i;
      const s = document.getElementById('selectEpisodes');
      s.selectedIndex = ${ep - 1};
      s.dispatchEvent(new Event('change', { bubbles: true }));
      return { hd: Object.values(infos).find((x) => x.nom?.toLowerCase() === ${JSON.stringify(nom.toLowerCase())})?.hd ?? 'rien' };
    })()`);
    if (!annonce) { console.log(`${nom} : pas ici`); continue; }
    await attendre(2500);
    let l = null;
    for (let i = 0; i < 40; i++) { l = await cadre(); if (l && await js(l, LANCER)) break; await attendre(300); }
    const vues = [];
    let fin = null;
    for (let i = 0; l && i < duree; i++) { fin = await js(l, LIRE).catch(() => null); if (fin) vues.push(fin.h); await attendre(1000); }
    // Il a une version HD et montre l'autre
    const petit = fin?.niveaux?.some((x) => parseInt(x, 10) >= 720) && vues.some((x) => x > 0 && x < 720);
    if (petit || !vues.some(Boolean)) process.exitCode = 1;
    console.log(`${petit ? 'RATÉ, montré en SD | ' : ''}${nom} : site hd ${annonce.hd} | hauteurs ${vues.join(' ')} | niveaux ${JSON.stringify(fin?.niveaux)} choisi ${fin?.choisi} | à ${fin?.t} s`);
  }
} catch (e) { console.log('échec', e.message); process.exitCode = 1; } finally { h.fermer(); }
process.exit();
