// Combien de résumés sont sautés d'office, saison par saison, dans src/data ou dans une version passée.
//   node tests/banc/compte-resumes.mjs [révision git]
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const rev = process.argv[2];
const dossier = new URL('../../src/data/', import.meta.url);
const lire = (f) => JSON.parse(rev
  ? execFileSync('git', ['show', `${rev}:src/data/${f}`], { cwd: dossier, maxBuffer: 1 << 26 })
  : fs.readFileSync(new URL(f, dossier)));
const duree = (l = []) => l.reduce((n, r) => n + r.end - r.start, 0);

for (const f of fs.readdirSync(dossier).filter((x) => /^\d+\.json$/.test(x))) {
  const mesures = Object.entries(lire(f).episodes).map(([n, m]) => ({ n, r: m.found.recaps || {}, p: m.found.repeats || {} }));
  const avec = mesures.filter(({ r }) => r.start || r.afterOp);
  const sautes = mesures.filter(({ p }) => p.start?.length || p.afterOp?.length);
  const s = sautes.reduce((n, { p }) => n + duree(p.start) + duree(p.afterOp), 0);
  console.log(`${f} : ${mesures.length} épisodes, ${avec.length} avec résumé, ${sautes.length} sautés d'office (${Math.round(s)} s) : ${sautes.map((x) => x.n).join(' ')}`);
}
