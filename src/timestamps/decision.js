// Arbitrage entre l'analyse de l'épisode (son + images) et les bases en ligne.
// Règle : mieux vaut un passage oublié qu'une scène coupée.
import { analyzeEpisode } from './episode-analysis.js';
import { coversEpisode } from './themes.js';

const round2 = (n) => Math.round(n * 100) / 100;
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const median = (l) => [...l].sort((a, b) => a - b)[(l.length - 1) >> 1];
const seg = (s, source, confidence) => ({ start: round2(s.start), end: round2(s.end), source, confidence });

// Une fiche de base est crue si ses repères tombent sur ceux qu'on a mesurés ; elle est alors recalée dessus.
function checkBase(found, base) {
  const gaps = [];
  let wrong = 0;
  const compare = (mine, theirs) => {
    if (!mine || !theirs) return;
    const gap = mine.start - theirs.start;
    if (Math.abs(gap) <= 6) gaps.push(gap);
    else wrong++;
  };
  compare(found.op, base.opening);
  // La fin de l'ending est plus sûre que son début (certains commencent sous la dernière scène)
  compare(found.ed && { start: found.ed.end }, base.ending && { start: base.ending.end });
  compare(found.eyecatch, base.intermissions?.[0]);
  return { valid: gaps.length > 0 && gaps.length > wrong, contradicted: wrong > 0 && wrong >= gaps.length, shift: gaps.length ? median(gaps) : 0, gaps: gaps.length };
}

const moved = (s, d) => (s ? { ...s, start: s.start + d, end: s.end == null ? null : s.end + d, ...(s.recapEnd ? { recapEnd: s.recapEnd + d } : {}) } : null);

