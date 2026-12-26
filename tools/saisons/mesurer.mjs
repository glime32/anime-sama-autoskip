// Mesure les saisons demandées par l'extension (tools/reseau/autoskip-reseau), sur un PC qui n'est pas en train de servir.
// Deux épisodes avant celui en cours, dix après : le reste est demandé à mesure. Une passe s'arrête dès que quelqu'un joue
// ou regarde quelque chose ; la suivante reprend à l'épisode près.
//   node tools/saisons/mesurer.mjs            mesure
//   node tools/saisons/mesurer.mjs --reste    nombre d'épisodes à faire, sans rien lancer
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { charger, presents } from '../../tests/banc/corpus.mjs';
import { mesurerSaison } from '../../tests/banc/autres.mjs';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const PROJET = path.join(ICI, '../..');
const maison = os.homedir();
const partage = process.env.SAISONS || fs.readFileSync(path.join(process.env.XDG_CONFIG_HOME || `${maison}/.config`, 'autoskip/saisons'), 'utf8').trim();
const travail = process.env.TRAVAIL || `${maison}/.local/share/autoskip/saisons`;
// Dans un profil neuf, le bloqueur de publicités retient toutes les pages une demi-minute : un profil déjà prêt, refait chaque mois
const profil = `${travail}/profil`;
const JOUR = 24 * 3600 * 1000;
const [AVANT, APRES] = [2, 10];

// La box sert aussi à d'autres : sans relais qui plafonne le débit (lancer.sh), rien n'est téléchargé
if (!process.argv.includes('--reste') && !process.env.HTTPS_PROXY) { console.log('pas de bride : rien lancé'); process.exit(1); }

