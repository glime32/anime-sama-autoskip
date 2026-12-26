// Pour chaque épisode : empreinte de tout le son + vignettes 128×72 à 2 images/s (pour établir la vérité à l'œil).
// Lit la variante la plus légère (360p), au fil de l'eau : la vidéo n'est jamais écrite sur le disque.
//   node tests/banc/collecte.mjs liens.json données/ [filtre] [en parallèle]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import '../../src/timestamps/fingerprint.js';
import { lire, lirePlaylist } from './flux.mjs';

const { FP_RATE, fingerprint } = globalThis.asFingerprint;
const [liens, dossier, filtre = '', parallele = '3'] = process.argv.slice(2);
const ORDRE = ['Uqload', 'Vidmoly'];

async function verser(playlist, entree) {
  const file = playlist.segments.slice();
  const attente = [];
  // DEBIT, en octets par seconde : la box sert aussi à d'autres. Un morceau à la fois, puis une pause
  const debit = Number(process.env.DEBIT) || 0;
  let [recus, depart] = [0, Date.now()];
  while (file.length || attente.length) {
    if (debit) await new Promise((r) => setTimeout(r, Math.max(0, depart + (recus / debit) * 1000 - Date.now())));
    while (attente.length < (debit ? 1 : 6) && file.length) {
      attente.push(lire(file.shift().url, playlist.referer).then((r) => r.octets));
    }
    const octets = await attente.shift();
    recus += octets.length;
    if (!entree.write(octets)) await new Promise((r) => entree.once('drain', r));
  }
  entree.end();
}

async function collecter(cle, ep, adresses) {
  const base = path.join(dossier, cle, String(ep));
  if (fs.existsSync(`${base}.json`)) return;
  fs.mkdirSync(path.dirname(base), { recursive: true });
  const source = ORDRE.find((n) => adresses[n]);
  if (!source) return console.log(cle, ep, 'pas de source légère', Object.keys(adresses).join(','));
  const debut = Date.now();
  const playlist = await lirePlaylist(adresses[source]);
  if (!playlist.segments) return console.log(cle, ep, source, 'pas de HLS');

  const ff = spawn('nice', ['-n', '15', 'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'mpegts', '-i', '-',
    '-map', '0:v:0', '-an', '-vf', 'fps=2:start_time=0,scale=128:72', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-g', '20', `${base}.mp4`,
    '-map', '0:a:0', '-vn', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(FP_RATE), '-f', 'f32le', 'pipe:1'
  ], { stdio: ['pipe', 'pipe', 'inherit'] });
  const morceaux = [];
  ff.stdout.on('data', (d) => morceaux.push(d));
  const fini = new Promise((r) => ff.on('close', r));
  ff.stdin.on('error', () => {});
  await verser(playlist, ff.stdin);
  await fini;

  const brut = Buffer.concat(morceaux);
  const pcm = new Float32Array(brut.buffer.slice(brut.byteOffset, brut.byteOffset + (brut.length >> 2) * 4));
  fs.writeFileSync(`${base}.pcm`, Buffer.from(Int16Array.from(pcm, (v) => Math.max(-1, Math.min(1, v)) * 32767).buffer));
  const mots = fingerprint(pcm);
  fs.writeFileSync(`${base}.json`, JSON.stringify({
    source, duree: Math.round((pcm.length / FP_RATE) * 100) / 100, playlist: Math.round(playlist.duree * 100) / 100,
    variante: playlist.variantes?.[0]?.taille, mots: Buffer.from(mots.buffer).toString('base64')
  }));
  console.log(cle, ep, source, `${Math.round(pcm.length / FP_RATE)} s de son en ${Math.round((Date.now() - debut) / 1000)} s`);
}

const taches = [];
for (const [cle, s] of Object.entries(JSON.parse(fs.readFileSync(liens, 'utf8')))) {
  for (const [ep, adresses] of Object.entries(s.episodes)) if (`${cle}:${ep}`.includes(filtre)) taches.push([cle, ep, adresses]);
}
await Promise.all(Array.from({ length: Number(parallele) }, async () => {
  while (taches.length) {
    const t = taches.shift();
    await collecter(...t).catch((e) => console.log(t[0], t[1], 'raté :', e.message));
  }
}));
