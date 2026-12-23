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
  assert.ok(fused.recap.end >= 65.5 && fused.recap.end <= 67.2, `recap.end=${fused.recap.end}`);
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

test('MHA S2E9: prioritizes duration-verified Anime-Skip over shifted IntroDB/AniSkip and skips full post-OP recap chain to 3:05', () => {
  const desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison2/vostfr/',
    episodeIndex: 8,
    episodeLabel: 'Episode 9'
  });
  const fused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: desc,
    introDb: {
      recap: null,
      intro: { start_sec: 1.4, end_sec: 91.4, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1311.4, end_sec: 1401.3, confidence: 1, submission_count: 2 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 1.4, endTime: 91.4 }, episodeLength: 1430.1 },
      { skipType: 'ed', interval: { startTime: 1310, endTime: 1400 }, episodeLength: 1432 }
    ],
    animeSkipEpisode: {
      baseDuration: 1439.0,
      timestamps: [
        { at: 0, type: { name: 'Branding' } },
        { at: 8.6, type: { name: 'Recap' } },
        { at: 35.6, type: { name: 'Intro' } },
        { at: 125.7, type: { name: 'Recap' } },
        { at: 173.2, type: { name: 'Title Card' } },
        { at: 177.1, type: { name: 'Recap' } },
        { at: 193.8, type: { name: 'Canon' } },
        { at: 705.7, type: { name: 'Transition' } },
        { at: 713.7, type: { name: 'Canon' } },
        { at: 1318.7, type: { name: 'Credits' } },
        { at: 1408.8, type: { name: 'Preview' } }
      ]
    }
  });

  assert.equal(fused.recap.start, 0);
  assert.equal(fused.recap.end, 27);
  assert.equal(fused.recap.mergesIntoOp, true);
  assert.equal(fused.opening.start, 27);
  assert.equal(fused.opening.end, 117.1);
  assert.ok(fused.postOpRecap !== null, 'must detect post-OP recap chain');
  assert.equal(fused.postOpRecap.end, 185.2);
  assert.equal(fused.intermissions.length, 1);
  assert.equal(fused.intermissions[0].start, 697.1);
});

test('MHA S2E11: detects implicit 8.6s leading branding gap in Anime-Skip', () => {
  const desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison2/vostfr/',
    episodeIndex: 10,
    episodeLabel: 'Episode 11'
  });
  const fused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: desc,
    introDb: {
      recap: { start_sec: 0, end_sec: 79, confidence: 1, submission_count: 1 },
      intro: { start_sec: 8.4, end_sec: 98.4, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1311.1, end_sec: 1401.1, confidence: 1, submission_count: 2 }
    },
    animeSkipEpisode: {
      baseDuration: 1438.4,
      timestamps: [
        { at: 8.6, type: { name: 'Recap' } },
        { at: 86.6, type: { name: 'Intro' } },
        { at: 176.6, type: { name: 'Canon' } },
        { at: 272.3, type: { name: 'Canon' } },
        { at: 734.6, type: { name: 'Canon' } },
        { at: 1318.6, type: { name: 'Credits' } },
        { at: 1408.6, type: { name: 'Preview' } }
      ]
    }
  });
  assert.equal(fused.meta.brandingOffset, 8.6);
  assert.equal(fused.recap.end, 78);
  assert.equal(fused.opening.start, 78);
  assert.equal(fused.opening.end, 168);
  assert.equal(fused.intermissions.length, 1, 'S2E11 verified override provides missing eyecatch');
  assert.equal(fused.intermissions[0].start, 718);
  assert.equal(fused.intermissions[0].end, 726);
});

