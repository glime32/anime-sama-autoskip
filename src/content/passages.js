// Décide quoi sauter, et quand. Aucun accès à la page ni au lecteur : tout se teste dans node.
// - Un saut n'est annoncé qu'une fois la nouvelle position relue ; sinon il est retenté, puis abandonné.
// - S'il recule ou avance lui-même dans un passage, ce passage n'est plus sauté.
// - Un saut ne va jamais plus loin que la fin mesurée du passage.
(() => {
  if (typeof window !== 'undefined') {
    const top = window === window.top ? location.origin : [...(location.ancestorOrigins || [])].pop() || '';
    if (!/anime-sama\.[a-z]+$/.test(top)) return;
  }

  const JOIN = 3.5;
  const LEAD = 0.15;
  // En dessous, le reste du passage ne vaut pas un saut
  const REST = 1.5;
  const RETRY_MS = 1500;
  const GIVE_UP_MS = 15000;
  const TRIES = 3;
  // Un appui sur la flèche droite fait 5 ou 10 s ; plus loin, il a visé un endroit dans la barre
  const HURRY = 15;
  // Une fin donnée par une base et pas mesurée est souvent en retard de 1 à 3 s : on s'arrête avant
  const CAUTION = 1.5;

  // Entre deux morceaux répétés, il y a de la scène neuve : un saut ne passe jamais par-dessus
  const REPEATS = new Set(['recap', 'post-op-recap', 'replay']);

  const NAMES = {
    recap: 'Résumé', opening: 'Opening', 'post-op-recap': 'Résumé', intermission: 'Eyecatch', replay: 'Scène rejouée', ending: 'Ending'
  };

  // IntroDB et AniSkip se recopient, et se trompent parfois d'une minute ensemble. Sans rien pour les confirmer,
  // on propose le bouton au lieu de sauter dans l'histoire.
  // ear : kinds, les musiques connues de la saison ; until, jusqu'où l'épisode a été écouté ; waiting, une base lente peut encore répondre.
  function doubt(kind, seg, ts, { kinds = [], until = 0, waiting = false } = {}) {
    const m = ts.meta || {};
    if (seg.overStory) return 'sur une scène';
    if (seg.source === 'audio' || seg.source === 'ecoute') return null;
    // Épisode écouté en entier à l'avance : une musique connue qu'on n'y a pas trouvée n'y est pas
    if (m.analysed) until = Infinity;
    const [theme, conflict] = kind === 'opening' ? ['op', m.opConflictCandidates] : ['ed', m.edConflictCandidates];
    // Une fiche découpée à la main se trompe rarement, mais elle se trompe (Mushoku Tensei E3, 95 s) : il lui faut
    // l'accord d'une autre base, ou celui de l'oreille
    const checked = m.animeSkipVerified;
    if (checked && m.baseStarts?.[theme]?.some((s) => Math.abs(s - seg.start) <= 6)) return null;
    if (waiting && !checked) return 'attente';
    // La liste officielle dit que cet épisode n'a pas le générique habituel (premier épisode, final…)
    if (m.absentThemes?.includes(theme)) return checked ? null : 'générique spécial';
    // L'oreille connaît cette musique : c'est elle qui dit si elle est là, dès qu'elle a entendu l'endroit
    // (8 s de musique à reconnaître, et une base se trompe souvent de quelques secondes)
    if (kinds.includes(theme) && until > 0) return until >= seg.start + 14 ? 'pas entendu' : 'pas encore entendu';
    if (checked) return null;
    return conflict?.length ? (common(conflict) ? 'partie commune' : 'bases contraires') : null;
  }

  // Deux bases en désaccord sur les bords le sont rarement sur le milieu : comparée aux fiches découpées à la
  // main, leur partie commune tombait dans le vrai générique 18 fois sur 20.
  function common([a, b] = []) {
    if (!a || !b) return null;
    const start = Math.max(a.start, b.start);
    const end = Math.min(a.end, b.end);
    return end - start >= 15 ? { start, end } : null;
  }

  // Les passages d'un épisode, dans l'ordre. mode : auto, button ou off (réglages).
  function buildPassages(ts, settings, ear) {
    if (!ts) return [];
    const measured = Boolean(ts.meta?.analysed);
    const doubts = Object.fromEntries(['opening', 'ending'].map((k) => [k, ts[k] ? doubt(k, ts[k], ts, ear) : null]));
    const shared = (kind) => doubts[kind] === 'partie commune';
    const modeOf = (kind, mode) => (['attente', 'pas encore entendu'].includes(doubts[kind]) ? 'off' : doubts[kind] && !shared(kind) && mode !== 'off' ? 'button' : mode);
    const opening = shared('opening') ? common(ts.meta.opConflictCandidates) : ts.opening;
    const ending = shared('ending') ? common(ts.meta.edConflictCandidates) : ts.ending;
    // Si l'épisode continue après, on y va au lieu de passer au suivant : une base le dit, ou il reste trop de temps
    // pour un simple aperçu (30 s)
    const left = ending ? ts.duration - ending.end : 0;
    const scene = Boolean(ending && settings.protectPostCredits !== false && (ts.postCredits || (shared('ending') && left >= 25) || (ending.source === 'audio' && left >= 40)));
    const out = [];
    const add = (kind, start, end, mode, extra = {}) => {
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 2 || mode === 'off') return;
      out.push({ id: `${kind}:${out.filter((p) => p.kind === kind).length}`, kind, start, end, mode: mode || 'auto', ...extra });
    };
    // Un résumé, une scène rejouée : jamais sauté d'office sans preuve. Les mêmes images portent parfois un autre dialogue, et
    // une base se trompe (3x19, 23/12 : des scènes perdues). Manquer une scène est bien pire que revoir dix secondes.
    const wrong = new Set(ts.meta?.wrong || []);
    const recapMode = (seg, kind) => ((seg.proven && !wrong.has(kind)) || settings.skipRecap === 'off' ? settings.skipRecap : 'button');
    // Morceaux prouvés, même image et même son, dont il a vraiment regardé l'original : eux seuls sont sautés d'office
    const repeats = (kind) => (wrong.has(kind) ? [] : (ts.repeats || []).filter((r) => r.kind === kind && r.seen));
    // why : la règle qui a décidé et ses preuves, pour le journal
    const why = (seg, kind) => [seg.official ? `musique ${seg.official}` : seg.source || 'base', seg.confidence, doubts[kind]].filter(Boolean).join(', ');
    const unproven = (kind) => (ts.repeats?.some((r) => r.kind === kind && !r.seen) ? 'original pas vu' : wrong.has(kind) ? 'défait par lui' : 'pas prouvé');
    const addRepeats = (kind) => repeats(kind).forEach((r) => add(kind, r.start, r.end, settings.skipRecap, {
      lead: 0, why: `répété de l'épisode ${r.from.saison ? `${r.from.saison}x` : ''}${r.from.ep} à ${r.from.at} s, prouvé par ${r.proof || 'image et son'}`
    }));
    for (const kind of REPEATS) addRepeats(kind);
    // Le reste d'un résumé : pas prouvé, donc montré, avec un bouton qui mène d'un coup à la fin du résumé entier
    const addRest = (kind, seg, start, end) => {
      let from = start;
      for (const r of [...repeats(kind), { start: end, end }]) {
        add(kind, from, Math.min(r.start, end), recapMode(seg, kind), { goal: end, why: unproven(kind) });
        from = Math.max(from, r.end);
      }
    };
    if (ts.recap) addRest('recap', ts.recap, ts.recap.start, ts.recap.mergesIntoOp && opening ? opening.start : ts.recap.end);
    if (ts.narration) {
      const { start, end } = ts.narration;
      addRest('recap', ts.narration, start, opening && opening.start - end <= 6 ? opening.start : end);
    }
    if (opening) add('opening', opening.start, opening.end, modeOf('opening', settings.skipOpening), { doubt: doubts.opening, exact: Boolean(opening.official), why: why(opening, 'opening') });
    if (ts.postOpRecap) addRest('post-op-recap', ts.postOpRecap, ts.postOpRecap.start, ts.postOpRecap.end);
    for (const m of ts.intermissions || []) {
      // Bords connus à l'image près, mais dans une autre copie de l'épisode, parfois décalée d'une image : on part deux
      // images avant le carton et on arrive une image après
      add('intermission', m.start, m.end + (m.sharp ? 0.04 : 0), (wrong.has('intermission') || (m.otherCut && m.source === 'anime-skip')) && settings.skipIntermission === 'auto' ? 'button' : settings.skipIntermission, { exact: m.source === 'audio', lead: m.sharp ? 0.1 : LEAD, why: why(m, 'intermission') });
      if (m.recapEnd) addRest('replay', m, m.end, m.recapEnd);
    }
    if (ending) add('ending', ending.start, ending.end, modeOf('ending', settings.skipEnding), { scene, doubt: doubts.ending, exact: Boolean(ending.official), why: why(ending, 'ending') });
    // Aperçu seulement estimé (série connue, 30 s avant la fin) : il n'y en a pas au dernier épisode
    if (ts.preview && (!ts.preview.estimated || ear?.hasNext)) add('preview', ts.preview.start, ts.duration || ts.preview.end, settings.skipEnding, { why: ts.preview.estimated ? 'estimé' : why(ts.preview, 'preview') });
    out.sort((a, b) => a.start - b.start);
    out.forEach((p, i) => {
      const next = out[i + 1];
      const alone = !next || next.start > p.end + JOIN;
      p.stop = !measured && alone && p.kind !== 'preview' ? Math.max(p.start + 1, p.end - (p.exact ? 0.2 : CAUTION)) : p.end;
    });
    return out;
  }

  // Ce que l'oreille vient de reconnaître, posé dans les horaires. Renvoie ce qui a changé.
  // Une musique officielle l'emporte, sauf loin d'une musique déjà reconnue ailleurs (le même morceau peut accompagner
  // une scène), ou loin d'une fiche découpée à la main si rien d'autre ne la soutient. Sinon, une base sûre reste.
  const FIELD = { op: 'opening', ed: 'ending', preview: 'preview' };
  function mergeHeard(ts, { segs = [], recapEnd = null, replay = null }, { recaps = true } = {}) {
    const same = (a, b) => Math.abs(a.start - b.start) < 0.5 && Math.abs(a.end - b.end) < 0.5;
    const wins = (seg, now, kind, heard) => {
      if (!now) return true;
      if (now.source === 'audio' && same(now, seg) && (now.official || !seg.official)) return false;
      if (seg.official) {
        if (Math.abs(now.start - seg.start) <= 12) return true;
        if (now.official) return false;
        // Loin de la fiche : 20 s reconnues, ou l'accord d'une autre base
        return !ts.meta?.animeSkipVerified || heard >= 20 || Boolean(ts.meta.baseStarts?.[kind]?.some((s) => Math.abs(s - seg.start) <= 6));
      }
      return !now.official && (now.source === 'audio' || (now.confidence || 0) < 0.95);
    };
    const changes = [];
    for (const { kind, start, end, official, ber, heard = 0 } of segs) {
      const seg = { start, end, source: 'audio', confidence: official ? 0.98 : 0.96, ...(official ? { official } : {}) };
      const now = kind === 'intermission' ? ts.intermissions?.[0] : ts[FIELD[kind]];
      if (kind === 'op') {
        if (!wins(seg, now, kind, heard)) continue;
        if (ts.postOpRecap && Math.abs(ts.postOpRecap.start - end) > 6) ts.postOpRecap = null;
        if (ts.recap) {
          ts.recap.end = Math.min(ts.recap.end, Math.max(start, ts.recap.start));
          ts.recap.mergesIntoOp = start - ts.recap.end <= 3.5;
        }
        ts.opening = seg;
      } else if (kind === 'ed') {
        if (!wins(seg, now, kind, heard)) continue;
        if (ts.postCredits && ts.postCredits.start < end - 12) ts.postCredits = null;
        ts.ending = seg;
      } else if (kind === 'intermission') {
        if (now && (now.source !== 'audio' || same(now, seg))) continue;
        ts.intermissions = [{ ...now, ...seg }];
      } else if (kind === 'preview') {
        if (now && !now.estimated) continue;
        ts.preview = seg;
      } else continue;
      changes.push({ kind, start, end, official, ber, before: now || null });
    }
    // Début d'épisode qui rejoue la fin du précédent, et scène rejouée après l'eyecatch
    if (recaps && recapEnd && !ts.recap) {
      const op = ts.opening;
      const end = op && op.start < recapEnd ? op.start : recapEnd;
      if (end >= 8) {
        ts.recap = { start: 0, end, source: 'audio', mergesIntoOp: Boolean(op && op.start >= end && op.start - end <= 3.5) };
        changes.push({ kind: 'recap', start: 0, end, before: null });
      }
    }
    const mid = ts.intermissions?.[0];
    if (recaps && replay && mid && !mid.recapEnd && Math.abs(mid.start - replay.start) < 2) {
      mid.recapEnd = replay.recapEnd;
      changes.push({ kind: 'replay', start: mid.end, end: replay.recapEnd, before: null });
    }
    return changes;
  }

  // Les passages en parts de la barre de lecture. sure : sauté d'office ; sinon, seulement proposé
  // Pas de bleu : c'est la couleur de la partie déjà lue chez Vidmoly
  const TINTS = { opening: '#fb7185',ending: '#34d399', recap: '#fbbf24', eyecatch: '#e5e9f0' };
  const BAND = { opening: 'opening', ending: 'ending', recap: 'recap', 'post-op-recap': 'recap', replay: 'recap', intermission: 'eyecatch' };
  function bands(passages, duration) {
    if (!(duration > 0)) return [];
    const out = [];
    for (const p of passages.filter((x) => BAND[x.kind] && x.start < duration)) {
      const band = { kind: BAND[p.kind], from: p.start / duration, to: Math.min(1, p.stop / duration), sure: p.mode === 'auto' };
      const last = out.at(-1);
      // Un résumé prouvé par morceaux : une seule bande
      if (last?.kind === band.kind && last.sure === band.sure && band.from - last.to < 1 / duration) last.to = band.to;
      else out.push(band);
    }
    return out;
  }

  // Pour un épisode qui se lance seul : où le commencer, et l'arrivée du premier saut suivant (à mettre au chaud)
  function landing(passages) {
    const list = passages.filter((p) => p.mode === 'auto' && p.kind !== 'ending' && p.kind !== 'preview');
    let start = 0;
    let last = null;
    for (const p of list) {
      const gap = REPEATS.has(p.kind) || REPEATS.has(last?.kind) ? 0.6 : JOIN;
      if (p.start > (start ? start + gap : REPEATS.has(p.kind) ? 0.6 : 5) || p.stop <= start) continue;
      start = p.stop;
      last = p;
    }
    let next = 0;
    for (const p of list) {
      if (p.start <= start || p.start > 300) continue;
      if (!next || p.start <= next + JOIN) next = Math.max(next, p.stop);
    }
    return { start, next };
  }

  // hooks : seek(to, attempt), landed({ passages, from, to, at }), next(reason, t), prompt(passage | null), log(type, detail)
  function createSkipper(hooks, clock = () => performance.now()) {
    let passages = [];
    let states = new Map();
    let pending = null;
    let prompted = null;
    let lastTick = null;
    let left = false;
    // Où son dernier geste l'a mis
    let chosen = null;

    const stateOf = (p) => {
      if (!states.has(p.id)) states.set(p.id, { phase: 'armed', watched: 0 });
      return states.get(p.id);
    };
    const set = (p, phase) => { stateOf(p).phase = phase; };
    // Le passage où il s'est mis lui-même, et les répétitions qui le suivent sans trou. Revoir un résumé n'est pas demander
    // l'opening qui vient après.
    function blockAround(t) {
      const inside = passages.find((p) => t >= p.start - 0.5 && t < p.end - 0.3);
      if (!inside) return [];
      const blocked = [];
      let edge = inside.end;
      for (const p of passages) {
        if (p !== inside && !(p.start > inside.start && p.start <= edge + JOIN && REPEATS.has(p.kind))) continue;
        Object.assign(stateOf(p), { phase: 'blocked', watched: 0 });
        edge = Math.max(edge, p.end);
        blocked.push(p);
      }
      return blocked;
    }
    const prompt = (p) => {
      if (prompted === (p?.id || null)) return;
      prompted = p?.id || null;
      hooks.prompt(p);
    };

    // Le passage où l'on est, et ceux qui le suivent sans trou, en un seul saut
    function group(first, by) {
      const list = [first];
      let to = by === 'bouton' && first.goal ? first.goal : first.stop;
      if (first.kind === 'ending') return { list, to };
      for (const p of passages) {
        if (p.start <= first.start || p === first || p.kind === 'ending' || p.kind === 'preview') continue;
        const gap = REPEATS.has(p.kind) || REPEATS.has(list.at(-1).kind) ? 0.6 : JOIN;
        if (p.mode !== 'auto' || stateOf(p).phase !== 'armed' || p.start > to + gap) continue;
        if (p.stop > to) { list.push(p); to = p.stop; }
      }
      return { list, to };
    }

    function jump(first, t, by = 'auto') {
      const { list, to } = group(first, by);
      if (to - t < REST && by === 'auto') return false;
      pending = { list, to, from: t, by, tries: 1, since: clock(), asked: clock() };
      prompt(null);
      hooks.log('saut_demande', { passages: list.map((p) => p.kind), de: t, vers: to, par: by, regles: list.map((p) => p.why) });
      hooks.seek(to, 1);
      return true;
    }

    function check(t, seeking) {
      const now = clock();
      if (!seeking && t > pending.to - 2 && t < pending.to + 10) {
        const done = pending;
        pending = null;
        done.list.forEach((p) => set(p, 'done'));
        hooks.log('saut_fait', { passages: done.list.map((p) => p.kind), de: done.from, vers: done.to, arrivee: t, ms: Math.round(now - done.since), essais: done.tries });
        hooks.landed({ passages: done.list, from: done.from, to: done.to, at: t, by: done.by });
        return;
      }
      if (now - pending.since > GIVE_UP_MS || (pending.tries >= TRIES && !seeking && now - pending.asked > RETRY_MS)) {
        hooks.log('saut_rate', { passages: pending.list.map((p) => p.kind), de: pending.from, vers: pending.to, position: t, essais: pending.tries, ms: Math.round(now - pending.since) });
        pending.list.forEach((p) => set(p, 'blocked'));
        const [first] = pending.list;
        pending = null;
        prompt(first);
        return;
      }
      if (!seeking && now - pending.asked > RETRY_MS) {
        pending.tries++;
        pending.asked = now;
        hooks.log('saut_retente', { vers: pending.to, position: t, essai: pending.tries });
        hooks.seek(pending.to, pending.tries);
      }
    }

    return {
      get passages() { return passages; },
      get pending() { return pending; },
      stateOf: (id) => states.get(id)?.phase || 'armed',
      // Le prochain instant où un saut doit partir : la position n'est relue que quatre fois par seconde, le lecteur
      // pose un minuteur dessus
      nextStart(t) {
        const p = passages.find((x) => x.mode === 'auto' && x.start - (x.lead ?? LEAD) > t && stateOf(x).phase === 'armed');
        return p ? p.start - (p.lead ?? LEAD) : Infinity;
      },

      // Horaires affinés en cours de route : ce qu'il a bloqué ou déjà passé le reste, et un passage
      // nouveau à l'endroit où il s'est mis lui-même ne l'en chasse pas
      update(list) {
        const old = passages;
        const kept = new Map();
        for (const p of list) {
          const before = old.find((o) => o.kind === p.kind && Math.abs(o.start - p.start) < 20);
          if (before && states.has(before.id)) kept.set(p.id, states.get(before.id));
        }
        passages = list;
        states = kept;
        if (chosen !== null) blockAround(chosen);
        if (prompted && !list.some((p) => p.id === prompted)) prompt(null);
      },

      reset(list = []) {
        passages = list;
        states = new Map();
        pending = null;
        chosen = null;
        lastTick = null;
        left = false;
        prompt(null);
      },

      // t : position ; settled : la lecture avance vraiment depuis quelques secondes ; canAdvance : il y a une suite
      tick(t, { seeking = false, playing = true, settled = true, canAdvance = false, duration = Infinity } = {}) {
        const dt = lastTick !== null && t > lastTick && t - lastTick < 1.5 ? t - lastTick : 0;
        lastTick = t;
        if (pending) return check(t, seeking);
        if (seeking || left) return undefined;

        const here = passages.find((p) => t >= p.start - (p.lead ?? LEAD) && t < p.stop - (p.kind === 'preview' ? 0 : 0.3) && stateOf(p).phase !== 'done');
        if (!here) return prompt(null);
        const s = stateOf(here);
        if (s.phase === 'blocked') {
          s.watched += dt;
          return here.mode === 'button' ? prompt(here) : undefined;
        }
        if (here.kind === 'ending' || here.kind === 'preview') {
          if (!settled) return undefined;
          if (here.mode !== 'auto') return prompt(here);
          if (here.kind === 'preview' || !here.scene) {
            if (canAdvance) {
              left = true;
              prompt(null);
              hooks.log('suite_voulue', { raison: here.kind, a: t });
              return hooks.next(here.kind, t);
            }
            if (here.kind === 'preview') return undefined;
          }
        }
        if (here.mode !== 'auto') return prompt(here);
        if (!playing && t < 1.5) return undefined;
        jump(here, t);
        return undefined;
      },

      // C'est lui qui a bougé
      userSeek(from, to) {
        pending = null;
        lastTick = null;
        left = false;
        // Avancer par petits pas, c'est vouloir aller plus vite : ça ne désarme rien. Reculer, ou viser un endroit, si.
        const hurried = to > from && to - from <= HURRY;
        if (!hurried) chosen = to;
        // Revenir dans un passage qu'on vient de sauter : le saut était faux
        const undone = to < from ? passages.filter((p) => stateOf(p).phase === 'done' && to >= p.start - 0.5 && to < p.end - 1) : [];
        const blocked = hurried ? [] : blockAround(to);
        for (const p of passages) {
          const s = stateOf(p);
          if (!blocked.includes(p) && p.start - 0.5 > to && s.watched < 3) s.phase = 'armed';
        }
        hooks.log('geste', { de: from, vers: to, ne_saute_plus: blocked.map((p) => p.kind) });
        if (undone.length) hooks.wrong?.(undone);
        // Il avance par petits bonds dans un résumé : c'est là que le bouton sert
        prompt(passages.find((p) => p.mode === 'button' && to >= p.start && to < p.stop - 0.3) || null);
      },

      // Bouton « Passer » ou annulation depuis la bannière
      skipNow(id, t) {
        const p = passages.find((x) => x.id === id);
        if (!p) return;
        set(p, 'armed');
        jump(p, t, 'bouton');
      },
      block(ids) { passages.filter((p) => ids.includes(p.id)).forEach((p) => set(p, 'blocked')); }
    };
  }

  function labelOf(list) {
    const names = [...new Set(list.map((p) => NAMES[p.kind]).filter(Boolean))];
    const text = names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names[names.length - 1].toLowerCase()}` : names[0] || 'Passage';
    const feminine = list.length === 1 && list[0].kind === 'replay';
    return `${text} ${names.length > 1 ? 'passés' : feminine ? 'passée' : 'passé'}`;
  }

  globalThis.asPassages = { bands, buildPassages, createSkipper, labelOf, landing, mergeHeard, TINTS };
})();
