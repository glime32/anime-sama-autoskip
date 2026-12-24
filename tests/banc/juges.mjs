// Pose dans src/data les résumés jugés à l'œil (repetes-juges.json).   node tests/banc/juges.mjs
import fs from 'node:fs';

const { _, ...saisons } = JSON.parse(fs.readFileSync(new URL('./repetes-juges.json', import.meta.url), 'utf8'));
for (const [mal, episodes] of Object.entries(saisons)) {
  const f = new URL(`../../src/data/${mal}.json`, import.meta.url);
  const saison = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const [n, zones] of Object.entries(episodes)) saison.episodes[n].found.repeats = { ...saison.episodes[n].found.repeats, ...zones };
  fs.writeFileSync(f, `${JSON.stringify(saison)}\n`);
  console.log(`${mal} : épisodes ${Object.keys(episodes).join(', ')}`);
}