test('MHA S2E10: merges post-interlude Recap chapter (Transition -> Recap -> Canon) into intermission recapEnd', () => {
  const desc = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison2/vostfr/',
    episodeIndex: 9,
    episodeLabel: 'Episode 10'
  });
  const fused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: desc,
    introDb: {
      intro: { start_sec: 66.95, end_sec: 156.95, confidence: 1, submission_count: 3 },
      recap: { start_sec: 0, end_sec: 66, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1311.06, end_sec: 1401.11, confidence: 1, submission_count: 2 }
    },
    animeSkipEpisode: {
      baseDuration: 1438.44,
      timestamps: [
        { at: 0, type: { name: 'Branding' } },
        { at: 8.67, type: { name: 'Recap' } },
        { at: 74.55, type: { name: 'Intro' } },
        { at: 164.5, type: { name: 'Canon' } },
        { at: 622.52, type: { name: 'Transition' } },
        { at: 630.6, type: { name: 'Recap' } },
        { at: 643.36, type: { name: 'Canon' } },
        { at: 1318.49, type: { name: 'Credits' } },
        { at: 1408.51, type: { name: 'Preview' } }
      ]
    }
  });
  assert.equal(fused.intermissions.length, 1);
  assert.ok(fused.intermissions[0].start >= 614 && fused.intermissions[0].start <= 616);
  assert.ok(fused.intermissions[0].end >= 622 && fused.intermissions[0].end <= 624);
  assert.ok(fused.intermissions[0].recapEnd >= 635 && fused.intermissions[0].recapEnd <= 637, `recapEnd=${fused.intermissions[0].recapEnd}`);
});

test('Exposes candidateMidSplits for untagged mid-episode Canon->Canon splits & S2E13 eyecatch override', () => {
  const s2e13 = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison2/vostfr/',
    episodeIndex: 12,
    episodeLabel: 'Episode 13'
  });
  const fused13 = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: s2e13,
    introDb: {
      intro: { start_sec: 38.2, end_sec: 128.3, confidence: 1, submission_count: 3 },
      outro: { start_sec: 1262.3, end_sec: 1352.0, confidence: 1, submission_count: 2 }
    }
  });
  assert.equal(fused13.intermissions.length, 1);
  assert.equal(fused13.intermissions[0].start, 819.8);
  assert.equal(fused13.intermissions[0].end, 827.8);
  assert.ok(fused13.preview !== null && fused13.preview.estimated === true, 'S2E13 estimates 30s Prochain episode preview');
  assert.equal(fused13.preview.start, 1400);

  const generic = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison3/vostfr/',
    episodeIndex: 4,
    episodeLabel: 'Episode 5'
  });
  const fusedGen = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: generic,
    animeSkipEpisode: {
      baseDuration: 1430.0,
      timestamps: [
        { at: 0, type: { name: 'Intro' } },
        { at: 90, type: { name: 'Canon' } },
        { at: 720, type: { name: 'Canon' } },
        { at: 1310, type: { name: 'Credits' } },
        { at: 1400, type: { name: 'Preview' } }
      ]
    }
  });
  assert.equal(fusedGen.intermissions.length, 0);
  assert.deepEqual(fusedGen.meta.candidateMidSplits, [720]);
});

test('MHA S2E14: trusts rich Anime-Skip despite 10s Crunchyroll trailing outro card, overrides bogus IntroDB/AniSkip 123s OP', () => {
  const s2e14 = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison2/vostfr/',
    episodeIndex: 13,
    episodeLabel: 'Episode 14'
  });
  const fused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: s2e14,
    introDb: {
      intro: { start_sec: 123.313, end_sec: 213.313, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1311.0, end_sec: 1401.03, confidence: 1, submission_count: 1 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 123.313, endTime: 213.313 }, episodeLength: 1430.07 },
      { skipType: 'ed', interval: { startTime: 1310.39, endTime: 1400.59 }, episodeLength: 1430.07 }
    ],
    animeSkipEpisode: {
      baseDuration: 1448.4,
      timestamps: [
        { at: 0, type: { name: 'Branding' } },
        { at: 8.6, type: { name: 'Recap' } },
        { at: 50.6, type: { name: 'New Intro' } },
        { at: 140.5, type: { name: 'Canon' } },
        { at: 258, type: { name: 'Title Card' } },
        { at: 262, type: { name: 'Canon' } },
        { at: 656, type: { name: 'Transition' } },
        { at: 664, type: { name: 'Canon' } },
        { at: 1318.5, type: { name: 'New Credits' } },
        { at: 1408.5, type: { name: 'Preview' } }
      ]
    }
  });
  assert.equal(fused.meta.animeSkipVerified, true);
  assert.equal(fused.recap.start, 0);
  assert.equal(fused.recap.end, 42);
  assert.equal(fused.recap.mergesIntoOp, true);
  assert.equal(fused.opening.start, 42);
  assert.equal(fused.opening.end, 131.9);
  assert.equal(fused.intermissions.length, 1);
});

