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

function isValidRecap(seg, op, duration, maxStart = SANITY.RECAP_MAX_START) {
  if (!seg || !isFiniteSeg(seg.start, seg.end)) return false;
  if (seg.start > maxStart) return false;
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
 * explicit OR implicit streaming-service branding offset when local video lacks branding.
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

  // Detect explicit leading Branding (0..8.6s) OR implicit leading gap (first chapter starts at 4..16s, e.g. MHA S2E11)
  let brandingOffset = 0;
  const first = rawChapters[0];
  if (first) {
    const isExplicitBranding =
      first.type === 'Branding' && first.start <= 1.5 && first.end >= 3 && first.end <= 16;
    const candidateOffset = isExplicitBranding
      ? first.end
      : first.start >= 4 && first.start <= 16
        ? first.start
        : 0;

    if (candidateOffset > 0) {
      const diffRaw = Math.abs(baseDuration - actualDuration);
      const diffShifted = Math.abs((baseDuration - candidateOffset) - actualDuration);
      // Les lecteurs n'ont pas le logo de 8,6 s de Crunchyroll, on le retire de la fiche. Sauf si elle dure déjà
      // autant que l'épisode (MHA S6E3 à E5) : ses horaires sont alors ceux du lecteur.
      if (isExplicitBranding && diffRaw >= 3 && (diffShifted <= diffRaw || actualDuration <= baseDuration + 25)) {
        brandingOffset = candidateOffset;
      } else if (!isExplicitBranding && diffShifted + 1.5 < diffRaw) {
        brandingOffset = candidateOffset;
      }
    }
  }

  const adjustedDuration = baseDuration - brandingOffset;
  const durationDiff = Math.abs(adjustedDuration - actualDuration);

  const chapters = rawChapters
    .map((c) => ({
      type: c.type,
      start: Math.max(0, round2(c.start - brandingOffset)),
      end: Math.max(0, round2(c.end - brandingOffset))
    }))
    .filter((c) => c.end > c.start);

  // « Mixed Intro / Credits » : le générique défile par-dessus une vraie scène, qu'il ne faut pas passer
  const introIdx = chapters.findIndex((c) => /intro/i.test(c.type) && !/^mixed/i.test(c.type));
  const introChap = introIdx >= 0 ? chapters[introIdx] : null;
  const isCredits = (c) => /credits/i.test(c.type) && c.start >= actualDuration * SANITY.ED_MIN_START_RATIO;
  let creditsIndex = chapters.findIndex((c) => isCredits(c) && !/^mixed/i.test(c.type));
  if (creditsIndex < 0) creditsIndex = chapters.findIndex(isCredits);
  const creditsChap = creditsIndex >= 0 ? chapters[creditsIndex] : null;
  const mixed = chapters.filter((c) => /^mixed (intro|credits)/i.test(c.type));

  // Leading recap (before intro or near start)
  const recapChap = chapters.find(
    (c) =>
      c.type === 'Recap' &&
      c.start <= SANITY.RECAP_MAX_START &&
      (!introChap || c.start < introChap.start)
  );

  // Post-opening Recap chain: Intro -> Recap [-> Title Card (<=10s) -> Recap] -> Canon!
  // Handles MHA episodes like S2E9 (Recap 1:57..2:45 -> Title Card 2:45..2:49 -> Recap 2:49..3:05 -> Canon 3:05)
  let postOpRecap = null;
  if (introChap && introIdx >= 0) {
    let cursorEnd = null;
    let sawRecap = false;
    let includesTitleCard = false;

    for (let i = introIdx + 1; i < Math.min(chapters.length, introIdx + 6); i++) {
      const ch = chapters[i];
      if (ch.type === 'Recap') {
        // Must follow immediately after Intro or previous Recap/Title Card
        const prevEnd = cursorEnd ?? introChap.end;
        if (ch.start - prevEnd > 4) break;
        sawRecap = true;
        cursorEnd = ch.end;
      } else if (ch.type === 'Title Card' && ch.end - ch.start <= 10) {
        // Include a short Title Card only if we already saw a post-OP Recap or the very next chapter is a Recap
        const nextCh = chapters[i + 1];
        const prevEnd = cursorEnd ?? introChap.end;
        if ((sawRecap || (nextCh && nextCh.type === 'Recap')) && ch.start - prevEnd <= 4) {
          includesTitleCard = true;
          cursorEnd = ch.end;
        } else {
          break;
        }
      } else {
        break;
      }
    }

    if (sawRecap && cursorEnd && cursorEnd - introChap.end >= 6 && cursorEnd - introChap.end <= 240) {
      postOpRecap = {
        start: introChap.end,
        end: round2(cursorEnd),
        includesTitleCard,
        source: 'anime-skip'
      };
    }
  }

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
  // Also merges any immediately following post-interlude Recap chapter (Transition -> Recap -> Canon)
  const intermissions = [];
  for (let i = 0; i < chapters.length; i++) {
    const c = chapters[i];
    if (
      /^Transition$/i.test(c.type) &&
      c.end - c.start >= 3 &&
      c.end - c.start <= 20 &&
      c.start >= actualDuration * 0.18 &&
      c.end <= actualDuration * 0.85
    ) {
      const next = chapters[i + 1];
      let recapEnd = null;
      if (
        next &&
        next.type === 'Recap' &&
        next.start - c.end <= 3 &&
        next.end - next.start >= 2 &&
        next.end - next.start <= 60
      ) {
        recapEnd = next.end;
      }
      intermissions.push({
        start: c.start,
        end: c.end,
        // Fiche d'un autre montage : le logo y est ailleurs (Hunter x Hunter E3, une minute de plus, 9 s d'histoire sautées).
        // Jusqu'à 15 s, c'est la carte de fin de Crunchyroll : rien ne bouge avant
        ...(durationDiff > 15 ? { otherCut: true } : {}),
        ...(recapEnd != null ? { recapEnd } : {}),
        source: 'anime-skip'
      });
    }
  }

  // Detect mid-episode Canon->Canon split points (often the end of an untagged eyecatch in Anime-Skip, e.g. MHA S2E11/S2E13)
  const candidateMidSplits = [];
  if (intermissions.length === 0) {
    for (let i = 1; i < chapters.length; i++) {
      const prev = chapters[i - 1];
      const curr = chapters[i];
      if (
        /^Canon$/i.test(prev.type) &&
        /^Canon$/i.test(curr.type) &&
        curr.start >= actualDuration * 0.28 &&
        curr.start <= actualDuration * 0.75
      ) {
        candidateMidSplits.push(curr.start);
      }
    }
  }

  // Rich chapter-complete timeline: >= 5 chapters with Intro + Credits aligned with real video
  // (<= 15s total diff handles Crunchyroll's 10s trailing sponsor/outro card after Preview!)
  const validIntroInTimeline = Boolean(introChap && isValidOp(introChap, actualDuration));
  const isRichVerified = Boolean(
    chapters.length >= 5 &&
    validIntroInTimeline &&
    creditsChap &&
    durationDiff <= 15 &&
    creditsChap.end <= actualDuration + 4
  );

  return {
    brandingOffset,
    baseDuration,
    adjustedDuration,
    durationDiff,
    isRichVerified,
    chapters,
    candidateMidSplits,
    mixed,
    intro: introChap
      ? {
          start: introChap.start,
          end: introChap.end,
          source: 'anime-skip',
          epLen: adjustedDuration,
          isNewTheme: /^New\s/i.test(introChap.type)
        }
      : null,
    recap: recapChap ? { start: recapChap.start, end: recapChap.end, source: 'anime-skip' } : null,
    postOpRecap,
    intermissions,
    credits: creditsChap
      ? {
          start: creditsChap.start,
          end: creditsChap.end,
          source: 'anime-skip',
          epLen: adjustedDuration,
          isNewTheme: /^New\s/i.test(creditsChap.type)
        }
      : null,
    postCredits: postCreditsChap ? { start: postCreditsChap.start, end: postCreditsChap.end, source: 'anime-skip', explicit: true } : null,
    preview: previewChap ? { start: previewChap.start, end: previewChap.end, source: 'anime-skip' } : null
  };
}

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
    if (r.skipType === 'op' && !out.op) {
      out.op = seg;
    } else if (r.skipType === 'ed' && !out.ed) {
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
  const e = seg.end == null ? null : Math.max(s, Math.min(duration, round2(seg.end + delta)));
  const out = { ...seg, start: s, end: e };
  if (seg.recapEnd != null) {
    out.recapEnd = Math.max(e ?? s, Math.min(duration, round2(seg.recapEnd + delta)));
  }
  return out;
}

