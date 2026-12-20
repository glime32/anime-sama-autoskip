import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveEpisodeDescriptor, parseAnimeSamaPath, parseEpisodeNumber } from '../../src/catalog/resolver.js';

test('Resolves all MHA seasons S1-S8 across VOSTFR and VF', () => {
  const expectedMal = {
    1: 31964,
    2: 33486,
    3: 36456,
    4: 38408,
    5: 41587,
    6: 49918,
    7: 54789,
    8: 60098
  };

  for (const [seasonStr, malId] of Object.entries(expectedMal)) {
    const s = Number(seasonStr);
    for (const lang of ['vostfr', 'vf']) {
      const desc = resolveEpisodeDescriptor({
        pathname: `/catalogue/my-hero-academia/saison${s}/${lang}/`,
        episodeIndex: 4,
        episodeLabel: 'Episode 5'
      });
      assert.equal(desc.curated, true);
      assert.equal(desc.malId, malId);
      assert.equal(desc.imdbId, 'tt5626028');
      assert.equal(desc.season, s);
      assert.equal(desc.episode, 5);
      assert.equal(desc.lang, lang);
    }
  }
});

test('Handles curated multi-part seasons (saison4-2) and non-curated future animes', () => {
  const aot = resolveEpisodeDescriptor({
    pathname: '/catalogue/shingeki-no-kyojin/saison4-2/vostfr/',
    title: 'Shingeki no Kyojin',
    episodeIndex: 0,
    episodeLabel: 'Episode 1'
  });
  assert.equal(aot.curated, true);
  assert.equal(aot.malId, 48583);
  assert.equal(aot.partNumber, 2);
  assert.equal(aot.imdbSeason, 4);
  assert.equal(aot.imdbEpisode, 17);

  const dyn = resolveEpisodeDescriptor({
    pathname: '/catalogue/blue-lock/saison2/vostfr/',
    title: 'Blue Lock',
    episodeIndex: 0,
    episodeLabel: 'Episode 1'
  });
  assert.equal(dyn.curated, false);
  assert.equal(dyn.supported, true);
  assert.equal(dyn.slug, 'blue-lock');
  assert.equal(dyn.season, 2);
  assert.equal(dyn.episode, 1);
});

test('Parses fractional & special episode labels safely', () => {
  assert.equal(parseEpisodeNumber('Episode 13.5', 13), 13.5);
  assert.equal(parseEpisodeNumber('Episode 10', 9), 10);
  assert.equal(parseAnimeSamaPath('/catalogue/my-hero-academia/film/vostfr/').mediaType, 'movie');
});