test('Universal engine: One Piece 150s OP accepted, bogus late 48s IntroDB recap rejected, OP conflicts exposed & uncurated preview never guessed', () => {
  const opDesc = resolveEpisodeDescriptor({
    pathname: '/catalogue/one-piece/saison11/vostfr/',
    title: 'One Piece',
    episodeIndex: 499,
    episodeLabel: 'Episode 500'
  });
  assert.equal(opDesc.standardPreviewLength, null, 'Uncurated anime must never guess preview length');
  assert.equal(opDesc.absoluteEpisode, 500);

  const opFused = fuseTimestamps({
    actualDuration: 1430,
    descriptor: opDesc,
    introDb: {
      recap: { start_sec: 48.6, end_sec: 160, confidence: 1, submission_count: 1 },
      intro: { start_sec: 92.8, end_sec: 182.8, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1260, end_sec: 1350, confidence: 1, submission_count: 1 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 27.4, endTime: 117.6 }, episodeLength: 1430 }
    ]
  });
  assert.equal(opFused.recap, null, 'Must reject mid-episode IntroDB recap starting at 48.6s');
  assert.equal(opFused.meta.opConflictCandidates.length, 2, 'Must expose conflicting OP candidates for audio tie-breaking');
  assert.equal(opFused.preview, null, 'Uncurated anime with postCredits must NOT guess preview cutoff');

  const opLong = fuseTimestamps({
    actualDuration: 1430,
    descriptor: opDesc,
    animeSkipEpisode: {
      baseDuration: 1430,
      timestamps: [
        { at: 0, type: { name: 'Intro' } },
        { at: 150.08, type: { name: 'Canon' } },
        { at: 831.08, type: { name: 'Transition' } },
        { at: 845.58, type: { name: 'Canon' } }
      ]
    }
  });
  assert.equal(opLong.opening.start, 0);
  assert.equal(opLong.opening.end, 150.08);
  assert.equal(opLong.intermissions.length, 1);
});

