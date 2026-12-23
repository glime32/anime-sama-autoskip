// Ce qu'AutoSkip coûte pendant un épisode : processeur (instructions et temps) et mémoire de tout le navigateur, avec et sans.
//   HELIUM=… MODELE=… node tests/banc/cout.mjs my-hero-academia/saison3 15 [tours] [secondes]
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { attendre, ouvrirHelium } from './helium.mjs';

const [chemin, ep, tours = '2', duree = '40'] = process.argv.slice(2);
const racine = path.resolve(import.meta.dirname, '../..');
const pss = (pid) => { try { return Number(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m)[1]) / 1024; } catch { return 0; } };
const temps = (pid) => { try { const f = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) / 100; } catch { return 0; } };
const pidsDe = (profil) => execFileSync('pgrep', ['-f', path.basename(profil)]).toString().trim().split('\n').map(Number).filter((p) => { try { return /helium|chrome/.test(fs.readlinkSync(`/proc/${p}/exe`)); } catch { return false; } });

async function mesurer(avec) {
  const h = await ouvrirHelium({ extension: avec ? racine : null, limiteSec: 110 });
  const { js, page, cdp } = h;
  try {
    await h.aller(`https://anime-sama.tv/catalogue/${chemin}/vostfr/`);
    for (let i = 0; i < 60 && !(await js(page, `document.getElementById('selectEpisodes')?.options.length > 0`)); i++) await attendre(300);
    await attendre(1500);
    await js(page, `(() => { const s = document.getElementById('selectEpisodes'); s.selectedIndex = ${ep - 1}; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('.ct-lecteur, #playerDF').scrollIntoView({ block: 'center' }); })()`);
    await attendre(4000);
    const cadre = async () => { const src = await js(page, `document.getElementById('playerDF')?.src`); const t = (await h.cibles()).filter((c) => c.type === 'iframe' && c.url.split('?')[0] === src?.split('?')[0]).pop(); return t && h.entrer(t); };
    let l = null;
    for (let i = 0; i < 6; i++) {
      l = (await cadre()) || l;
      if (await js(l, `Boolean(document.querySelector('video') && !document.querySelector('video').paused)`)) break;
      const r = await js(page, `(() => { const r = document.getElementById('playerDF').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, ...r, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }, page);
      await attendre(2000);
    }
    await attendre(9000);
    await js(l, `document.querySelector('video').currentTime = 420`);
    await attendre(12000);
    const pids = pidsDe(h.profil);
    const avant = pids.reduce((s, p) => s + temps(p), 0);
    const compteur = spawn('perf', ['stat', '-x', ';', '-e', 'instructions:u', '-p', pids.join(','), 'sleep', duree]);
    let dit = '';
    compteur.stderr.on('data', (d) => { dit += d; });
    compteur.on('error', () => {});
    const t0 = await js(l, `document.querySelector('video').currentTime`);
    await attendre(Number(duree) * 1000);
    await Promise.race([new Promise((r) => compteur.on('close', r)), attendre(3000)]);
    const cpu = pids.reduce((s, p) => s + temps(p), 0) - avant;
    const joue = (await js(l, `document.querySelector('video').currentTime`)) - t0;
    const r = { avec, cpu: Math.round((cpu / duree) * 1000) / 10, instructions: Math.round(Number(dit.split(';')[0]) / 1e6 / duree) || null, memoire: Math.round(pids.reduce((s, p) => s + pss(p), 0)), joue: Math.round(joue) };
    console.log(`${avec ? 'avec' : 'sans'} : ${r.cpu} % d'un cœur, ${r.instructions ?? '?'} millions d'instructions par seconde, ${r.memoire} Mo, ${r.joue} s jouées, ${pids.length} processus`);
    return r;
  } finally { h.fermer(); }
}
const l = [];
for (let i = 0; i < Number(tours); i++) for (const avec of i % 2 ? [true, false] : [false, true]) { l.push(await mesurer(avec)); await attendre(1500); }
const m = (avec, k) => { const v = l.filter((x) => x.avec === avec && x[k] !== null).map((x) => x[k]); return v.reduce((a, b) => a + b, 0) / v.length; };
for (const [k, u] of [['cpu', '% d’un cœur'], ['instructions', 'M instr./s'], ['memoire', 'Mo']]) console.log(`${k} : sans ${m(false, k).toFixed(1)}, avec ${m(true, k).toFixed(1)}, écart ${(m(true, k) - m(false, k)).toFixed(1)} ${u}`);
process.exit(0);
