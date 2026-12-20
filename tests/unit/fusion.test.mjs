import test from 'node:test';
import assert from 'node:assert/strict';
import { fuseTimestamps } from '../../src/timestamps/fusion.js';
import { resolveEpisodeDescriptor } from '../../src/catalog/resolver.js';

test('MHA S2E10: fuses IntroDB + AniSkip + branding-shifted Anime-Skip, merges recap+OP, no post-credits', () => {
  const desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison2/vostfr/',
    episodeIndex: 9,
    episodeLabel: 'Episode 10'
  });

  const fused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: desc,
    introDb: {
      intro: { start_sec: 66.952, end_sec: 156.952, confidence: 1, submission_count: 3 },
      recap: { start_sec: 0, end_sec: 66, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1311.06, end_sec: 1401.108, confidence: 1, submission_count: 2 },
      post_credits: null
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 67.0, endTime: 157.0 }, episodeLength: 1430 },
      { skipType: 'ed', interval: { startTime: 1310.0, endTime: 1400.0 }, episodeLength: 1432 }
    ],
    animeSkipEpisode: {
      baseDuration: 1438.44,
      timestamps: [
        { at: 0, type: { name: 'Branding' } },
        { at: 8.7, type: { name: 'Recap' } },
        { at: 74.5, type: { name: 'Intro' } },
        { at: 164.5, type: { name: 'Canon' } },
        { at: 1318.5, type: { name: 'Credits' } },
        { at: 1408.5, type: { name: 'Preview' } }
      ]
    }
  });

  assert.equal(fused.opening.start, 66.95);
  assert.equal(fused.opening.end, 156.95);
  assert.equal(fused.recap.start, 0);
  assert.equal(fused.recap.end, 66);
  assert.equal(fused.recap.mergesIntoOp, true);
  assert.equal(fused.ending.start, 1311.06);
  assert.equal(fused.postCredits, null);
  assert.equal(fused.meta.brandingOffset, 8.7);
});

test('MHA S2E25: rejects 235s corrupted IntroDB outro and protects explicit post-credits Canon scene', () => {
  const desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison2/vostfr/',
    episodeIndex: 24,
    episodeLabel: 'Episode 25'
  });

  const fused = fuseTimestamps({
    actualDuration: 1400.05,
    descriptor: desc,
    introDb: {
      intro: { start_sec: 187.337, end_sec: 277.466, confidence: 1, submission_count: 2 },
      outro: { start_sec: 1123.164, end_sec: 1358.482, confidence: 1, submission_count: 1 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 187.4, endTime: 277.4 }, episodeLength: 1400.1 },
      { skipType: 'ed', interval: { startTime: 1190.4, endTime: 1280.4 }, episodeLength: 1433.6 }
    ],
    animeSkipEpisode: {
      baseDuration: 1418.54,
      timestamps: [
        { at: 0, type: { name: 'Branding' } },
        { at: 8.6, type: { name: 'Canon' } },
        { at: 194.6, type: { name: 'Intro' } },
        { at: 284.7, type: { name: 'Canon' } },
        { at: 1257.2, type: { name: 'Mixed Credits' } },
        { at: 1365.9, type: { name: 'Canon' } },
        { at: 1406.7, type: { name: 'Preview' } }
      ]
    }
  });

  assert.equal(fused.opening.start, 187.34);
  assert.ok(fused.ending.start > 1245 && fused.ending.start < 1260, `unexpected ED start ${fused.ending.start}`);
  assert.ok(fused.postCredits !== null, 'must protect post-credits scene');
  assert.equal(fused.postCredits.explicit, true);
  assert.ok(fused.postCredits.start >= 1355 && fused.postCredits.end <= 1400.05);
});

test('MHA S5E01 & S7E01: rejects bogus AniSkip early EDs, keeps late OP (318s) & heuristic post-credits', () => {
  const s5Desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison5/vostfr/',
    episodeIndex: 0,
    episodeLabel: 'Episode 1'
  });

  const fused5 = fuseTimestamps({
    actualDuration: 1430.1,
    descriptor: s5Desc,
    introDb: {
      intro: { start_sec: 318.8, end_sec: 409.2, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1206.1, end_sec: 1296.0, confidence: 1, submission_count: 2 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 318.8, endTime: 409.2 }, episodeLength: 1430.1 },
      { skipType: 'mixed-ed', interval: { startTime: 5.4, endTime: 95.4 }, episodeLength: 1396.2 }
    ]
  });

  assert.equal(fused5.opening.start, 318.8);
  assert.equal(fused5.ending.start, 1206.1);
  assert.ok(fused5.postCredits !== null, 'S5E01 has 134s remaining after ED -> post-credits protected');
  assert.equal(fused5.postCredits.explicit, false);
  assert.equal(fused5.postCredits.end, null);

  const s7Desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison7/vostfr/',
    episodeIndex: 0,
    episodeLabel: 'Episode 1'
  });
  const fused7 = fuseTimestamps({
    actualDuration: 1430.09,
    descriptor: s7Desc,
    introDb: {
      intro: { start_sec: 169.76, end_sec: 260.26, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1311.07, end_sec: 1400.98, confidence: 1, submission_count: 2 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 169.8, endTime: 260.3 }, episodeLength: 1420 },
      { skipType: 'ed', interval: { startTime: 113.1, endTime: 203.1 }, episodeLength: 1452.2 }
    ]
  });

  assert.equal(fused7.ending.start, 1311.07);
  assert.equal(fused7.postCredits, null);
});

