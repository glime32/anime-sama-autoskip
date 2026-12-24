// Un extrait d'un épisode, son (5512 Hz) et images (16×9 gris, 2 par seconde), sans navigateur ni épisode entier : la version
// légère d'Uqload, quelques morceaux, l'un après l'autre. Pour regarder un seul passage quand le PC fixe est éteint.
//   node tests/banc/extrait.mjs my-hero-academia/saison3 23 0 110 dossier/     → dossier/23.pcm, 23.img, 23.json { de }
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { lire, lirePlaylist } from './flux.mjs';

const pages = new Map();
export async function adresse(chemin, ep) {
  const page = `https://anime-sama.tv/catalogue/${chemin}/vostfr/`;
  if (!pages.has(page)) pages.set(page, (await lire(page, 'https://anime-sama.tv/')).octets.toString('utf8'));
  const html = pages.get(page);
  const jeton = html.match(/epsJeton\s*=\s*["']([^"']+)/)?.[1] || '';
  const meta = JSON.parse(html.match(/epsMeta\s*=\s*(\{.*?\});/)?.[1] || '{}');
  const listes = [...html.matchAll(/var eps\d+\s*=\s*(\[[^\]]*\])/g)].map((m) => JSON.parse(m[1].replace(/'/g, '"').replace(/,\s*\]$/, ']')));
  const lien = listes.map((l) => l[ep - 1]).find((x) => x && /uqload/i.test(x.startsWith('lien:') ? meta[x.slice(5)]?.[0] || '' : x));
  if (!lien) throw new Error(`épisode ${ep} : pas chez Uqload`);
  if (!lien.startsWith('lien:')) return lien;
  return JSON.parse((await lire(`https://anime-sama.tv/api/lien.php?j=${encodeURIComponent(jeton)}&l=${encodeURIComponent(lien.slice(5))}`, page)).octets.toString('utf8')).u;
}

export async function extraire(chemin, ep, de, a, dossier) {
  const { segments, referer } = await lirePlaylist(await adresse(chemin, ep));
  const pris = segments.filter((s) => s.debut < a && s.debut + s.duree > de);
  fs.mkdirSync(dossier, { recursive: true });
  const base = `${dossier}/${ep}`;
  const ff = spawn('nice', ['-n', '19', 'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-threads', '1', '-f', 'mpegts', '-i', '-',
    '-map', '0:v:0', '-vf', 'fps=2:start_time=0,scale=16:9:flags=area,format=gray', '-f', 'rawvideo', `${base}.img`,
    '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', '5512', '-f', 's16le', `${base}.pcm`], { stdio: ['pipe', 'ignore', 'inherit'] });
  let octets = 0;
  for (const s of pris) {
    const { octets: o } = await lire(s.url, referer);
    octets += o.length;
    ff.stdin.write(o);
    await new Promise((r) => setTimeout(r, 250));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  const bornes = { de: pris[0].debut, a: pris.at(-1).debut + pris.at(-1).duree };
  fs.writeFileSync(`${base}.json`, JSON.stringify(bornes));
  console.log(`e${ep} : ${pris.length} morceaux, ${(octets / 1e6).toFixed(1)} Mo, de ${bornes.de.toFixed(1)} à ${bornes.a.toFixed(1)} s`);
}

if (import.meta.main) {
  const [chemin, ep, de, a, dossier] = process.argv.slice(2);
  await extraire(chemin, ep, Number(de), Number(a), dossier);
}
