// Les passages que l'analyse d'avance trouve sans aucune base, et une bande d'images par passage pour juger à l'œil :
// 3 s et 1 s avant son début, 1 s et 3 s après, puis pareil à sa fin.
//   node tests/banc/bords.mjs données/ filtre dossier-des-planches
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { charger, presents } from './corpus.mjs';
import { pourLeBanc } from '../../src/timestamps/decision.js';
import { fuseTimestamps } from '../../src/timestamps/fusion.js';
import '../../src/content/passages.js';

const [donnees, filtre, planches] = process.argv.slice(2);
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const reglages = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };
fs.mkdirSync(planches, { recursive: true });
for (const a of fs.readdirSync(donnees)) {
  for (const s of fs.readdirSync(`${donnees}/${a}`)) {
    const serie = `${a}/${s}/vostfr`;
    const dossier = `${donnees}/${serie}`;
    if (!serie.includes(filtre) || !fs.existsSync(dossier)) continue;
    const eps = presents(dossier);
    const themes = fs.existsSync(`${dossier}/themes.json`) ? JSON.parse(fs.readFileSync(`${dossier}/themes.json`, 'utf8')) : [];
    const horaires = await pourLeBanc({ serie, eps, tous: eps, lire: (n) => charger(dossier, n), bases: () => ({ brut: {}, d: null }), themes, fuseTimestamps });
    for (const n of eps) {
      const ts = horaires[n];
      const liste = globalThis.asPassages.buildPassages(ts, reglages, { ...ts.oreille, hasNext: true });
      console.log(`${serie.replace('/vostfr', '')} e${n} | ${liste.map((p) => `${p.kind} ${mn(p.start)}→${mn(p.stop)}${p.mode === 'auto' ? '' : ' (bouton)'}`).join(', ') || 'rien'}`);
      for (const [i, p] of liste.entries()) {
        const instants = [-3, -1, 1, 3].map((d) => p.start + d).concat([-3, -1, 1, 3].map((d) => p.stop + d)).map((t) => Math.max(0, Math.min(ts.duration - 3, t)));
        const nom = `${planches}/${serie.replaceAll('/', '_')}_${String(n).padStart(2, '0')}_${i}_${p.kind}`;
        const vues = instants.map((t, k) => {
          execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(t), '-i', `${dossier}/${n}.mp4`, '-frames:v', '1', '-update', '1', `${nom}-${k}.png`]);
          return `${nom}-${k}.png`;
        });
        execFileSync('magick', ['montage', ...vues.slice(0, 4), '-label', `${n} ${p.kind} ${mn(p.start)}→${mn(p.stop)}`, ...vues.slice(4), '-tile', '8x1', '-geometry', '+1+1', '-background', '#111', '-fill', 'white', '-pointsize', '9', `${nom}.png`]);
        vues.forEach((f) => fs.unlinkSync(f));
      }
    }
  }
}
