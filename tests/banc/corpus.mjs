import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

// Empreinte d'un épisode du corpus : son (mots) et images (16×9 gris, 2 par seconde), comme dans l'extension.
export function charger(dossier, episode) {
  const base = `${dossier}/${episode}`;
  const e = JSON.parse(fs.readFileSync(`${base}.json`, 'utf8'));
  const o = Buffer.from(e.mots, 'base64');
  if (!fs.existsSync(`${base}.img`) && fs.existsSync(`${base}.mp4`)) {
    fs.writeFileSync(`${base}.img`, execFileSync('ffmpeg', ['-loglevel', 'error', '-i', `${base}.mp4`, '-vf', 'scale=16:9:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 28 }));
  }
  return {
    episode: Number(episode), duration: e.duree,
    words: new Uint32Array(o.buffer.slice(o.byteOffset, o.byteOffset + o.length)),
    images: fs.existsSync(`${base}.img`) ? new Uint8Array(fs.readFileSync(`${base}.img`)) : null
  };
}

export function presents(dossier) {
  return fs.readdirSync(dossier).filter((f) => /^\d+\.json$/.test(f)).map((f) => parseInt(f, 10)).sort((a, b) => a - b);
}
