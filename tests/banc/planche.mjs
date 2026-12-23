// Planche d'images pour établir la vérité à l'œil, depuis les vignettes de collecte.mjs.
//   node tests/banc/planche.mjs sortie.jpg données/serie/saison/vostfr/16 LIGNE…
// Une LIGNE est un instant (27.3 : de 3 s avant à 3 s après, toutes les demi-secondes, trait rouge sur l'instant)
// ou une suite « début:pas » (0:4 : treize images, une toutes les 4 s).
//   node tests/banc/planche.mjs sortie.jpg données/serie/saison/vostfr --fiches 9,10,11
//     fiche complète de chaque épisode (début, bords proposés par l'analyse et par les bases, fin)
import { execFileSync } from 'node:child_process';
import { deciderSaison } from './saison.mjs';

const L = 128;
const H = 72;
const TAILLE = L * H * 3;
const COLONNES = 13;
const MARGE = 104;
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

function dessiner(sortie, base, lignes) {
  const brut = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', `${base}.mp4`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 30 });
  const nb = Math.floor(brut.length / TAILLE);
  const largeur = MARGE + COLONNES * L;
  const image = Buffer.alloc(largeur * lignes.length * (H + 2) * 3, 24);
  lignes.forEach(({ instant, debut, pas }, y) => {
    for (let x = 0; x < COLONNES; x++) {
      const n = Math.round((instant != null ? instant + (x - 6) / 2 : debut + x * pas) * 2);
      if (n < 0 || n >= nb) continue;
      for (let r = 0; r < H; r++) {
        const la = ((y * (H + 2) + r) * largeur + MARGE + x * L) * 3;
        brut.copy(image, la, n * TAILLE + r * L * 3, n * TAILLE + (r + 1) * L * 3);
        if (instant != null && x === 6) image.set([255, 0, 0, 255, 0, 0], la);
      }
    }
  });
  execFileSync('magick', ['-size', `${largeur}x${lignes.length * (H + 2)}`, '-depth', '8', 'rgb:-', '-fill', 'white', '-pointsize', '19',
    ...lignes.flatMap(({ instant, debut, pas, nom }, y) => ['-annotate', `+4+${y * (H + 2) + 30}`, `${nom || ''}\n${mn(instant ?? debut)}${pas ? `\n+${pas} s` : ''}`]),
    '-resize', '72%', '-quality', '82', sortie], { input: image });
}

const [sortie, base, ...reste] = process.argv.slice(2);
if (reste[0] === '--fiches') {
  const eps = reste[1].split(',').map(Number);
  const r = await deciderSaison(base, eps);
  for (const ep of eps) {
    const t = r[ep];
    const duree = t.duration;
    const op = t.opening;
    const lignes = [];
    // Le début : tout ce qui précède l'histoire, et 40 s de plus
    const finDebut = Math.min(op && op.start > 420 ? 90 : 420, (t.postOpRecap?.end || op?.end || t.recap?.end || 100) + 40);
    const n = finDebut > 260 ? 4 : 3;
    const pas = Math.max(2, Math.ceil(finDebut / (n * COLONNES)));
    for (let i = 0; i < n; i++) lignes.push({ debut: i * COLONNES * pas, pas });
    const bord = (nom, s) => s && lignes.push({ nom: `${nom} début`, instant: s.start }, { nom: `${nom} fin`, instant: s.end });
    bord('OP', op);
    bord('milieu', t.intermissions[0]);
    bord('ED', t.ending);
    const apres = t.ending ? t.ending.end : duree - 60;
    lignes.push({ nom: 'fin', debut: apres + 1, pas: Math.max(1, Math.ceil((duree - apres) / COLONNES)) });
    dessiner(sortie.replace('%', ep), `${base}/${ep}`, lignes);
    const d = (s) => (s ? `${mn(s.start)}→${mn(s.end ?? duree)}` : '—');
    console.log(`e${ep} (${mn(duree)}) rés ${d(t.recap)} op ${d(op)} après ${d(t.postOpRecap)} milieu ${t.intermissions.map(d).join(' ') || '—'}${t.intermissions[0]?.recapEnd ? ` reprise→${mn(t.intermissions[0].recapEnd)}` : ''} ed ${d(t.ending)} scène ${d(t.postCredits)} aperçu ${d(t.preview)} | ${t.journal.map((j) => `${j.what}: ${j.why}`).join(' ; ')}`);
  }
} else {
  dessiner(sortie, base, reste.map((x) => {
    const [debut, pas] = x.split(':').map(Number);
    return pas ? { debut, pas } : { instant: debut };
  }));
}
process.exit(0);