test('MHA S4E02: clamps overlapping IntroDB recap end to OP start and merges seamlessly', () => {
  const desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison4/vf/',
    episodeIndex: 1,
    episodeLabel: 'Episode 2'
  });
  const fused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: desc,
    introDb: {
      intro: { start_sec: 73.5, end_sec: 163.5, confidence: 1, submission_count: 1 },
      recap: { start_sec: 0, end_sec: 86, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1310.1, end_sec: 1400.1, confidence: 1, submission_count: 1 }
    }
  });
  assert.equal(fused.recap.start, 0);
  assert.equal(fused.recap.end, 73.5);
  assert.equal(fused.recap.mergesIntoOp, true);
});

test('Manual per-season offset shifts fused timestamps cleanly and preserves 0 default', () => {
  const desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison6/vostfr/',
    episodeIndex: 1,
    episodeLabel: 'Episode 2'
  });
  const shifted = fuseTimestamps({
    actualDuration: 1432,
    descriptor: desc,
    seasonOffsetSec: 5,
    introDb: {
      intro: { start_sec: 182, end_sec: 272, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1310.5, end_sec: 1400.5, confidence: 1, submission_count: 2 }
    }
  });
  assert.equal(shifted.opening.start, 187);
  assert.equal(shifted.opening.end, 277);
  assert.equal(shifted.ending.start, 1315.5);
  assert.equal(shifted.meta.seasonOffsetSec, 5);
});

test('MHA S1E1 protects series premiere cold open from bogus IntroDB recap & S1E9 starts with OP at 0:00', () => {
  const s1e1 = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison1/vostfr/',
    episodeIndex: 0,
    episodeLabel: 'Episode 1'
  });
  const fused1 = fuseTimestamps({
    actualDuration: 1456,
    descriptor: s1e1,
    introDb: {
      recap: { start_sec: 0, end_sec: 65.4, confidence: 1, submission_count: 1 },
      intro: { start_sec: 193.8, end_sec: 288.8, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1351.3, end_sec: 1441.2, confidence: 1, submission_count: 1 }
    }
  });
  assert.equal(fused1.recap, null, 'Series premiere S1E1 must NEVER have a recap');
  assert.equal(fused1.opening.start, 193.8);

  const s1e9 = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison1/vostfr/',
    episodeIndex: 8,
    episodeLabel: 'Episode 9'
  });
  const fused9 = fuseTimestamps({
    actualDuration: 1456,
    descriptor: s1e9,
    introDb: {
      recap: null,
      intro: { start_sec: 0.1, end_sec: 90.4, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1350.6, end_sec: 1440.6, confidence: 1, submission_count: 1 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 0.2, endTime: 90.2 }, episodeLength: 1455.1 },
      { skipType: 'ed', interval: { startTime: 1350.4, endTime: 1440.5 }, episodeLength: 1455.1 }
    ]
  });
  assert.equal(fused9.recap, null);
  assert.equal(fused9.opening.start, 0.1);
  assert.equal(fused9.opening.end, 90.4);
});

test('Extracts and anchor-aligns mid-episode Intermission (Transition) from Anime-Skip', () => {
  const s1e9 = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison1/vostfr/',
    episodeIndex: 8,
    episodeLabel: 'Episode 9'
  });
  const fused = fuseTimestamps({
    actualDuration: 1456,
    descriptor: s1e9,
    introDb: {
      intro: { start_sec: 0.1, end_sec: 90.4, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1350.6, end_sec: 1440.6, confidence: 1, submission_count: 1 }
    },
    animeSkipEpisode: {
      baseDuration: 1464,
      timestamps: [
        { at: 0, type: { name: 'Branding' } },
        { at: 8.7, type: { name: 'Intro' } },
        { at: 98.7, type: { name: 'Canon' } },
        { at: 804.6, type: { name: 'Transition' } },
        { at: 812.5, type: { name: 'Canon' } },
        { at: 1358.6, type: { name: 'Credits' } },
        { at: 1448.6, type: { name: 'Preview' } }
      ]
    }
  });
  assert.equal(fused.intermissions.length, 1);
  assert.ok(fused.intermissions[0].start >= 795 && fused.intermissions[0].start <= 797);
  assert.ok(fused.intermissions[0].end >= 803 && fused.intermissions[0].end <= 805);
});
