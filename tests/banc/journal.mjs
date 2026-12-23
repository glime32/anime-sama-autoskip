// Pourquoi cette décision ?  node tests/banc/journal.mjs données/my-hero-academia/saison2/vostfr 4,16
import { deciderSaison, fiches } from './saison.mjs';

const [dossier, liste] = process.argv.slice(2);
const mn = (s) => (s == null ? '' : `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`);
const eps = liste.split(',').map(Number);
const r = await deciderSaison(dossier, eps);
for (const n of eps) {
  const f = fiches[n];
  console.log(`e${n}`, f ? `fiche S${f.season} n°${f.number} abs ${f.absoluteNumber} : ${f.timestamps.map((t) => `${mn(t.at)} ${t.type.name}`).join(', ')}` : 'pas de fiche Anime-Skip');
  for (const j of r[n].journal) console.log(`   ${j.what.padEnd(28)} ${j.from != null ? `${mn(j.from)}→${mn(j.to)}` : '—'.padEnd(12)}  ${j.why}`);
}
process.exit(0);