const lire = (f, defaut = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return defaut; } };
const poser = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.tmp`, `${JSON.stringify(v)}\n`); fs.renameSync(`${f}.tmp`, f); };
let raison = '';
const calme = () => {
  const r = spawnSync('sh', [process.env.CALME || `${ICI}/calme.sh`], { encoding: 'utf8' });
  if (r.status !== 0) raison = r.stdout.trim();
  return r.status === 0;
};
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

function demandes() {
  const la = `${partage}/demandes`;
  if (!fs.existsSync(la)) return [];
  return fs.readdirSync(la).filter((f) => /^\d+\.json$/.test(f))
    .map((f) => ({ quand: fs.statSync(`${la}/${f}`).mtimeMs, ...lire(`${la}/${f}`, {}) }))
    .filter((d) => d.mal && Date.now() - d.quand < 30 * JOUR && /^[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9]+$/.test(d.chemin))
    .sort((a, b) => b.quand - a.quand)
    .map((d) => {
      const dossier = `${travail}/mal/${d.mal}/${d.chemin.split('/')[2]}`;
      const rates = lire(`${dossier}/rates.json.txt`, {});
      const dernier = Math.min(d.episode + APRES, d.total ? d.total - d.decalage : Infinity);
      const faits = new Set(fs.existsSync(dossier) ? presents(dossier) : []);
      const voulus = [];
      for (let n = Math.max(1, d.episode - AVANT); n <= dernier; n++) if (!faits.has(n) && !(Date.now() - (rates[n] || 0) < JOUR / 4)) voulus.push(n);
      // Celui qu'il va voir d'abord, puis la suite, puis ceux d'avant
      voulus.sort((a, b) => (a <= d.episode) - (b <= d.episode) || a - b);
      return { ...d, dossier, rates, voulus };
    });
}

// Un programme à part, arrêté dès que quelqu'un se sert du PC
async function lancer(args, { limite = 600 } = {}) {
  const p = spawn('nice', ['-n', '19', 'ionice', '-c', '3', 'node', ...args], { cwd: PROJET, stdio: 'ignore', detached: true, env: { ...process.env, MODELE: profil, NODE_USE_ENV_PROXY: '1', DEBIT: process.env.DEBIT || '1000000' } });
  const fini = new Promise((r) => p.on('close', r));
  const tuer = () => { try { process.kill(-p.pid, 'SIGTERM'); } catch {} };
  process.once('exit', tuer);
  const fin = Date.now() + limite * 1000;
  let ok = true;
  // Deux fois de suite : le son d'une notification ne fait pas perdre un épisode presque fini
  let sert = 0;
  while ((await Promise.race([fini.then(() => 'fini'), attendre(5000)])) !== 'fini') {
    sert = calme() ? 0 : sert + 1;
    if (Date.now() < fin && sert < 2) continue;
    ok = Date.now() < fin ? null : false;
    tuer();
    await fini;
    break;
  }
  process.off('exit', tuer);
  return ok;
}

async function saison(d, avance) {
  fs.mkdirSync(d.dossier, { recursive: true });
  const cle = `mal/${d.mal}/${path.basename(d.dossier)}`;
  const adresses = `${travail}/liens-${d.mal}.json`;
  fs.rmSync(adresses, { force: true });
  const demande = `${d.chemin}:${d.voulus.map((n) => n + d.decalage).join(',')}`;
  if (!fs.existsSync(profil) || Date.now() - fs.statSync(profil).mtimeMs > 30 * JOUR) {
    fs.mkdirSync(travail, { recursive: true });
    if ((await lancer(['tests/banc/preparer-profil.mjs', profil], { limite: 240 })) === null) return false;
  }
  let calmeEncore = (await lancer(['tests/banc/liens.mjs', adresses, demande, '--par-numero'], { limite: 150 })) !== null;
  const liens = lire(adresses, {})[d.chemin]?.episodes || {};
  for (const n of calmeEncore ? d.voulus : []) {
    if (!calme()) { calmeEncore = false; break; }
    poser(adresses, { [cle]: { episodes: { [n]: liens[n + d.decalage] || {} } } });
    if ((await lancer(['tests/banc/collecte.mjs', adresses, travail, '', '1'])) === null) { calmeEncore = false; break; }
    const base = `${d.dossier}/${n}`;
    if (lire(`${base}.json`)?.duree > 300 && fs.existsSync(`${base}.mp4`)) {
      charger(d.dossier, n);
      for (const x of ['mp4', 'pcm']) fs.rmSync(`${base}.${x}`, { force: true });
      delete d.rates[n];
    } else {
      fs.rmSync(`${base}.json`, { force: true });
      d.rates[n] = Date.now();
    }
    // Pas un .json : presents() n'y verrait qu'un épisode de plus à lire
    poser(`${d.dossier}/rates.json.txt`, d.rates);
    avance();
  }
  fs.rmSync(adresses, { force: true });
  const faits = presents(d.dossier);
  if (faits.length < 2) return calmeEncore;
  // themes.mjs ne garde que les génériques des épisodes présents : refait quand il y en a de nouveaux
  if (!fs.existsSync(`${d.dossier}/1.bases.json`)) fs.writeFileSync(`${d.dossier}/1.bases.json`, JSON.stringify({ descripteur: { malId: d.mal } }));
  const pour = lire(`${d.dossier}/themes-de.txt`, []);
  if (faits.some((n) => !pour.includes(n)) || !fs.existsSync(`${d.dossier}/themes.json`)) {
    fs.rmSync(`${d.dossier}/themes.json`, { force: true });
    if ((await lancer(['tests/banc/themes.mjs', travail, cle], { limite: 180 })) === null) return false;
    if (fs.existsSync(`${d.dossier}/themes.json`)) poser(`${d.dossier}/themes-de.txt`, faits);
  }
  if (!fs.existsSync(`${d.dossier}/themes.json`)) return calmeEncore;
  poser(`${partage}/pretes/${d.mal}.json`, { lang: path.basename(d.dossier), episodes: mesurerSaison(d.dossier) });
  return calmeEncore;
}

const aFaire = demandes().filter((d) => d.voulus.length);
const total = aFaire.reduce((s, d) => s + d.voulus.length, 0);
if (process.argv.includes('--reste')) {
  console.log(total);
} else {
  let faits = 0;
  // Ni titre ni numéro ici : l'avancement s'affiche sur les deux PC
  const avance = () => { faits++; if (process.env.CALCUL_AVANCEMENT) fs.appendFileSync(process.env.CALCUL_AVANCEMENT, `${faits} ${total} ? épisodes\n`); };
  for (const d of aFaire) if (!calme() || !(await saison(d, avance))) { console.log(`le PC sert (${raison}) : arrêt, la suite plus tard`); break; }
  console.log(`${faits} épisodes sur ${total}`);
  process.exit(0);
}
