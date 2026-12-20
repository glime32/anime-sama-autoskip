import { SANITY } from '../shared/constants.js';

function round2(n) {
  return Math.round(n * 100) / 100;
}

function isFiniteSeg(start, end) {
  return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start;
}

function isValidOp(seg, duration) {
  if (!seg || !isFiniteSeg(seg.start, seg.end)) return false;
  const len = seg.end - seg.start;
  if (len < SANITY.OP_MIN_DURATION || len > SANITY.OP_MAX_DURATION) return false;
  if (seg.start > duration * SANITY.OP_MAX_START_RATIO) return false;
  if (seg.end > duration - 60) return false;
  return true;
}

function isValidEd(seg, duration) {
  if (!seg || !isFiniteSeg(seg.start, seg.end)) return false;
  const len = seg.end - seg.start;
  if (len < SANITY.ED_MIN_DURATION || len > SANITY.ED_MAX_DURATION) return false;
  if (seg.start < duration * SANITY.ED_MIN_START_RATIO) return false;
  if (seg.start > duration - 20) return false;
  return true;
}

function isValidRecap(seg, op, duration) {
  if (!seg || !isFiniteSeg(seg.start, seg.end)) return false;
  if (seg.start > SANITY.RECAP_MAX_START) return false;
  let end = seg.end;
  if (op && seg.start < op.start && end > op.start) {
    end = op.start;
  }
  const len = end - seg.start;
  if (len < SANITY.RECAP_MIN_DURATION || len > SANITY.RECAP_MAX_DURATION) return false;
  if (end > duration * 0.4) return false;
  return { ...seg, end: round2(end) };
}

/**
 * Parse Anime-Skip chapter timeline into structured segments, removing leading
 * streaming-service branding offset when the local video lacks branding.
 */
export function parseAnimeSkipTimeline(episode, actualDuration) {
  if (!episode || !Array.isArray(episode.timestamps) || episode.timestamps.length === 0) {
    return null;
  }

  const sorted = [...episode.timestamps]
    .filter((t) => Number.isFinite(t?.at) && t?.type?.name)
    .sort((a, b) => a.at - b.at);

  if (sorted.length === 0) return null;

  const baseDuration = Number.isFinite(episode.baseDuration) && episode.baseDuration > 300
    ? episode.baseDuration
    : actualDuration;

  const rawChapters = sorted.map((t, idx) => {
    const nextAt = idx + 1 < sorted.length ? sorted[idx + 1].at : baseDuration;
    return {
      type: t.type.name,
      start: t.at,
      end: Math.max(t.at, nextAt)
    };
  });

  // Detect leading Branding (e.g. Crunchyroll/Funimation 6-12s intro card absent on Anime-Sama)
  let brandingOffset = 0;
  const first = rawChapters[0];
  if (
    first &&
    first.type === 'Branding' &&
    first.start <= 1.5 &&
    first.end >= 3 &&
    first.end <= 16
  ) {
    const diffRaw = Math.abs(baseDuration - actualDuration);
    const diffShifted = Math.abs((baseDuration - first.end) - actualDuration);
    if (diffShifted + 1.5 < diffRaw) {
      brandingOffset = first.end;
    }
  }

  const chapters = rawChapters
    .map((c) => ({
      type: c.type,
      start: Math.max(0, round2(c.start - brandingOffset)),
      end: Math.max(0, round2(c.end - brandingOffset))
    }))
    .filter((c) => c.end > c.start);

  const introChap = chapters.find((c) => /intro/i.test(c.type));
  const creditsIndex = chapters.findIndex(
    (c) => /credits/i.test(c.type) && c.start >= actualDuration * SANITY.ED_MIN_START_RATIO
  );
  const creditsChap = creditsIndex >= 0 ? chapters[creditsIndex] : null;

  // Leading recap (before intro or near start)
  const recapChap = chapters.find(
    (c) =>
      c.type === 'Recap' &&
      c.start <= SANITY.RECAP_MAX_START &&
      (!introChap || c.start < introChap.start)
  );

  // Post-credits canon & preview after credits
  let postCreditsChap = null;
  let previewChap = null;
  if (creditsIndex >= 0) {
    for (let i = creditsIndex + 1; i < chapters.length; i++) {
      const ch = chapters[i];
      if (!postCreditsChap && /^(Canon|Mixed Canon|Post Credits)$/i.test(ch.type) && ch.end - ch.start >= 5) {
        postCreditsChap = ch;
      } else if (!previewChap && /^Preview$/i.test(ch.type)) {
        previewChap = ch;
      }
    }
  }

  // Mid-episode eyecatch / intermission ("Transition" in Anime-Skip, typically 4-16s in middle of episode)
  const intermissions = chapters
    .filter(
      (c) =>
        /^Transition$/i.test(c.type) &&
        c.end - c.start >= 3 &&
        c.end - c.start <= 20 &&
        c.start >= actualDuration * 0.18 &&
        c.end <= actualDuration * 0.85
    )
    .map((c) => ({ start: c.start, end: c.end, source: 'anime-skip' }));

  return {
    brandingOffset,
    baseDuration,
    chapters,
    intro: introChap ? { start: introChap.start, end: introChap.end, source: 'anime-skip', epLen: baseDuration - brandingOffset } : null,
    recap: recapChap ? { start: recapChap.start, end: recapChap.end, source: 'anime-skip' } : null,
    intermissions,
    credits: creditsChap ? { start: creditsChap.start, end: creditsChap.end, source: 'anime-skip', epLen: baseDuration - brandingOffset } : null,
    postCredits: postCreditsChap ? { start: postCreditsChap.start, end: postCreditsChap.end, source: 'anime-skip', explicit: true } : null,
    preview: previewChap ? { start: previewChap.start, end: previewChap.end, source: 'anime-skip' } : null
  };
}

