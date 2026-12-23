// Prépare un profil d'essai où uBlock a fini de compiler ses listes, à passer ensuite aux essais par MODELE=dossier.
//   node tests/banc/preparer-profil.mjs dossier [secondes]
import fs from 'node:fs';
import { attendre, ouvrirHelium } from './helium.mjs';

const [dossier, secondes = '150'] = process.argv.slice(2);
delete process.env.MODELE;
const h = await ouvrirHelium({ limiteSec: Number(secondes) + 30 });
await h.aller('https://example.com/');
await attendre(Number(secondes) * 1000);
// Fermeture propre : sinon le stockage d'uBlock n'est pas écrit
await h.cdp('Browser.close', {}, undefined, 3000);
await attendre(4000);
fs.rmSync(dossier, { recursive: true, force: true });
fs.cpSync(h.profil, dossier, { recursive: true, filter: (f) => !/Singleton|\/Cache|Code Cache|GPUCache/.test(f) });
console.log('profil prêt :', dossier);
h.fermer();
process.exit(0);
