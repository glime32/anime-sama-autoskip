// 23/12 « fait en sorte que g plus jamais cette erreur » (Video playback error) : ce que le lecteur annonce, et quand.
// Le remplaçant lui-même est essayé en vrai par tests/e2e/panne.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirTheatre } from './theatre.mjs';

const horaires = (ts) => ({ duration: 1430, recap: null, opening: null, postOpRecap: null, intermissions: [], ending: null, postCredits: null, preview: null, ...ts, meta: { analysed: true } });
// 3x18 : générique de fin puis une scène, sur un serveur qui répond 502
const E18 = horaires({ ending: { start: 1254.1, end: 1343.8, confidence: 0.97 }, postCredits: { start: 1343.8, end: 1401.3, explicit: true }, preview: { start: 1401.3, end: 1430.1 } });
const url = 'https://serveur.test/x/seg-140.ts?t=a&s=1&e=43200';
const enLecture = (ts, de) => {
  const x = ouvrirTheatre();
  x.video.temps = de;
  x.commencer(ts);
  x.lire(5);
  return x;
};

test('3x18 : arrivée refusée par le serveur → remplaçant demandé tout de suite, à cet endroit', () => {
  const x = enLecture(E18, 1190);
  x.dire('PREFETCH_RESULT', { vers: 1343.8, segments: '0/2', Mo: 0, ms: 201, http: 0, lien_min: 160, sur: true, url });
  assert.equal(x.dit('PLAYER_SICK').length, 1);
  assert.equal(x.dit('PLAYER_SICK')[0].payload.at, 1343.8);
  assert.equal(x.dit('PLAYER_BROKEN').length, 0);
});

test('3x18 : jamais de saut vers un endroit refusé ; le remplaçant y va à sa place, une seule fois', () => {
  const x = enLecture(E18, 1190);
  x.dire('PREFETCH_RESULT', { vers: 1343.8, segments: '0/2', Mo: 0, ms: 201, http: 0, lien_min: 160, sur: true, url });
  x.lire(75);
  assert.deepEqual(x.sauts, []);
  assert.equal(x.dit('PLAYER_BROKEN').length, 1);
  assert.equal(x.dit('PLAYER_BROKEN')[0].payload.at, 1343.8);
  assert.equal(x.dit('PLAYER_BROKEN')[0].payload.paused, false);
});

test('l arrivée refusée puis de nouveau servie : le saut se fait normalement', () => {
  const x = enLecture(E18, 1190);
  x.dire('PREFETCH_RESULT', { vers: 1343.8, segments: '0/2', Mo: 0, ms: 201, http: 0, lien_min: 160, sur: true, url });
  x.dire('PREFETCH_RESULT', { vers: 1343.8, segments: '2/2', Mo: 9, ms: 900, http: 200, lien_min: 160, sur: true, url: null });
  x.lire(75);
  assert.deepEqual(x.sauts, [{ de: 1254, vers: 1344 }]);
});

test('le lecteur renonce : annoncé à la seconde où il en était, dans le journal avec l âge du lien', () => {
  const x = enLecture(E18, 700);
  x.dire('LINK', { depuis: 1.79e12 - 150 * 60000, fin: 1.79e12 + 9 * 3600000 });
  x.dire('PLAYER_ERROR', { lecteur: 'jwplayer', code: 233011, texte: 'This video file cannot be played.' });
  const [m] = x.dit('PLAYER_BROKEN');
  assert.ok(Math.abs(m.payload.at - 705) < 2 && m.payload.paused === false, JSON.stringify(m.payload));
  const ligne = x.journal.find((l) => l.e === 'panne');
  assert.ok(ligne.code === 233011 && ligne.lien_min === 150 && Math.abs(ligne.ou - 705) < 2, JSON.stringify(ligne));
  assert.ok(!JSON.stringify(x.journal).includes('serveur.test'));
});

test('en pause depuis longtemps, le lecteur renonce : le remplaçant restera en pause', () => {
  const x = enLecture(E18, 700);
  x.toucher();
  x.video.pause();
  x.lire(7200);
  x.dire('PLAYER_ERROR', { lecteur: 'jwplayer', code: 233011 });
  assert.equal(x.dit('PLAYER_BROKEN')[0].payload.paused, true);
});

test('un seul refus isolé, ou une simple pause de 2 h : rien n est demandé', () => {
  const x = enLecture(E18, 700);
  x.dire('REFUSED', { http: 0, url });
  x.video.pause();
  x.lire(7200);
  x.video.play();
  x.lire(20);
  assert.equal(x.dit('PLAYER_SICK').length + x.dit('PLAYER_BROKEN').length, 0);
});

test('lien bientôt périmé pendant la lecture : un remplaçant se prépare avant', () => {
  const x = enLecture(E18, 700);
  x.dire('LINK', { depuis: 1.79e12 - 1, fin: 1.79e12 + 240000 });
  x.lire(40);
  assert.equal(x.dit('PLAYER_SICK').length, 0);
  x.lire(60);
  assert.equal(x.dit('PLAYER_SICK')[0]?.payload.reason, 'lien_perime');
});
