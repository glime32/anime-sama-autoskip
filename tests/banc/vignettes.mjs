// Juger à l'œil ce qui serait sauté, sans télécharger ni décoder de vidéo : Vidmoly donne une planche de
// vignettes par épisode (une toutes les 6 s environ). Les vignettes sautées sont encadrées.
//   node tests/banc/vignettes.mjs données/ liens.json sortie/ my-hero-academia/saison3:1,2 [--sans-anime-skip]
// vert opening, bleu résumé, jaune eyecatch, rouge ending, violet aperçu ; pointillé = bouton seulement
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { installerFauxChrome } from './faux-chrome.mjs';
import { lire } from './flux.mjs';
import '../../src/content/passages.js';

installerFauxChrome();
const { selectAnimeSkipEpisode } = await import('../../src/timestamps/sources.js');
const { fuseTimestamps } = await import('../../src/timestamps/fusion.js');
const [donnees, fichierLiens, sortie, ...demandes] = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const sans = process.argv.includes('--sans-anime-skip');
const liens = JSON.parse(fs.readFileSync(fichierLiens, 'utf8'));
const reglages = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };
const COULEUR = { opening: '#22c55e', recap: '#3b82f6', 'post-op-recap': '#3b82f6', intermission: '#eab308', replay: '#eab308', ending: '#ef4444', preview: '#a855f7' };
const mn = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
fs.mkdirSync(sortie, { recursive: true });

export function passagesDe(serie, ep, duree) {
  const { brut, descripteur: d } = JSON.parse(fs.readFileSync(`${donnees}/${serie}/${ep}.bases.json`, 'utf8'));
  const s = `${donnees}/series/${d?.animeSkipShowId}.json`;
  const fiche = !sans && fs.existsSync(s) ? selectAnimeSkipEpisode(JSON.parse(fs.readFileSync(s, 'utf8')), { season: d.imdbSeason ?? d.season, episode: d.imdbEpisode ?? d.episode, absoluteEpisode: d.absoluteEpisode }) : null;
  const ts = fuseTimestamps({ ...(brut || {}), animeSkipEpisode: fiche, audioVerified: null, actualDuration: duree, descriptor: d });
  return { ts, liste: globalThis.asPassages.buildPassages(ts, reglages, {}) };
}

for (const demande of demandes) {
  const [chemin, eps] = demande.split(':');
  const serie = `${chemin}/vostfr`;
  for (const ep of eps.split(',').map(Number)) {
    const nom = `${chemin.replaceAll('/', '_')}_${String(ep).padStart(2, '0')}`;
    try {
      const embed = liens[serie]?.episodes?.[ep]?.Vidmoly;
      if (!embed) { console.log(nom, ': pas de lien Vidmoly'); continue; }
      const page = (await lire(embed, 'https://anime-sama.tv/')).octets.toString('utf8');
      const m = page.match(/\/api\/v1\/slides\?length=(\d+)&url=([^'"&]+)/);
      const vtt = (await lire(new URL(m[0], embed).href, embed)).octets.toString('utf8');
      const cases = [...vtt.matchAll(/([\d:.]+) --> ([\d:.]+)[^\n]*\n[^\n#]*#xywh=(\d+),(\d+),(\d+),(\d+)/g)].map((x) => ({
        t: x[1].split(':').reduce((a, b) => a * 60 + Number(b), 0), x: +x[3], y: +x[4], w: +x[5], h: +x[6]
      }));
      const image = `${sortie}/${nom}.brut.jpg`;
      if (!fs.existsSync(image)) {
        // L'image est plus grande que la grille annoncée : on la ramène à sa taille
        fs.writeFileSync(`${image}.entier`, (await lire(decodeURIComponent(m[2]), embed)).octets);
        const L = Math.max(...cases.map((c) => c.x + c.w));
        const H = Math.max(...cases.map((c) => c.y + c.h));
        execFileSync('nice', ['-n', '15', 'magick', `${image}.entier`, '-resize', `${L}x${H}!`, '-quality', '88', image]);
        fs.unlinkSync(`${image}.entier`);
      }
      const duree = Number(m[1]);
      const { ts, liste } = passagesDe(serie, ep, duree);
      const pas = cases[1].t - cases[0].t;
      // Les 5 premières minutes et demie, les 6 dernières, et 25 s autour de tout ce qui serait sauté ailleurs
      const garder = cases.filter((c) => c.t < 330 || c.t > duree - 360 || liste.some((p) => c.t > p.start - 25 && c.t < p.stop + 25));
      const COL = 14;
      const { w, h } = cases[0];
      const lignes = Math.ceil(garder.length / COL);
      const args = ['-size', `${COL * (w + 4)}x${lignes * (h + 18)}`, 'xc:#0b0f14'];
      garder.forEach((c, i) => {
        const X = (i % COL) * (w + 4) + 2;
        const Y = Math.floor(i / COL) * (h + 18) + 15;
        args.push('(', image, '-crop', `${c.w}x${c.h}+${c.x}+${c.y}`, '+repage', ')', '-geometry', `+${X}+${Y}`, '-composite');
      });
      args.push('-font', 'DejaVu-Sans', '-pointsize', '12');
      garder.forEach((c, i) => {
        const X = (i % COL) * (w + 4) + 2;
        const Y = Math.floor(i / COL) * (h + 18) + 15;
        const milieu = c.t + pas / 2;
        const p = liste.find((q) => milieu >= q.start && milieu < q.stop);
        args.push('-stroke', 'none', '-fill', p ? COULEUR[p.kind] : '#9ca3af', '-draw', `text ${X + 2},${Y - 3} '${mn(c.t)}'`);
        if (p) args.push('-fill', 'none', '-stroke', COULEUR[p.kind], '-strokewidth', p.mode === 'auto' ? '4' : '1', '-draw', `rectangle ${X},${Y} ${X + w - 1},${Y + h - 1}`);
      });
      execFileSync('nice', ['-n', '15', 'magick', ...args, '-quality', '82', `${sortie}/${nom}.jpg`]);
      console.log(`${nom} (${mn(duree)}, pas ${pas.toFixed(1)} s, ${(ts.meta.sourcesPresent || []).join('+')}) ${liste.map((p) => `${p.kind} ${mn(p.start)}→${mn(p.stop)}${p.mode === 'auto' ? '' : ` [bouton]`}${p.doubt ? ` (${p.doubt})` : ''}`).join(', ') || 'rien'}`);
    } catch (e) {
      console.log(nom, ':', e.message.slice(0, 160));
    }
  }
}
process.exit(0);
