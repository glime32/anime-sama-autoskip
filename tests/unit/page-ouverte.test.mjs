// 24/12, 23 h 44, 4x9 : « raté ». Sa page datait d'avant la mise à jour de 18 h 07. L'onglet, gelé par le navigateur, n'avait
// jamais reçu le script neuf, et l'épisode suivant est parti sans un seul passage. La même soirée, rejouée dans node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { version } from './theatre.mjs';

const racine = path.resolve(import.meta.dirname, '../..');
const OPENING = [{ de: 38, vers: 129 }];
const jouer = (scene, { avant = null, neuve = racine, apres = null } = {}) => new Promise((fini, rate) => {
  const w = new Worker(new URL('./page-ouverte-scene.mjs', import.meta.url), { workerData: { racine: neuve, avant, scene, apres } });
  w.once('message', fini).once('error', rate);
});
const la = (etiquette) => Boolean(version(etiquette)('manifest.json'));
const passe = (r) => {
  assert.deepEqual([r.arrivee.ep, r.arrivee.etiquette, r.ep, r.joue], [9, 9, 9, true]);
  assert.deepEqual(r.sauts, OPENING);
  assert.match(r.pastille, /^AutoSkip · OP 0:38/);
  // Le son qu'il a réglé pendant que la page était coupée de l'extension
  assert.deepEqual(r.volumes, [0.4, 0.4]);
};

test('sans mise à jour : 4x8 puis 4x9, l opening est sauté', async () => passe(await jouer('sans mise à jour')));

test('la 2.7.3 laissait 4x9 jouer à nu, avec « Recharger » ; la même page est reprise par cette version', async (t) => {
  if (!la('v2.7.3')) return t.skip('étiquette absente');
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-273-'));
  try {
    execFileSync('tar', ['-x', '-C', dossier], { input: execFileSync('git', ['-C', racine, 'archive', 'v2.7.3', 'src', 'manifest.json'], { maxBuffer: 1e8 }) });
    const r = await jouer('lecteur', { avant: 'v2.7.2', neuve: dossier });
    assert.deepEqual([r.arrivee.ep, r.sauts, r.pastille], [9, [], 'AutoSkip mis à jour · Recharger']);
    // La même page, toujours ouverte, reçoit cette version-ci pendant une pause : sa vidéo ne bouge pas, puis le logo est sauté
    const s = await jouer('lecteur', { avant: 'v2.7.2', neuve: dossier, apres: racine });
    assert.deepEqual([s.ep, s.enPause, s.sauts, s.joue], [9, [880, true], [{ de: 912, vers: 920 }], true]);
    assert.match(s.pastille, /^AutoSkip · OP 0:38 · Mid 15:12/);
  } finally { fs.rmSync(dossier, { recursive: true, force: true }); }
});

for (const avant of ['v2.7.2', 'v2.7.3']) {
  test(`page en ${avant.slice(1)}, onglet gelé à la mise à jour : reprise dès que le lecteur suivant s annonce`, async (t) => {
    if (!la(avant)) return t.skip('étiquette absente');
    const r = await jouer('lecteur', { avant });
    passe(r);
    assert.deepEqual(r.reprises.map(([e, par]) => `${e} ${par}`), ['page_reprise mise_a_jour', 'page_pas_reprise mise_a_jour', 'page_reprise lecteur']);
  });
}

test('onglet réveillé : l alarme de cinq minutes suffit aussi', async () => {
  const r = await jouer('alarme');
  passe(r);
  assert.equal(r.reprises.at(-1).slice(0, 2).join(' '), 'page_reprise alarme');
});

test('épisode seulement en pause : reprise tout de suite', async () => passe(await jouer('en pause')));

test('page impossible à reprendre : elle se recharge seule sur l épisode suivant, plein écran et son gardés', async () => {
  const r = await jouer('refus');
  passe(r);
  // Elle renaît déjà sur le 9 : demandé après coup, le navigateur garde parfois le cadre du 8 (6 fois sur 19, 25/12)
  assert.deepEqual([r.rechargee, r.plein, r.renait], [1, true, 9]);
});

test('le script de fond se tait 90 s : alerte au journal, nouveaux essais, l opening est encore sauté', async () => {
  const r = await jouer('silence');
  assert.deepEqual(r.sauts, OPENING);
  assert.equal(r.journal.filter((l) => l.e === 'sans_passages').length, 1);
  assert.ok(r.journal.find((l) => l.e === 'passages_retrouves').ms <= 41000);
});