test('DB conflict prior, New Intro/Credits tagging, and persisted audioVerified overrides', () => {
  const s2e16 = resolveEpisodeDescriptor({
    pathname: '/catalogue/my-hero-academia/saison2/vostfr/',
    episodeIndex: 15,
    episodeLabel: 'Episode 16'
  });

  // Single-submission IntroDB vs duration-matched AniSkip -> prefers AniSkip as initial prior while exposing both conflicts
  const conflictFused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: s2e16,
    introDb: {
      intro: { start_sec: 92.83, end_sec: 182.83, confidence: 1, submission_count: 1 },
      outro: { start_sec: 1311.18, end_sec: 1401.19, confidence: 1, submission_count: 2 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 27.35, endTime: 117.55 }, episodeLength: 1430.15 },
      { skipType: 'ed', interval: { startTime: 1310, endTime: 1400 }, episodeLength: 1432 }
    ]
  });
  assert.equal(conflictFused.opening.start, 27.35);
  assert.equal(conflictFused.opening.source, 'aniskip(len-match)');
  assert.equal(conflictFused.meta.opConflictCandidates.length, 2);

  // Multi-submission IntroDB (>=2) stays initial prior even when AniSkip matches duration
  const multiSub = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: s2e16,
    introDb: {
      intro: { start_sec: 92.83, end_sec: 182.83, confidence: 1, submission_count: 3 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 27.35, endTime: 117.55 }, episodeLength: 1430.15 }
    ]
  });
  assert.equal(multiSub.opening.start, 92.83);
  assert.equal(multiSub.meta.opConflictCandidates.length, 2);

  // Persisted audioVerified overrides conflict & clears opConflictCandidates cleanly
  const verifiedFused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: s2e16,
    introDb: {
      intro: { start_sec: 92.83, end_sec: 182.83, confidence: 1, submission_count: 3 }
    },
    aniSkip: [
      { skipType: 'op', interval: { startTime: 27.35, endTime: 117.55 }, episodeLength: 1430.15 }
    ],
    audioVerified: {
      op: { start: 27.35, end: 117.55, source: 'aniskip(audio-verified)', confidence: 0.98 }
    }
  });
  assert.equal(verifiedFused.opening.start, 27.35);
  assert.equal(verifiedFused.opening.source, 'aniskip(audio-verified)');
  assert.equal(verifiedFused.meta.opConflictCandidates.length, 0);

  // New Intro & New Credits flag isNewTheme for multi-cour learning
  const newThemeFused = fuseTimestamps({
    actualDuration: 1430.0,
    descriptor: s2e16,
    animeSkipEpisode: {
      baseDuration: 1430.0,
      timestamps: [
        { at: 0, type: { name: 'Canon' } },
        { at: 42, type: { name: 'New Intro' } },
        { at: 132, type: { name: 'Canon' } },
        { at: 650, type: { name: 'Transition' } },
        { at: 658, type: { name: 'Canon' } },
        { at: 1310, type: { name: 'New Credits' } },
        { at: 1400, type: { name: 'Preview' } }
      ]
    }
  });
  assert.equal(newThemeFused.opening.isNewTheme, true);
  assert.equal(newThemeFused.ending.isNewTheme, true);
});

const s6e3 = resolveEpisodeDescriptor({ pathname: '/catalogue/my-hero-academia/saison6/vostfr/', episodeIndex: 2, episodeLabel: 'Episode 3' });
const ficheS6E3 = {
  baseDuration: 1430,
  timestamps: [[0, 'Branding'], [8.6, 'Canon'], [105, 'Intro'], [195, 'Canon'], [777, 'Transition'], [785, 'Recap'], [793, 'Canon'], [1310, 'Credits'], [1400, 'Preview']]
    .map(([at, name]) => ({ at, type: { name } }))
};

test('MHA S6E3 : une fiche aussi longue que l épisode garde ses horaires, logo compris', () => {
  const ts = fuseTimestamps({ actualDuration: 1430, descriptor: s6e3, animeSkipEpisode: ficheS6E3 });
  assert.equal(ts.opening.start, 105);
  assert.equal(ts.intermissions[0].start, 777);
  assert.equal(ts.ending.start, 1310);
});

test('l opening entendu recale toute la fiche', () => {
  const ts = fuseTimestamps({
    actualDuration: 1430, descriptor: s6e3, animeSkipEpisode: ficheS6E3,
    audioVerified: { op: { start: 109.2, end: 199.2, source: 'audio', confidence: 0.98, official: 'OP1v1' } }
  });
  assert.equal(ts.opening.start, 109.2);
  assert.equal(ts.opening.official, 'OP1v1');
  assert.ok(Math.abs(ts.intermissions[0].start - 781.2) < 0.1);
});

test('IntroDB recopié d AniSkip au centième près ne vaut pas deux avis', () => {
  const op = (start) => ({ introDb: { intro: { start_sec: start, end_sec: start + 90, submission_count: 1 } }, aniSkip: [{ skipType: 'op', interval: { startTime: 84.814, endTime: 174.814 }, episodeLength: 1430 }] });
  const copie = fuseTimestamps({ actualDuration: 1430, descriptor: s6e3, ...op(84.814) }).opening;
  const avis = fuseTimestamps({ actualDuration: 1430, descriptor: s6e3, ...op(85.9) }).opening;
  assert.ok(copie.confidence < 0.9, `copie : ${copie.confidence}`);
  assert.ok(avis.confidence > 0.95, `deux avis : ${avis.confidence}`);
});