export function decide({ found, base: told, duration }) {
  const solid = (s) => (s?.overStory ? null : s);
  const base = { ...told, opening: solid(told.opening), ending: solid(told.ending) };
  const journal = [];
  const say = (what, choice, why) => journal.push({ what, ...(choice ? { from: round2(choice.start), to: round2(choice.end ?? duration) } : {}), why });
  const check = checkBase(found, base);
  const b = (s) => (check.valid ? moved(s, check.shift) : null);

  const theme = (kind, mine, theirs) => {
    if (mine?.overStory) {
      const c = { ...seg(mine, 'ecoute', 0.9), overStory: true };
      say(kind, c, 'musique officielle, mais sur d’autres images que les voisins : pas sauté d’office');
      return c;
    }
    // Même air qu'un voisin, sur d'autres images : la musique d'une scène, ou un générique qui défile dessus
    if (mine && !mine.theme && mine.pictured < 0.25) {
      const c = { ...seg(mine, 'ecoute', 0.9), overStory: true };
      say(kind, c, 'même air qu’un voisin, pas les mêmes images : pas sauté d’office');
      return c;
    }
    if (mine) {
      const agrees = theirs && (near(mine.start, theirs.start, 6) || near(mine.end, theirs.end, 4));
      const sure = mine.theme || mine.votes >= 2 || agrees || mine.pictured >= 0.8;
      if (sure || (mine.ber < 0.2 && mine.end - mine.start >= 60)) {
        // Même fin mais début plus tôt dans une fiche confirmée : l'écoute n'a pris le générique qu'en route
        const longer = !mine.theme && check.valid && theirs && near(mine.end, theirs.end + check.shift, 4) && theirs.start + check.shift < mine.start - 3 && theirs.end - theirs.start <= 100;
        const c = seg(longer ? { start: theirs.start + check.shift, end: mine.end } : mine, 'ecoute', mine.theme || (mine.votes >= 2 && agrees) ? 0.99 : sure ? 0.97 : 0.9);
        say(kind, c, `${mine.theme ? 'musique officielle, ' : ''}${mine.votes} voix${theirs ? (agrees ? ', base d’accord' : ', base contredite') : ''}`);
        return c;
      }
    }
    if (theirs) {
      const strong = (theirs.confidence || 0) >= 0.94;
      if (check.valid || (strong && !check.contradicted)) {
        const c = { ...seg(check.valid ? moved(theirs, check.shift) : theirs, theirs.source, theirs.confidence) };
        say(kind, c, `base seule (${theirs.source})`);
        return c;
      }
      say(kind, null, `base douteuse écartée (${theirs.source}, ${round2(theirs.start)})`);
    }
    return null;
  };

  const opening = theme('opening', found.op, base.opening);
  const ending = theme('ending', found.ed, base.ending);

  // Résumé du début
  let recap = null;
  // Les morceaux prouvés disent aussi où est le résumé : entre eux, le bouton
  const around = (zone) => {
    const [seen, proven] = [found.recaps?.[zone], found.repeats?.[zone]];
    if (!proven?.length) return seen;
    return { seen: 0, ...seen, start: Math.min(seen?.start ?? Infinity, proven[0].start), end: Math.max(seen?.end ?? 0, proven.at(-1).end) };
  };
  const seenStart = around('start');
  const baseStart = b(base.recap);
  if (baseStart && (!opening || baseStart.start < opening.start)) {
    const end = opening ? Math.min(baseStart.end, opening.start) : baseStart.end;
    recap = seg({ start: Math.max(0, baseStart.start < 3 ? 0 : baseStart.start), end: Math.max(end, seenStart?.end || 0) }, 'base', 0.94);
    say('résumé', recap, `base confirmée${seenStart ? ` et ${seenStart.seen} s d'images déjà vues` : ''}`);
  } else if (seenStart) {
    recap = seg(seenStart, 'images', 0.93);
    say('résumé', recap, `${seenStart.seen} s d'images déjà vues`);
  }
  if (recap && opening && opening.start - recap.end <= 6) recap.end = Math.max(recap.end, opening.start);
  if (recap && recap.end - recap.start < 6) recap = null;
  if (recap) recap.mergesIntoOp = Boolean(opening && opening.start - recap.end <= 3.5 && opening.start >= recap.end - 0.5);

  // La présentation du monde, redite sur d'autres images plus loin que le résumé (5x01) : proposée, jamais sautée d'office
  const narration = found.narration && !(recap && found.narration.start < recap.end) ? seg(found.narration, 'phrases', 0.9) : null;
  if (narration) say('narration', narration, `${found.narration.phrases} phrases déjà dites avant un opening`);

  // Résumé juste après l'opening
  let postOpRecap = null;
  if (opening) {
    const seenAfter = around('afterOp');
    const baseAfter = b(base.postOpRecap);
    const ends = [seenAfter?.end, baseAfter && near(baseAfter.start, opening.end, 6) ? baseAfter.end : null].filter(Boolean);
    if (ends.length && Math.max(...ends) - opening.end >= 6) {
      postOpRecap = { start: opening.end, end: round2(Math.max(...ends)), source: seenAfter ? 'images' : 'base', includesTitleCard: true };
      say('résumé après opening', postOpRecap, `${seenAfter ? `${seenAfter.seen} s d'images déjà vues` : ''}${ends.length > 1 ? ', ' : ''}${baseAfter ? 'base confirmée' : ''}`);
    }
  }

  // Eyecatch, et la scène rejouée derrière. Les fiches se trompent d'au moins une seconde sur près de la moitié des
  // eyecatchs : elles ne servent que si les images n'ont rien donné, ou pour départager une voix seule.
  const intermissions = [];
  const baseMid = b(base.intermissions?.[0]);
  const card = found.eyecatch;
  if (card && (card.votes >= 2 || (baseMid && near(card.start, baseMid.start, 8)))) {
    intermissions.push({ ...seg(card, 'ecoute', 0.97), ...(card.sharp ? { sharp: true } : {}) });
    say('eyecatch', card, `${card.votes} voisins, mêmes images et même son${card.sharp ? ', bords à l’image près' : ''}${baseMid ? `, base à ${round2(baseMid.start - card.start)} s` : ''}`);
  } else if (baseMid && !baseMid.otherCut) {
    intermissions.push(seg(baseMid, 'base', 0.94));
    say('eyecatch', baseMid, 'base confirmée');
  } else if (card) say('eyecatch', null, `un seul voisin à ${round2(card.start)} : pas sauté`);
  if (intermissions[0]) {
    const replay = Math.max(found.replay && near(found.replay.start, intermissions[0].end, 3) ? found.replay.end : 0, baseMid?.recapEnd || 0);
    if (replay > intermissions[0].end + 2) {
      intermissions[0].recapEnd = round2(replay);
      say('scène rejouée', { start: intermissions[0].end, end: replay }, found.replay ? 'images d’avant l’eyecatch' : 'base confirmée');
    }
  }

  // Après l'ending : aperçu (on enchaîne) ou scène (on la garde)
  let preview = null;
  let postCredits = null;
  if (ending) {
    const basePreview = b(base.preview);
    const baseScene = base.postCredits?.explicit && base.postCredits.source === 'anime-skip' ? b(base.postCredits) : null;
    const tail = duration - ending.end;
    let from = found.preview ? found.preview.start : basePreview && !basePreview.estimated ? basePreview.start : null;
    // La base décrit une scène là où l'analyse voit déjà l'aperçu : dans le doute, la scène est gardée
    if (from !== null && baseScene && baseScene.end - baseScene.start >= 8 && baseScene.end > from + 8) from = Math.min(duration, baseScene.end);
    if (from !== null && from - ending.end <= 5) {
      preview = { start: round2(ending.end), end: round2(duration), source: found.preview ? found.preview.by : 'base' };
      say('aperçu', preview, found.preview ? `preuve : ${found.preview.by}` : 'base confirmée');
    } else if (from !== null) {
      postCredits = { start: ending.end, end: round2(from), explicit: true, source: 'ecoute' };
      preview = { start: round2(from), end: round2(duration), source: found.preview ? found.preview.by : 'base' };
      say('scène après générique gardée', postCredits, '');
      say('aperçu', preview, found.preview ? `preuve : ${found.preview.by}` : 'base confirmée');
    } else if (tail > 6) {
      postCredits = { start: ending.end, end: null, explicit: false, remaining: round2(tail), source: 'prudence' };
      say('fin gardée', { start: ending.end, end: duration }, 'rien ne prouve que ce soit un aperçu');
    }
  }

  // Morceaux répétés, prouvés par l'image et le son (tests/banc/repetes.mjs) : ep et at disent où est l'original
  const proven = [['start', 'recap'], ['afterOp', 'post-op-recap'], ['replay', 'replay']]
    .flatMap(([zone, kind]) => (found.repeats?.[zone] || []).map((r) => ({ kind, start: r.start, end: r.end, from: r.from, ...(r.proof ? { proof: r.proof } : {}) })));

  // Un générique venu d'une base seule reste jugé comme en direct (passages.js) : ses rivales restent donc visibles
  const rivals = (list) => (list || []).map((s) => (check.valid ? moved(s, check.shift) : s));
  return {
    duration: round2(duration), recap, narration, opening, postOpRecap, intermissions, ending, postCredits, preview, repeats: proven,
    meta: {
      ...(base.meta || {}), analysed: true, baseValid: check.valid, baseShift: round2(check.shift),
      opConflictCandidates: rivals(base.meta?.opConflictCandidates), edConflictCandidates: rivals(base.meta?.edConflictCandidates)
    },
    journal
  };
}

// Banc d'essai : toute une saison, chaque épisode face à ses voisins présents (2 avant, 2 après).
export async function pourLeBanc({ eps, tous, lire, bases, themes: raw, fuseTimestamps }) {
  const list = raw.map((t) => ({ ...t, words: t.words || new Uint32Array(Uint8Array.from(atob(t.mots), (c) => c.charCodeAt(0)).buffer) }));
  const themesOf = (n) => list.filter((t) => coversEpisode(t.episodes, n));
  const cache = new Map();
  const get = (n) => { if (!cache.has(n)) cache.set(n, lire(n)); return cache.get(n); };
  const around = (n) => tous.filter((x) => x !== n && Math.abs(x - n) <= 2).map(get);
  const known = {};
  for (const n of [...new Set(eps.flatMap((e) => [e - 1, e, e + 1]))].filter((x) => tous.includes(x))) {
    const r = analyzeEpisode(get(n), around(n), { themes: themesOf(n) });
    known[n] = { op: r.op, ed: r.ed, eyecatch: r.eyecatch, preview: r.preview };
  }
  const out = {};
  for (const n of eps) {
    const ep = get(n);
    const { brut, d } = bases(n);
    const base = fuseTimestamps({ ...brut, actualDuration: ep.duration, descriptor: d });
    const here = themesOf(n);
    const has = (l, kind) => l.some((t) => t.kind === kind);
    out[n] = decide({ found: analyzeEpisode(ep, around(n), { themes: here, known }), base, duration: ep.duration });
    out[n].meta.absentThemes = ['op', 'ed'].filter((k) => has(list, k) && !has(here, k));
    out[n].oreille = { kinds: [...new Set(here.map((t) => t.kind))], until: ep.duration };
  }
  return out;
}
