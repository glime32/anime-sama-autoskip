// Le bouton « Raté », et les passages en couleur sur la barre. L'aspect et les vraies barres : tests/e2e/barre.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirTheatre } from './theatre.mjs';
import '../../src/content/passages.js';

const { bands, buildPassages } = globalThis.asPassages;
const REGLAGES = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };
const E = {
  duration: 1430, recap: { start: 0, end: 20 }, opening: { start: 20, end: 110, confidence: 0.97 }, postOpRecap: null,
  intermissions: [{ start: 715, end: 723 }], ending: { start: 1310, end: 1400, confidence: 0.97 }, postCredits: null, preview: { start: 1400, end: 1430 }, meta: { analysed: true }
};

test('barre : chaque passage à sa place, le résumé sans preuve plus pâle, l aperçu absent', () => {
  const l = bands(buildPassages(E, REGLAGES), 1430);
  assert.deepEqual(l.map((b) => [b.kind, b.sure]), [['recap', false], ['opening', true], ['eyecatch', true], ['ending', true]]);
  assert.ok(Math.abs(l[2].from - 0.5) < 0.001 && l.every((b) => b.from >= 0 && b.to <= 1 && b.to > b.from));
});

test('barre : durée pas encore connue, rien', () => {
  assert.deepEqual(bands(buildPassages(E, REGLAGES), NaN), []);
  assert.deepEqual(bands(buildPassages(E, REGLAGES), 0), []);
});

test('« Raté » 8 s après un saut : le journal a l instant, le saut et tous les passages, la lecture continue', () => {
  const x = ouvrirTheatre();
  x.commencer(E);
  x.lire(29);
  x.ordre('REPORT', {});
  const ligne = x.journal.find((l) => l.e === 'rate');
  assert.equal(JSON.stringify([ligne.dernier_saut.quoi, ligne.dernier_saut.de, ligne.dernier_saut.vers]), '[["opening"],19.9,110]');
  assert.ok(ligne.dernier_saut.il_y_a_s >= 7 && ligne.dernier_saut.il_y_a_s <= 10, String(ligne.dernier_saut.il_y_a_s));
  assert.equal(ligne.passages.length, 5);
  assert.equal(ligne.passages.find((p) => p.quoi === 'opening').etat, 'done');
  assert.ok(Math.abs(x.dit('REPORTED')[0].payload.at - x.video.currentTime) < 0.1);
  assert.equal(x.video.paused, false);
});

test('« Raté » sans aucun saut avant : noté quand même', () => {
  const x = ouvrirTheatre();
  x.commencer({ ...E, recap: null, opening: null });
  x.lire(5);
  x.ordre('REPORT', {});
  assert.equal(x.journal.find((l) => l.e === 'rate').dernier_saut, null);
});

test('« Revenir » après un saut : le saut est noté faux, comme un retour en arrière', () => {
  const x = ouvrirTheatre();
  x.commencer(E, { descriptor: { episode: 6, season: 2, malId: 1, listenKey: 'x:s2:vostfr' } });
  x.lire(25);
  const saut = x.dit('SKIP_EXECUTED')[0].payload;
  x.ordre('UNDO_SKIP', { ids: saut.ids, from: saut.from });
  assert.equal(JSON.stringify(x.dit('SKIP_WRONG').map((m) => m.payload)), '[{"listenKey":"x:s2:vostfr","episode":6,"kinds":["opening"]}]');
});
