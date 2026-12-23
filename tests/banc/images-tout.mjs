// Prépare les images de tout le corpus (sur le PC fixe) : node tests/banc/images-tout.mjs données/
import fs from 'node:fs';
import { charger } from './corpus.mjs';
const racine = process.argv[2];
for (const f of fs.readdirSync(racine, { recursive: true })) {
  if (/\/\d+\.json$/.test(f) && !fs.existsSync(`${racine}/${f.replace('.json', '.img')}`)) charger(`${racine}/${f.replace(/\/\d+\.json$/, '')}`, f.match(/(\d+)\.json$/)[1]);
}
