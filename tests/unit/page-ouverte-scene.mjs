// Une soirée jouée dans un fil à part : le script de fond et chrome.* y sont globaux. Voir page-ouverte.test.mjs.
//   racine : dossier de la version neuve ; avant : étiquette des scripts déjà dans la page (null : les mêmes)
import fs from 'node:fs';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { Navigateur } from './navigateur.mjs';
import { version } from './theatre.mjs';

const { racine, avant, scene, apres } = workerData;
const de = (dossier) => (f) => fs.readFileSync(path.join(dossier, f), 'utf8');
const lire = de(racine);
const nav = new Navigateur();
nav.lireAncien = avant ? version(avant) : lire;
await nav.demarrer(racine, lire);

// Son autre onglet d'abord, comme ce soir-là
nav.ouvrir(2, { episode: 25 });
let page = nav.ouvrir(1, { episode: 8 });
await nav.passer(4000);
const lancer = () => { page.lecteur.toucher(); page.lecteur.video.play(); };
lancer();
page.lecteur.dire('QUALITY_INFO', { levels: [{ height: 1080 }] });
await nav.passer(3000);
const sorties = { debut: page.lecteur.journal.filter((l) => l.e === 'passages').at(-1)?.liste };

if (scene !== 'sans mise à jour' && scene !== 'silence') {
  if (scene !== 'en pause') page.gele = true;
  nav.refuse = scene === 'refus';
  await nav.mettreAJour('2.7.2');
  page.degeler();
}
if (scene === 'silence') nav.envoyer = ((vrai) => async (m, s) => (m.type === 'AS_FETCH_TIMESTAMPS' && nav.horloge < sorties.sourdJusque ? { ok: false } : vrai(m, s)))(nav.envoyer);

page.doc.getElementById('playerDF').parentNode.requestFullscreen();
lancer();
page.lecteur.toucher('pointerdown', { composedPath: () => [{ getAttribute: () => 'jw-slider-volume', contains: () => false }] });
page.lecteur.video.volume = 0.4;
page.lecteur.evt('volumechange');
if (scene === 'alarme') { await nav.passer(3000); nav.sonner(); await nav.passer(5000); }
page.lecteur.aller(1240);
sorties.sourdJusque = nav.horloge + 90000;
await nav.passer(60000);
// Quelques secondes avant la fin : la page a déjà été reprise, l'épisode 8 joue encore
const { volume } = page.lecteur.video;
await nav.passer(12000);
sorties.reprises = nav.journal.filter((l) => /page/.test(l.e)).map((l) => [l.e, l.par, l.texte]);

if (page.rechargee) {
  sorties.rechargee = page.rechargee;
  nav.refuse = false;
  nav.pages.delete(1);
  page = nav.ouvrir(1, { episode: 8, ...page.ranges });
  sorties.renait = page.episodes.selectedIndex + 1;
  await nav.passer(9000);
  sorties.plein = Boolean(page.doc.fullscreenElement);
}
sorties.arrivee = { ep: page.episodes.selectedIndex + 1, t: Math.round(page.lecteur.video.currentTime), etiquette: page.lecteur.journal.findLast((l) => l.e === 'lecture')?.ep };
await nav.passer(60000);
// Le lendemain à 0 h : il est en pause dans l'épisode 9, parti à nu, quand la version d'après arrive
if (apres) {
  page.lecteur.toucher();
  page.lecteur.aller(880);
  page.lecteur.video.pause();
  await nav.passer(3000);
  nav.vivante.id = undefined;
  await nav.demarrer(apres, de(apres));
  await nav.mettreAJour('2.7.3');
  sorties.enPause = [Math.round(page.lecteur.video.currentTime), page.lecteur.video.paused];
  lancer();
  await nav.passer(45000);
}
const l = page.lecteur;
Object.assign(sorties, {
  ep: page.episodes.selectedIndex + 1, sauts: l.sauts, t: Math.round(l.video.currentTime), joue: !l.video.paused,
  journal: l.journal.filter((x) => /passages|suite_affichee/.test(x.e)).map(({ e, n, ep, liste, essais, ms }) => ({ e, ep, liste, essais, ms })),
  pastille: page.doc.getElementById('asStatusChip')?.textContent, volumes: [volume, l.video.volume]
});
parentPort.postMessage(structuredClone(sorties));
process.exit(0);
