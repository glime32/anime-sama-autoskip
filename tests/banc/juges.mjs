// Pose dans src/data les répétitions prouvées.
//   node tests/banc/juges.mjs                          celles jugées à l'œil (repetes-juges.json)
//   node tests/banc/juges.mjs 38408 resultat.json      celles de prouver.mjs --json, à la place des anciennes
import fs from 'node:fs';

const poser = (mal, episodes, remplace) => {
  const f = new URL(`../../src/data/${mal}.json`, import.meta.url);
  const saison = JSON.parse(fs.readFileSync(f, 'utf8'));
  let n = 0;
  for (const [ep, zones] of Object.entries(episodes)) {
    const { found } = saison.episodes[ep];
    const garde = { ...(remplace ? {} : found.repeats), ...zones };
    if (Object.keys(garde).length) { found.repeats = garde; n++; } else delete found.repeats;
  }
  fs.writeFileSync(f, `${JSON.stringify(saison)}\n`);
  console.log(`${mal} : ${n} épisodes avec répétitions prouvées`);
};

const [mal, resultat] = process.argv.slice(2);
if (mal) poser(mal, JSON.parse(fs.readFileSync(resultat, 'utf8')), true);
else {
  const { _, ...saisons } = JSON.parse(fs.readFileSync(new URL('./repetes-juges.json', import.meta.url), 'utf8'));
  for (const [m, episodes] of Object.entries(saisons)) poser(m, episodes, false);
}