/**
 * Extract normalized candidate intervals from IntroDB response.
 */
function parseIntroDb(data) {
  if (!data || typeof data !== 'object') return {};
  const toSeg = (obj) => {
    if (!obj || !isFiniteSeg(obj.start_sec, obj.end_sec)) return null;
    return {
      start: round2(obj.start_sec),
      end: round2(obj.end_sec),
      confidence: Number.isFinite(obj.confidence) ? obj.confidence : 1,
      submissions: obj.submission_count || 1,
      source: 'introdb'
    };
  };
  return {
    intro: toSeg(data.intro),
    recap: toSeg(data.recap),
    outro: toSeg(data.outro),
    postCredits: toSeg(data.post_credits),
    noIntro: Boolean(data.no_intro),
    noOutro: Boolean(data.no_outro)
  };
}

/**
 * Extract normalized candidate intervals from AniSkip v2 results array.
 */
function parseAniSkip(results) {
  if (!Array.isArray(results)) return {};
  const out = { op: null, ed: null, recap: null };
  for (const r of results) {
    const iv = r?.interval;
    if (!iv || !isFiniteSeg(iv.startTime, iv.endTime)) continue;
    const seg = {
      start: round2(iv.startTime),
      end: round2(iv.endTime),
      epLen: Number.isFinite(r.episodeLength) && r.episodeLength > 0 ? r.episodeLength : null,
      source: 'aniskip'
    };
    if ((r.skipType === 'op' || r.skipType === 'mixed-op') && !out.op) {
      out.op = seg;
    } else if ((r.skipType === 'ed' || r.skipType === 'mixed-ed') && !out.ed) {
      out.ed = seg;
    } else if (r.skipType === 'recap' && !out.recap) {
      out.recap = seg;
    }
  }
  return out;
}

function closeMatch(a, b, tolSec = 4.5) {
  return a && b && Math.abs(a.start - b.start) <= tolSec && Math.abs(a.end - b.end) <= tolSec;
}

function shiftSeg(seg, delta, duration) {
  if (!seg) return null;
  const s = Math.max(0, Math.min(duration, round2(seg.start + delta)));
  const e = Math.max(s, Math.min(duration, round2(seg.end + delta)));
  return { ...seg, start: s, end: e };
}

/**
 * Multi-source deterministic timestamp fusion with:
 * - Strict sanity filtering (rejects bogus/corrupted community submissions)
 * - Cross-source consensus & tie-breaking
 * - Anchor-offset alignment for Anime-Skip chapters
 * - Post-credits scene protection (explicit + remaining-time heuristic)
 * - Seamless Recap + OP merge detection
 */