/**
 * Multi-source deterministic timestamp fusion with:
 * - Rich duration-verified Anime-Skip chapter timeline priority (avoids IntroDB/AniSkip duplicated shift errors on MHA S2!)
 * - Sub-second IntroDB refinement when IntroDB agrees with Anime-Skip
 * - Post-opening Recap chain detection (Intro -> Recap [-> Title Card -> Recap] -> Canon)
 * - Mid-episode Intermission ("Transition") detection
 * - Post-credits scene protection (explicit + remaining-time heuristic)
 * - Seamless Start Recap + OP + Post-OP Recap merge
 */
// IntroDB a été rempli en partie avec les données d'AniSkip : au centième près, c'est une copie, pas un deuxième avis.
// Seule, cette source se trompe d'opening une fois sur cinq (75 épisodes comparés à des fiches découpées à la main).
function agreement(a, b) {
  const copied = Math.abs(a.start - b.start) < 0.02 && Math.abs(a.end - b.end) < 0.02;
  return copied
    ? { source: 'aniskip, recopié par introdb', confidence: 0.85, copied: true }
    : { source: 'consensus(introdb+aniskip)', confidence: 0.96 };
}

export function fuseTimestamps({
  introDb = null,
  aniSkip = null,
  animeSkipEpisode = null,
  actualDuration = null,
  descriptor = null,
  seasonOffsetSec = 0,
  audioVerified = null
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
  // Note: IntroDB often mirrors AniSkip, so IntroDB===AniSkip is NOT independent consensus when a
  // hand-segmented, duration-verified Anime-Skip chapter timeline (e.g. MHA S2E2/S2E9/S2E11) disagrees!
  let opening = null;
  if (opCandidates.animeskip && asTimeline.isRichVerified) {
    if (opCandidates.introdb && closeMatch(opCandidates.introdb, opCandidates.animeskip, 5)) {
      opening = {
        start: opCandidates.introdb.start,
        end: opCandidates.introdb.end,
        source: 'consensus(introdb+anime-skip)',
        confidence: 0.99
      };
    } else if (opCandidates.aniskip && closeMatch(opCandidates.aniskip, opCandidates.animeskip, 5)) {
      opening = {
        start: opCandidates.aniskip.start,
        end: opCandidates.aniskip.end,
        source: 'consensus(aniskip+anime-skip)',
        confidence: 0.97
      };
    } else {
      opening = {
        start: opCandidates.animeskip.start,
        end: opCandidates.animeskip.end,
        source: 'anime-skip(verified)',
        confidence: 0.94
      };
    }
  } else if (opCandidates.introdb && opCandidates.aniskip && closeMatch(opCandidates.introdb, opCandidates.aniskip, 4.5)) {
    opening = {
      start: opCandidates.introdb.start,
      end: opCandidates.introdb.end,
      ...agreement(opCandidates.introdb, opCandidates.aniskip)
    };
  } else if (opCandidates.introdb && opCandidates.animeskip && closeMatch(opCandidates.introdb, opCandidates.animeskip, 6)) {
    opening = {
      start: opCandidates.introdb.start,
      end: opCandidates.introdb.end,
      source: 'consensus(introdb+anime-skip)',
      confidence: 0.95
    };
  } else if (opCandidates.aniskip && opCandidates.animeskip && closeMatch(opCandidates.aniskip, opCandidates.animeskip, 16)) {
    const aniskipLenDiff = opCandidates.aniskip.epLen ? Math.abs(opCandidates.aniskip.epLen - duration) : 99;
    const asLenDiff = opCandidates.animeskip.epLen ? Math.abs(opCandidates.animeskip.epLen - duration) : 99;
    const picked = asLenDiff + 2 < aniskipLenDiff ? opCandidates.animeskip : opCandidates.aniskip;
    opening = {
      start: picked.start,
      end: picked.end,
      source: `consensus(${picked.source})`,
      confidence: 0.92
    };
  } else if (opCandidates.introdb && opCandidates.aniskip) {
    // Sources disagree (>4.5s) without a verified Anime-Skip timeline:
    // If IntroDB only has a single unverified submission and AniSkip's recorded episodeLength
    // matches this stream's actual duration (<= 3s), prefer AniSkip as initial prior
    // (the offline audio tie-breaker will still verify both candidates mathematically).
    const askMatchesDur =
      Number.isFinite(actualDuration) &&
      Number.isFinite(opCandidates.aniskip.epLen) &&
      Math.abs(opCandidates.aniskip.epLen - actualDuration) <= 3.0;
    if ((opCandidates.introdb.submissions || 1) <= 1 && askMatchesDur) {
      opening = {
        start: opCandidates.aniskip.start,
        end: opCandidates.aniskip.end,
        source: 'aniskip(len-match)',
        confidence: 0.82
      };
    } else {
      opening = {
        start: opCandidates.introdb.start,
        end: opCandidates.introdb.end,
        source: 'introdb',
        confidence: 0.85
      };
    }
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

  if (opening && asTimeline?.intro?.isNewTheme) {
    opening.isNewTheme = true;
  }

  // --- 2. Anchor-align Anime-Skip timeline using verified Opening ---
  let anchorDelta = 0;
  if (opening && asTimeline?.intro) {
    const rawDelta = opening.start - asTimeline.intro.start;
    if (Math.abs(rawDelta) <= 15) {
      anchorDelta = round2(rawDelta);
    }
    // Un début d'opening saisi à la main peut être faux de 2 ou 3 s : s'il contredit l'ending, on garde le plus petit recalage
    const outro = [idb.outro, ask.ed].find((seg) => isValidEd(seg, duration));
    if (outro && asTimeline.credits) {
      const edDelta = outro.start - asTimeline.credits.start;
      if (Math.abs(edDelta - rawDelta) > 1 && Math.abs(edDelta) < Math.abs(rawDelta)) anchorDelta = round2(edDelta);
    }
  }
  // L'opening entendu donne le vrai calage de toute la fiche (eyecatch, résumé, aperçu), si elle lui donne la même longueur
  const heardOp = audioVerified?.op?.official ? audioVerified.op : null;
  if (heardOp && asTimeline?.intro) {
    const atStart = heardOp.start - asTimeline.intro.start;
    const atEnd = heardOp.end - asTimeline.intro.end;
    if (Math.abs(atStart - atEnd) < 1.5 && Math.abs(atStart) <= 15) anchorDelta = round2((atStart + atEnd) / 2);
  }
  const alignedAs = asTimeline
    ? {
        recap: shiftSeg(asTimeline.recap, anchorDelta, duration),
        postOpRecap: shiftSeg(asTimeline.postOpRecap, anchorDelta, duration),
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
  } else if (edCandidates.animeskip && asTimeline?.isRichVerified) {
    if (edCandidates.introdb && closeMatch(edCandidates.introdb, edCandidates.animeskip, 5)) {
      ending = {
        start: edCandidates.introdb.start,
        end: Math.min(duration, edCandidates.introdb.end),
        source: 'consensus(introdb+anime-skip)',
        confidence: 0.99
      };
    } else {
      ending = {
        start: edCandidates.animeskip.start,
        end: Math.min(duration, edCandidates.animeskip.end),
        source: 'anime-skip(verified)',
        confidence: 0.94
      };
    }
  } else if (edCandidates.introdb && edCandidates.aniskip && closeMatch(edCandidates.introdb, edCandidates.aniskip, 4.5)) {
    ending = {
      start: edCandidates.introdb.start,
      end: Math.min(duration, edCandidates.introdb.end),
      ...agreement(edCandidates.introdb, edCandidates.aniskip)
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
  } else if (edCandidates.introdb && edCandidates.aniskip) {
    const askMatchesDur =
      Number.isFinite(actualDuration) &&
      Number.isFinite(edCandidates.aniskip.epLen) &&
      Math.abs(edCandidates.aniskip.epLen - actualDuration) <= 3.0;
    if ((edCandidates.introdb.submissions || 1) <= 1 && askMatchesDur) {
      ending = {
        start: edCandidates.aniskip.start,
        end: Math.min(duration, edCandidates.aniskip.end),
        source: 'aniskip(len-match)',
        confidence: 0.82
      };
    } else {
      ending = {
        start: edCandidates.introdb.start,
        end: Math.min(duration, edCandidates.introdb.end),
        source: 'introdb',
        confidence: 0.85
      };
    }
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

  // Une fiche découpée à la main dit que ce générique défile par-dessus une scène : jamais passé d'office
  for (const s of [opening, ending]) if (s && asTimeline?.mixed.some((m) => m.start < s.end - 5 && s.start < m.end - 5)) s.overStory = true;

  if (ending && asTimeline?.credits?.isNewTheme) {
    ending.isNewTheme = true;
  }

  // --- 4. Post-Credits Scene Protection & Next-Episode Preview ---
  let postCredits = null;
  let preview = alignedAs?.preview || null;

  if (ending) {
    const remainingAfterEd = round2(Math.max(0, duration - ending.end));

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
      postCredits = {
        start: ending.end,
        end: null,
        explicit: false,
        remaining: remainingAfterEd,
        source: 'duration-protection'
      };
    }

    // If DB omitted the "Preview" ("Prochain épisode") chapter on a curated series with a known
    // standard preview length (e.g. MHA S2E13 = 30s), estimate preview start so users never sit through
    // the spoiler preview — never guessed on uncurated shows to protect full-length post-credits!
    if (
      postCredits &&
      !preview &&
      descriptor?.curated &&
      Number.isFinite(descriptor?.standardPreviewLength) &&
      descriptor.standardPreviewLength >= 10
    ) {
      const estStart = round2(duration - descriptor.standardPreviewLength);
      if (estStart > postCredits.start + 10 && estStart < duration - 5) {
        preview = {
          start: estStart,
          end: round2(duration),
          source: 'estimated-preview',
          estimated: true
        };
      }
    }
  }

  // --- 5. Fuse Start Recap & Post-Opening Recap ---
  const isSeriesPremiere = descriptor?.season === 1 && descriptor?.episode === 1;
  const recapIdb = isSeriesPremiere ? null : isValidRecap(idb.recap, opening, duration, SANITY.RECAP_MAX_START);
  const recapAs = isSeriesPremiere
    ? null
    : alignedAs
      ? isValidRecap(alignedAs.recap, opening, duration, asTimeline?.isRichVerified ? 45 : SANITY.RECAP_MAX_START)
      : null;
  const recapAsk = isSeriesPremiere ? null : isValidRecap(ask.recap, opening, duration, SANITY.RECAP_MAX_START);

  let recap = null;
  if (recapAs && asTimeline?.isRichVerified) {
    recap = { start: recapAs.start <= 2.5 ? 0 : recapAs.start, end: recapAs.end, source: 'anime-skip', confidence: 0.94 };
  } else if (recapIdb) {
    recap = { start: recapIdb.start <= 2.5 ? 0 : recapIdb.start, end: recapIdb.end, source: 'introdb', confidence: 0.92 };
  } else if (recapAs) {
    recap = { start: recapAs.start <= 2.5 ? 0 : recapAs.start, end: recapAs.end, source: 'anime-skip', confidence: 0.88 };
  } else if (recapAsk) {
    recap = { start: recapAsk.start <= 2.5 ? 0 : recapAsk.start, end: recapAsk.end, source: 'aniskip', confidence: 0.82 };
  }

  if (recap && opening && opening.start >= recap.end && opening.start - recap.end <= SANITY.RECAP_OP_MERGE_GAP) {
    recap.mergesIntoOp = true;
  } else if (recap) {
    recap.mergesIntoOp = false;
  }

  // Post-opening recap (only if aligned close to chosen opening.end)
  let postOpRecap = null;
  if (!isSeriesPremiere && opening && alignedAs?.postOpRecap) {
    const p = alignedAs.postOpRecap;
    if (Math.abs(p.start - opening.end) <= 6 && p.end > opening.end + 5 && p.end < duration * 0.45) {
      postOpRecap = {
        start: round2(Math.max(opening.end, p.start)),
        end: p.end,
        includesTitleCard: Boolean(p.includesTitleCard),
        source: 'anime-skip'
      };
    }
  }

  const manualOffset = Number.isFinite(seasonOffsetSec) && seasonOffsetSec !== 0 ? round2(seasonOffsetSec) : 0;
  const applyOff = (seg) => {
    if (!seg || manualOffset === 0) return seg;
    const s = Math.max(0, Math.min(duration, round2(seg.start + manualOffset)));
    const e = seg.end == null ? null : Math.max(s, Math.min(duration, round2(seg.end + manualOffset)));
    const out = { ...seg, start: s, end: e };
    if (seg.recapEnd != null) {
      out.recapEnd = Math.max(e ?? s, Math.min(duration, round2(seg.recapEnd + manualOffset)));
    }
    return out;
  };

  const baseIntermissions =
    alignedAs?.intermissions?.length > 0
      ? alignedAs.intermissions
      : Array.isArray(override?.intermissions)
        ? override.intermissions.map((seg) => ({ ...seg, source: 'override' }))
        : [];
  const intermissions = baseIntermissions.map((seg) => applyOff(seg));

  const candidateMidSplits =
    intermissions.length === 0 && Array.isArray(asTimeline?.candidateMidSplits)
      ? asTimeline.candidateMidSplits.map((t) =>
          Math.max(0, Math.min(duration, round2(t + anchorDelta + manualOffset)))
        )
      : [];

  // Expose conflicting OP/ED candidates when sources disagree (>6s) and no rich verified Anime-Skip consensus settled it,
  // allowing the offline audio engine to tie-break mathematically using the locally saved season theme!
  const opConflictCandidates =
    !asTimeline?.isRichVerified &&
    opCandidates.introdb &&
    opCandidates.aniskip &&
    !closeMatch(opCandidates.introdb, opCandidates.aniskip, 6)
      ? [
          applyOff({ start: opCandidates.introdb.start, end: opCandidates.introdb.end, source: 'introdb' }),
          applyOff({ start: opCandidates.aniskip.start, end: opCandidates.aniskip.end, source: 'aniskip' })
        ]
      : [];

  const edConflictCandidates =
    !asTimeline?.isRichVerified &&
    edCandidates.introdb &&
    edCandidates.aniskip &&
    !closeMatch(edCandidates.introdb, edCandidates.aniskip, 6)
      ? [
          applyOff({ start: edCandidates.introdb.start, end: Math.min(duration, edCandidates.introdb.end), source: 'introdb' }),
          applyOff({ start: edCandidates.aniskip.start, end: Math.min(duration, edCandidates.aniskip.end), source: 'aniskip' })
        ]
      : [];

  const finalRecap = applyOff(recap);
  let finalOpening = applyOff(opening);
  const finalPostOpRecap = applyOff(postOpRecap);
  let finalIntermissions = intermissions;
  let finalEnding = applyOff(ending);
  const finalPostCredits = applyOff(postCredits);
  let finalPreview = preview
    ? applyOff({
        start: preview.start,
        end: preview.end,
        source: preview.source,
        ...(preview.estimated ? { estimated: true } : {})
      })
    : null;
  let finalOpConflicts = opConflictCandidates;
  let finalEdConflicts = edConflictCandidates;

  // Honor persisted audio-verified timestamps (already aligned to real stream timeline)
  if (audioVerified && typeof audioVerified === 'object') {
    // La musique officielle l'emporte sur tout. Très loin d'une fiche découpée à la main, il lui faut 20 s reconnues
    // ou l'accord d'une autre base (Solo Leveling E4 : la fiche avait 27 s de retard).
    const better = (heard, base, others) => {
      if (!heard.official) return !(base?.confidence >= 0.95);
      const far = asTimeline?.isRichVerified && base && Math.abs(heard.start - base.start) > 12;
      return !far || heard.heard >= 20 || others.some((s) => s && Math.abs(s.start - heard.start) <= 6);
    };
    if (audioVerified.op && better(audioVerified.op, finalOpening, [opCandidates.introdb, opCandidates.aniskip]) && isValidOp(audioVerified.op, duration)) {
      finalOpening = {
        start: round2(audioVerified.op.start),
        end: round2(audioVerified.op.end),
        source: audioVerified.op.source || 'audio',
        confidence: Number(audioVerified.op.confidence) || 0.96,
        ...(audioVerified.op.official ? { official: audioVerified.op.official } : {})
      };
      finalOpConflicts = [];
    }
    if (audioVerified.ed && better(audioVerified.ed, finalEnding, [edCandidates.introdb, edCandidates.aniskip]) && isValidEd(audioVerified.ed, duration)) {
      finalEnding = {
        start: round2(audioVerified.ed.start),
        end: Math.min(duration, round2(audioVerified.ed.end)),
        source: audioVerified.ed.source || 'audio',
        confidence: Number(audioVerified.ed.confidence) || 0.96,
        ...(audioVerified.ed.official ? { official: audioVerified.ed.official } : {})
      };
      finalEdConflicts = [];
    }
    if (
      audioVerified.intermission &&
      finalIntermissions.length === 0 &&
      isFiniteSeg(audioVerified.intermission.start, audioVerified.intermission.end)
    ) {
      finalIntermissions = [
        {
          start: round2(audioVerified.intermission.start),
          end: round2(audioVerified.intermission.end),
          source: audioVerified.intermission.source || 'audio'
        }
      ];
    }
    if (
      audioVerified.preview &&
      (!finalPreview || finalPreview.estimated) &&
      isFiniteSeg(audioVerified.preview.start, audioVerified.preview.end)
    ) {
      finalPreview = {
        start: round2(audioVerified.preview.start),
        end: round2(audioVerified.preview.end),
        source: audioVerified.preview.source || 'audio',
        estimated: false
      };
    }
  }

  return {
    duration: round2(duration),
    recap: finalRecap,
    opening: finalOpening,
    postOpRecap: finalPostOpRecap,
    intermissions: finalIntermissions,
    ending: finalEnding,
    postCredits: finalPostCredits,
    preview: finalPreview,
    meta: {
      anchorDelta,
      brandingOffset: asTimeline?.brandingOffset || 0,
      seasonOffsetSec: manualOffset,
      animeSkipVerified: Boolean(asTimeline?.isRichVerified),
      candidateMidSplits,
      opConflictCandidates: finalOpConflicts,
      edConflictCandidates: finalEdConflicts,
      // Débuts donnés par IntroDB et AniSkip : un deuxième avis pour ce que l'oreille reconnaît
      baseStarts: {
        op: [opCandidates.introdb, opCandidates.aniskip].filter(Boolean).map((s) => round2(s.start)),
        ed: [edCandidates.introdb, edCandidates.aniskip].filter(Boolean).map((s) => round2(s.start))
      },
      sourcesPresent: [
        introDb ? 'introdb' : null,
        aniSkip ? 'aniskip' : null,
        asTimeline ? 'anime-skip' : null
      ].filter(Boolean)
    }
  };
}
