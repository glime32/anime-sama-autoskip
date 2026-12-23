// Range une saison mesurée dans l'extension, avec ses répétitions prouvées (repetes.mjs).
//   node tests/banc/joindre.mjs mesures/36456.json repetes/my-hero-academia_saison3 src/data/36456.json
import fs from 'node:fs';
import path from 'node:path';

const [mesures, prefixe, sortie] = process.argv.slice(2);
const saison = JSON.parse(fs.readFileSync(mesures, 'utf8'));
const dossier = path.dirname(prefixe);
const preuves = Object.assign({}, ...fs.readdirSync(dossier).filter((f) => f.startsWith(`${path.basename(prefixe)}-`) && f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(`${dossier}/${f}`, 'utf8'))));
let morceaux = 0;
for (const [n, e] of Object.entries(saison.episodes)) {
  const p = preuves[n];
  if (!p) { console.log(`e${n} : pas de preuve, aucun résumé sauté d'office`); continue; }
  const garde = Object.fromEntries(Object.entries(p).filter(([, l]) => l.length));
  if (Object.keys(garde).length) e.found.repeats = garde;
  morceaux += Object.values(garde).flat().length;
}
fs.writeFileSync(sortie, `${JSON.stringify(saison)}\n`);
console.log(`${sortie} : ${Object.keys(saison.episodes).length} épisodes, ${morceaux} morceaux répétés prouvés`);
