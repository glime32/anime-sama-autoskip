// Les deux chiffres d'une version, sur les épisodes jugés à l'œil (verite-repetes.json) :
//   resté : secondes à sauter restées à l'écran (opening, eyecatch, ending, aperçu, répétitions)
//   perdu : secondes neuves sautées. Celui-là doit être zéro.
//   node tests/banc/deux-chiffres.mjs [dossier d'une version]… [--detail] [--json]       sans dossier : la version d'ici
// Une version passée s'extrait ainsi : git archive v2.6.5 src | tar -x -C dossier
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ici = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const dossiers = args.filter((a) => !a.startsWith('--')).map((d) => path.resolve(d));
if (!dossiers.length) dossiers.push(ici);
const verite = JSON.parse(fs.readFileSync(new URL('./verite-repetes.json', import.meta.url), 'utf8'));
const REGLAGES = { enabled: true, skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true, autoNextEpisode: true };
const mn = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

const nette = (l) => {
  const out = [];
  for (const [a, b] of l.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
    const d = out.at(-1);
    if (d && a <= d[1]) d[1] = Math.max(d[1], b); else out.push([a, b]);
  }
  return out;
};
const sans = (l, trous) => trous.reduce((r, [c, d]) => r.flatMap(([a, b]) => [[a, Math.min(b, c)], [Math.max(a, d), b]].filter(([x, y]) => y - x > 0.01)), l);
// Une coupe à une demi-seconde près ne se voit pas : la vérité n'est pas plus fine que ça
const total = (l) => l.reduce((n, [a, b]) => n + (b - a > 0.6 ? b - a : 0), 0);

const bilans = [];
for (const d of dossiers) {
  await import(path.join(d, 'src/content/passages.js'));
  const { buildPassages, landing } = globalThis.asPassages;
  const { decide } = await import(path.join(d, 'src/timestamps/decision.js'));
  const bilan = { version: JSON.parse(fs.readFileSync(path.join(d, 'manifest.json'), 'utf8')).version, saisons: {} };
  for (const [mal, episodes] of Object.entries(verite)) {
    if (mal === '_') continue;
    // Les horaires des passages sûrs viennent de la version d'ici : seule la décision change
    const mesures = JSON.parse(fs.readFileSync(path.join(ici, `src/data/${mal}.json`), 'utf8')).episodes;
    const f = path.join(d, `src/data/${mal}.json`);
    // Saison pas encore mesurée dans cette version : sa règle, appliquée aux mesures d'ici, sans les répétitions prouvées depuis
    const siennes = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).episodes
      : Object.fromEntries(Object.entries(mesures).map(([n, m]) => [n, { ...m, found: { ...m.found, repeats: undefined } }]));
    const s = { episodes: 0, reste: 0, perdu: 0, detail: {} };
    for (const [n, { repete, libre = [] }] of Object.entries(episodes)) {
      const m = mesures[n];
      const passages = [m.found.op, m.found.ed, m.found.eyecatch, m.found.preview && { start: m.found.preview.start, end: m.duration }].filter(Boolean).map((x) => [x.start, x.end]);
      const vrai = nette([...passages, ...repete]);
      const ts = decide({ found: siennes[n]?.found || {}, base: { intermissions: [], meta: {} }, duration: m.duration });
      for (const r of ts.repeats || []) r.seen = true;
      const auto = buildPassages(ts, REGLAGES, { hasNext: true }).filter((p) => p.mode === 'auto');
      const { start } = landing(auto);
      const saute = nette([[0, start], ...auto.map((p) => [p.start, p.kind === 'preview' ? m.duration : p.stop])]);
      const [reste, perdu] = [sans(vrai, [...saute, ...libre]), sans(saute, [...vrai, ...libre])];
      s.episodes++;
      s.reste += total(reste);
      s.perdu += total(perdu);
      s.detail[n] = { reste, perdu, vrai, saute, repete, libre, duree: m.duration };
      if (args.includes('--detail') && total(reste) + total(perdu) > 0) console.log(`  ${bilan.version} ${mal} e${n} | resté ${total(reste).toFixed(1)} s ${reste.filter(([a, b]) => b - a > 0.6).map(([a, b]) => `${mn(a)}→${mn(b)}`).join(', ')} | perdu ${total(perdu).toFixed(1)} s ${perdu.filter(([a, b]) => b - a > 0.6).map(([a, b]) => `${mn(a)}→${mn(b)}`).join(', ')}`);
    }
    bilan.saisons[mal] = s;
  }
  bilans.push(bilan);
}
if (args.includes('--json')) console.log(JSON.stringify(bilans));
else for (const b of bilans) for (const [mal, s] of Object.entries(b.saisons)) console.log(`${b.version.padEnd(6)} ${mal} : ${s.episodes} épisodes, resté ${s.reste.toFixed(0)} s, perdu ${s.perdu.toFixed(0)} s`);
