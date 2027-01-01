// Tout ce qu'il faut pour juger une répétition, relevé une fois par épisode sans navigateur : 2 images par seconde (16×9 gris),
// les pixels des sous-titres incrustés, l'empreinte du son, et de petites images pour vérifier à l'œil.
//   node tests/banc/releve.mjs my-hero-academia/saison4 dossier/ 1-25 [autre saison, dossier, plage]…
// Reprend où il en était ; attend si une vidéo joue.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import '../../src/timestamps/fingerprint.js';
import { adresse } from './extrait.mjs';
import { lire, lirePlaylist } from './flux.mjs';

export const [LARGE, HAUT, BANDE] = [480, 110, 160];
const VUE = 144;

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
export async function rienNeJoue() {
  for (;;) {
    let etat = '';
    try { etat = execFileSync('playerctl', ['-a', 'status'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch {}
    if (!/Playing/.test(etat)) return;
    await pause(20000);
  }
}

// Lettres blanches bordées de noir : un pixel très clair, et bien plus sombre à moins de 4 pixels sur trois côtés au moins
export function lettres(im) {
  const out = [];
  const sombre = (i, pas, bord) => { for (let k = 1; k <= 4 && k <= bord; k++) if (im[i] - im[i + k * pas] >= 130) return 1; return 0; };
  for (let y = 0; y < HAUT; y++) {
    for (let x = 0; x < LARGE; x++) {
      const i = y * LARGE + x;
      if (im[i] < 200) continue;
      if (sombre(i, -1, x) + sombre(i, 1, LARGE - 1 - x) + sombre(i, -LARGE, y) + sombre(i, LARGE, HAUT - 1 - y) >= 3) out.push(i);
    }
  }
  return Uint16Array.from(out);
}

async function relever(chemin, ep, dossier, jusque) {
  const { segments: tous, referer } = await lirePlaylist(await adresse(chemin, ep));
  const segments = tous.filter((s) => s.debut < jusque);
  const base = `${dossier}/${ep}`;
  const ff = spawn('nice', ['-n', '19', 'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-threads', '1',
    // Deux images par seconde suffisent : celles dont aucune autre ne dépend ne sont pas décodées
    '-skip_frame', 'noref', '-skip_loop_filter', 'noref', '-f', 'mpegts', '-i', '-',
    '-filter_complex', `[0:v]fps=2:start_time=0,scale=480:270:flags=bilinear,split=3[a][b][p];[a]scale=16:9:flags=area,format=gray[v];[b]crop=${LARGE}:${HAUT}:0:${BANDE},format=gray[m]`,
    '-map', '[v]', '-f', 'rawvideo', `${base}.vues`, '-map', '[p]', '-c:v', 'mjpeg', '-q:v', '7', '-an', `${base}.avi`, '-map', '[m]', '-f', 'rawvideo', 'pipe:1',
    '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', '5512', '-f', 's16le', `${base}.pcm`], { stdio: ['pipe', 'pipe', 'inherit'] });
  const mots = [];
  const bouts = [];
  let reste = Buffer.alloc(0);
  let place = 0;
  ff.stdout.on('data', (b) => {
    reste = reste.length ? Buffer.concat([reste, b]) : b;
    while (reste.length >= LARGE * HAUT) {
      const l = lettres(reste.subarray(0, LARGE * HAUT));
      reste = reste.subarray(LARGE * HAUT);
      mots.push(place);
      place += l.length;
      bouts.push(Buffer.from(l.buffer));
    }
  });
  let octets = 0;
  for (const [i, s] of segments.entries()) {
    if (i % 10 === 0) await rienNeJoue();
    const { octets: o } = await lire(s.url, referer);
    octets += o.length;
    if (!ff.stdin.write(o)) await new Promise((r) => ff.stdin.once('drain', r));
    await pause(60);
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  const pcm = fs.readFileSync(`${base}.pcm`);
  const son = globalThis.asFingerprint.fingerprint(Float32Array.from(new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~1))), (x) => x / 32768));
  fs.writeFileSync(`${base}.son`, Buffer.from(Uint32Array.from(son).buffer));
  fs.writeFileSync(`${base}.mots`, Buffer.concat(bouts));
  fs.unlinkSync(`${base}.pcm`);
  fs.writeFileSync(`${base}.json`, JSON.stringify({ duree: segments.at(-1).debut + segments.at(-1).duree, images: fs.statSync(`${base}.vues`).size / VUE, mots: [...mots, place] }));
  return octets;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const i = args.indexOf('--jusque');
  const jusque = i < 0 ? Infinity : Number(args.splice(i, 2)[1]); // les premières secondes seulement : 8 Mo au lieu de 100
  const aFaire = [];
  while (args.length) {
    const [chemin, dossier, plage] = args.splice(0, 3);
    fs.mkdirSync(dossier, { recursive: true });
    const [de, a = de] = plage.split('-').map(Number);
    for (let ep = de; ep <= a; ep++) if (!fs.existsSync(`${dossier}/${ep}.json`)) aFaire.push({ chemin, dossier, ep });
  }
  const depart = Date.now();
  let rates = 0;
  for (const [i, { chemin, dossier, ep }] of aFaire.entries()) {
    if (process.env.CALCUL_AVANCEMENT) fs.writeFileSync(process.env.CALCUL_AVANCEMENT, `${i} ${aFaire.length} ${i ? `~${Math.round((((Date.now() - depart) / 1000) * aFaire.length) / i)}` : '?'} ${chemin.split('/')[1]} épisode ${ep}\n`);
    await rienNeJoue();
    const debut = Date.now();
    try {
      const octets = await relever(chemin, ep, dossier, jusque);
      console.log(`${chemin} e${ep} : ${(octets / 1e6).toFixed(0)} Mo, ${Math.round((Date.now() - debut) / 1000)} s`);
    } catch (e) { rates++; console.log(`${chemin} e${ep} : raté, ${e.message}`); }
  }
  process.exit(rates ? 1 : 0);
}
