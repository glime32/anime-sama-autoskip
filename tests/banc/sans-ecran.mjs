// L'outil d'essai peut-il encore montrer quelque chose à l'écran ? Un profil verrouillé par une autre machine, la cause
// du 23/12 : Helium doit demander sa boîte au script muet, jamais au vrai kdialog, et ne rien laisser derrière lui.
//   node tests/banc/sans-ecran.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const modele = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-verrou-'));
fs.mkdirSync(`${modele}/Default`);
// Un nom que l'outil ne filtre pas, remis en place par lien : le filtre seul ne doit pas suffire à passer cet essai
fs.symlinkSync('une-autre-machine-4242', `${modele}/SingletonLock`);
const { ouvrirHelium } = await import('./helium.mjs');
const cp = fs.cpSync;
fs.cpSync = (de, vers, o) => cp(de, vers, { ...o, filter: undefined });
process.env.MODELE = modele;
process.env.WAYLAND_DISPLAY ||= 'wayland-0';
process.env.DISPLAY ||= ':0';
let sorti = 'démarré';
try { (await ouvrirHelium({ limiteSec: 25 })).fermer(); } catch (e) { sorti = e.message; }
fs.rmSync(modele, { recursive: true, force: true });
const restes = execFileSync('ps', ['-eo', 'pid,args']).toString().split('\n').filter((l) => /autoskip-essai-|kdialog|zenity/.test(l));
console.log('Helium :', sorti, '| processus restants :', restes.length ? restes.join('\n') : 'aucun');
process.exit(0);