export function fuseTimestamps({
  introDb = null,
  aniSkip = null,
  animeSkipEpisode = null,
  actualDuration = null,
  descriptor = null,
  seasonOffsetSec = 0
}) {
  const duration =
    Number.isFinite(actualDuration) && actualDuration > 300
      ? actualDuration
      : descriptor?.standardEpisodeLength || 1430;

  const override = descriptor?.override || null;
  const idb = parseIntroDb(introDb);
  const ask = parseAniSkip(aniSkip);
  const asTimeline = parseAnimeSkipTimeline(animeSkipEpisode, duration);

  const opCandidates = {
    introdb: isValidOp(idb.intro, duration) ? idb.intro : null,
    aniskip: isValidOp(ask.op, duration) ? ask.op : null,
    animeskip: asTimeline && isValidOp(asTimeline.intro, duration) ? asTimeline.intro : null
  };

  // --- 1. Fuse Opening (OP) ---
  let opening = null;
  if (opCandidates.introdb && opCandidates.aniskip && closeMatch(opCandidates.introdb, opCandidates.aniskip, 4.5)) {
    opening = {
      start: opCandidates.introdb.start,
      end: opCandidates.introdb.end,
      source: 'consensus(introdb+aniskip)',
      confidence: 0.98
    };
  } else if (opCandidates.introdb && opCandidates.animeskip && closeMatch(opCandidates.introdb, opCandidates.animeskip, 6)) {
    opening = {
      start: opCandidates.introdb.start,
      end: opCandidates.introdb.end,
      source: 'consensus(introdb+anime-skip)',
      confidence: 0.95
    };
  } else if (opCandidates.aniskip && opCandidates.animeskip && closeMatch(opCandidates.aniskip, opCandidates.animeskip, 16)) {
    // AniSkip and Anime-Skip agree (e.g., when IntroDB has a shifted/recap-ep numbering mismatch)
    const aniskipLenDiff = opCandidates.aniskip.epLen ? Math.abs(opCandidates.aniskip.epLen - duration) : 99;
    const asLenDiff = opCandidates.animeskip.epLen ? Math.abs(opCandidates.animeskip.epLen - duration) : 99;
    const picked = asLenDiff + 2 < aniskipLenDiff ? opCandidates.animeskip : opCandidates.aniskip;
    opening = {
      start: picked.start,
      end: picked.end,
      source: `consensus(${picked.source})`,
      confidence: 0.92
    };
  } else if (opCandidates.introdb) {
    opening = {
      start: opCandidates.introdb.start,
      end: opCandidates.introdb.end,
      source: 'introdb',
      confidence: 0.85
    };
  } else if (opCandidates.aniskip) {
    opening = {
      start: opCandidates.aniskip.start,
      end: opCandidates.aniskip.end,
      source: 'aniskip',
      confidence: 0.8
    };
  } else if (opCandidates.animeskip) {
    opening = {
      start: opCandidates.animeskip.start,
      end: opCandidates.animeskip.end,
      source: 'anime-skip',
      confidence: 0.78
    };
  }

  // --- 2. Anchor-align Anime-Skip timeline using verified Opening ---
  let anchorDelta = 0;
  if (opening && asTimeline?.intro) {
    const rawDelta = opening.start - asTimeline.intro.start;
    if (Math.abs(rawDelta) <= 15) {
      anchorDelta = round2(rawDelta);
    }
  }
  const alignedAs = asTimeline
    ? {
        recap: shiftSeg(asTimeline.recap, anchorDelta, duration),
        intermissions: (asTimeline.intermissions || [])
          .map((seg) => shiftSeg(seg, anchorDelta, duration))
          .filter((seg) => seg && seg.end - seg.start >= 3),
        credits: shiftSeg(asTimeline.credits, anchorDelta, duration),
        postCredits: shiftSeg(asTimeline.postCredits, anchorDelta, duration),
        preview: shiftSeg(asTimeline.preview, anchorDelta, duration)
      }
    : null;

  // --- 3. Fuse Ending (ED) ---
  const edCandidates = {
    introdb: isValidEd(idb.outro, duration) ? idb.outro : null,
    aniskip: isValidEd(ask.ed, duration) ? ask.ed : null,
    animeskip: alignedAs && isValidEd(alignedAs.credits, duration) ? alignedAs.credits : null
  };

  let ending = null;
  if (override?.preferAnimeSkipCredits && edCandidates.animeskip) {
    ending = {
      start: edCandidates.animeskip.start,
      end: Math.min(duration, edCandidates.animeskip.end),
      source: 'anime-skip(override)',
      confidence: 0.95
    };
  } else if (edCandidates.introdb && edCandidates.aniskip && closeMatch(edCandidates.introdb, edCandidates.aniskip, 4.5)) {
    ending = {
      start: edCandidates.introdb.start,
      end: Math.min(duration, edCandidates.introdb.end),
      source: 'consensus(introdb+aniskip)',
      confidence: 0.98
    };
  } else if (edCandidates.introdb && edCandidates.animeskip && closeMatch(edCandidates.introdb, edCandidates.animeskip, 6)) {
    ending = {
      start: edCandidates.introdb.start,
      end: Math.min(duration, edCandidates.introdb.end),
      source: 'consensus(introdb+anime-skip)',
      confidence: 0.95
    };
  } else if (edCandidates.aniskip && edCandidates.animeskip && closeMatch(edCandidates.aniskip, edCandidates.animeskip, 8)) {
    ending = {
      start: edCandidates.aniskip.start,
      end: Math.min(duration, edCandidates.aniskip.end),
      source: 'consensus(aniskip+anime-skip)',
      confidence: 0.92
    };
  } else if (edCandidates.introdb) {
    ending = {
      start: edCandidates.introdb.start,
      end: Math.min(duration, edCandidates.introdb.end),
      source: 'introdb',
      confidence: 0.85
    };
  } else if (edCandidates.aniskip) {
    ending = {
      start: edCandidates.aniskip.start,
      end: Math.min(duration, edCandidates.aniskip.end),
      source: 'aniskip',
      confidence: 0.8
    };
  } else if (edCandidates.animeskip) {
    ending = {
      start: edCandidates.animeskip.start,
      end: Math.min(duration, edCandidates.animeskip.end),
      source: 'anime-skip',
      confidence: 0.78
    };
  }

  // --- 4. Post-Credits Scene Protection ---
  let postCredits = null;
  let preview = alignedAs?.preview || null;

  if (ending) {
    const remainingAfterEd = round2(Math.max(0, duration - ending.end));

    // Explicit DB post-credits (IntroDB or Anime-Skip)
    if (idb.postCredits && idb.postCredits.start >= ending.end - 5 && idb.postCredits.end - idb.postCredits.start >= 5) {
      postCredits = {
        start: round2(Math.max(ending.end, idb.postCredits.start)),
        end: round2(Math.min(duration, idb.postCredits.end)),
        explicit: true,
        source: 'introdb'
      };
    } else if (
      alignedAs?.postCredits &&
      alignedAs.postCredits.start >= ending.end - 12 &&
      alignedAs.postCredits.end - alignedAs.postCredits.start >= 5
    ) {
      postCredits = {
        start: round2(Math.max(ending.end, alignedAs.postCredits.start)),
        end: round2(Math.min(duration, alignedAs.postCredits.end)),
        explicit: true,
        source: 'anime-skip'
      };
    } else if (remainingAfterEd >= SANITY.POST_CREDITS_MIN_REMAINING || override?.hasPostCredits) {
      // Heuristic protection: significantly more time remains than a standard 30s preview.
      // Never cut a potential post-credits scene short -> play through to end!
      postCredits = {
        start: ending.end,
        end: null, // Unknown exact preview boundary -> let user watch safely to end
        explicit: false,
        remaining: remainingAfterEd,
        source: 'duration-protection'
      };
    }
  }

  // --- 5. Fuse Start Recap ---
  // Season 1 Episode 1 of any series cannot have a "recap of previous episode"
  // (protects iconic series cold opens like MHA S1E1 against erroneous community recap submissions)
  const isSeriesPremiere = descriptor?.season === 1 && descriptor?.episode === 1;
  const recapIdb = isSeriesPremiere ? null : isValidRecap(idb.recap, opening, duration);
  const recapAs = isSeriesPremiere ? null : alignedAs ? isValidRecap(alignedAs.recap, opening, duration) : null;
  const recapAsk = isSeriesPremiere ? null : isValidRecap(ask.recap, opening, duration);

  let recap = null;
  if (recapIdb) {
    recap = { start: recapIdb.start, end: recapIdb.end, source: 'introdb', confidence: 0.92 };
  } else if (recapAs) {
    recap = { start: recapAs.start, end: recapAs.end, source: 'anime-skip', confidence: 0.88 };
  } else if (recapAsk) {
    recap = { start: recapAsk.start, end: recapAsk.end, source: 'aniskip', confidence: 0.82 };
  }

  // Check if Recap flows directly into Opening (can be skipped in 1 seamless jump!)
  if (recap && opening && opening.start >= recap.end && opening.start - recap.end <= SANITY.RECAP_OP_MERGE_GAP) {
    recap.mergesIntoOp = true;
  } else if (recap) {
    recap.mergesIntoOp = false;
  }

  // Optional per-season manual offset calibration (0 by default -> exact original timestamps)
  const manualOffset = Number.isFinite(seasonOffsetSec) && seasonOffsetSec !== 0 ? round2(seasonOffsetSec) : 0;
  const applyOff = (seg) => {
    if (!seg || manualOffset === 0) return seg;
    const s = Math.max(0, Math.min(duration, round2(seg.start + manualOffset)));
    const e = seg.end == null ? null : Math.max(s, Math.min(duration, round2(seg.end + manualOffset)));
    return { ...seg, start: s, end: e };
  };

  const intermissions = (alignedAs?.intermissions || []).map((seg) => applyOff(seg));

  return {
    duration: round2(duration),
    recap: applyOff(recap),
    opening: applyOff(opening),
    intermissions,
    ending: applyOff(ending),
    postCredits: applyOff(postCredits),
    preview: preview ? applyOff({ start: preview.start, end: preview.end, source: preview.source }) : null,
    meta: {
      anchorDelta,
      brandingOffset: asTimeline?.brandingOffset || 0,
      seasonOffsetSec: manualOffset,
      sourcesPresent: [
        introDb ? 'introdb' : null,
        aniSkip ? 'aniskip' : null,
        asTimeline ? 'anime-skip' : null
      ].filter(Boolean)
    }
  };
}
