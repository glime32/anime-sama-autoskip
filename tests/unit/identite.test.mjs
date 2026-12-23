// Trouver le bon anime chez MyAnimeList : réponses d'AniList du 23/12/2026
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBestAniListCandidate, splitSeason } from '../../src/timestamps/sources.js';

const m = (idMal, episodes, popularity, romaji, status = 'FINISHED') => ({ idMal, episodes, popularity, status, title: { romaji } });

test('Hunter x Hunter : 148 épisodes sur le site, donc la version de 2011', () => {
  const liste = [m(136, 62, 139125, 'HUNTER×HUNTER'), m(11061, 148, 867918, 'HUNTER×HUNTER (2011)')];
  assert.equal(pickBestAniListCandidate(liste, 'Hunter x Hunter', 1, 148).idMal, 11061);
  assert.equal(pickBestAniListCandidate(liste, 'Hunter x Hunter', 1, 62).idMal, 136);
});

test('Sakamoto Days : ni la suite pas encore sortie, ni la deuxième partie', () => {
  const liste = [m(58939, 11, 234263, 'SAKAMOTO DAYS'), m(63139, null, 36197, 'SAKAMOTO DAYS 2nd Season', 'NOT_YET_RELEASED'), m(60285, 11, 110166, 'SAKAMOTO DAYS Part 2')];
  for (const ep of [1, 12, 20]) assert.equal(pickBestAniListCandidate(liste, 'Sakamoto Days', ep, 22).idMal, 58939);
});

test('saison du site en deux morceaux chez MyAnimeList', async () => {
  const suites = { 58939: m(60285, 11, 1, 'Part 2'), 60285: m(63139, 12, 1, 'S2'), 16498: m(25777, 12, 1, 'S2') };
  const next = async (id) => suites[id] || null;
  assert.deepEqual(await splitSeason(m(58939, 11, 1, 'S1'), 22, next), [{ malId: 58939, from: 1, to: 11 }, { malId: 60285, from: 12, to: 22 }]);
  // L'attaque des Titans : 25 épisodes et 5 OAV sur la page ; la saison 2 a la sienne
  assert.equal(await splitSeason(m(16498, 25, 1, 'S1'), 30, next), null);
  assert.equal(await splitSeason(m(16498, 25, 1, 'S1'), 25, next), null);
});
