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
  // Une fin donnée par une base et pas mesurée est souvent en retard de 1 à 3 s : on s'arrête avant
  const CAUTION = 1.5;

  const NAMES = {
    recap: 'Résumé', opening: 'Opening', 'post-op-recap': 'Résumé', intermission: 'Eyecatch', replay: 'Scène rejouée', ending: 'Ending'
  };

  // IntroDB et AniSkip se recopient, et se trompent parfois d'une minute ensemble. Sans rien pour les confirmer,
  // on propose le bouton au lieu de sauter dans l'histoire.
  // ear : kinds, les musiques connues de la saison ; until, jusqu'où l'épisode a été écouté ; waiting, une base lente peut encore répondre.
  function doubt(kind, seg, ts, { kinds = [], until = 0, waiting = false } = {}) {
    const m = ts.meta || {};
    if (seg.overStory) return 'sur une scène';
    if (m.analysed || m.animeSkipVerified || seg.source === 'audio') return null;
    if (waiting) return 'attente';
    const [theme, conflict] = kind === 'opening' ? ['op', m.opConflictCandidates] : ['ed', m.edConflictCandidates];
    if (kinds.includes(theme) && until >= seg.start + 9) return 'pas entendu';
    return conflict?.length ? 'bases contraires' : null;
  }

  // Les passages d'un épisode, dans l'ordre. mode : auto, button ou off (réglages).
  function buildPassages(ts, settings, ear) {
    if (!ts) return [];
    const measured = Boolean(ts.meta?.analysed);
    const doubts = Object.fromEntries(['opening', 'ending'].map((k) => [k, ts[k] ? doubt(k, ts[k], ts, ear) : null]));
    const modeOf = (kind, mode) => (doubts[kind] === 'attente' ? 'off' : doubts[kind] && mode !== 'off' ? 'button' : mode);
    const out = [];
    const add = (kind, start, end, mode, extra = {}) => {
      if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 2 || mode === 'off') return;
      out.push({ id: `${kind}:${out.filter((p) => p.kind === kind).length}`, kind, start, end, mode: mode || 'auto', ...extra });
    };
    if (ts.recap) add('recap', ts.recap.start, ts.recap.mergesIntoOp && ts.opening ? ts.opening.start : ts.recap.end, settings.skipRecap);
    if (ts.opening) add('opening', ts.opening.start, ts.opening.end, modeOf('opening', settings.skipOpening), { doubt: doubts.opening });
    if (ts.postOpRecap) add('post-op-recap', ts.postOpRecap.start, ts.postOpRecap.end, settings.skipRecap);
    for (const m of ts.intermissions || []) {
      add('intermission', m.start, m.end, settings.skipIntermission);
      if (m.recapEnd) add('replay', m.end, m.recapEnd, settings.skipRecap);
    }
    if (ts.ending) add('ending', ts.ending.start, ts.ending.end, modeOf('ending', settings.skipEnding), { scene: Boolean(ts.postCredits && settings.protectPostCredits !== false), doubt: doubts.ending });
    if (ts.preview && !ts.preview.estimated) add('preview', ts.preview.start, ts.duration || ts.preview.end, settings.skipEnding);
    out.sort((a, b) => a.start - b.start);
    out.forEach((p, i) => {
      const next = out[i + 1];
      const alone = !next || next.start > p.end + JOIN;
      p.stop = !measured && alone && p.kind !== 'preview' ? Math.max(p.start + 1, p.end - CAUTION) : p.end;
    });
    return out;
  }

  // Pour un épisode qui se lance seul : où le commencer, et l'arrivée du premier saut suivant (à mettre au chaud)
  function landing(passages) {
    const list = passages.filter((p) => p.mode === 'auto' && p.kind !== 'ending' && p.kind !== 'preview');
    let start = 0;
    for (const p of list) if (p.start <= (start ? start + JOIN : 5) && p.stop > start) start = p.stop;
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
    // Le passage où il s'est mis lui-même, et ceux qui le suivent sans trou
    function blockAround(t) {
      const inside = passages.find((p) => t >= p.start - 0.5 && t < p.end - 0.3);
      if (!inside) return [];
      const blocked = [];
      let edge = inside.end;
      for (const p of passages) {
        if (p !== inside && !(p.start > inside.start && p.start <= edge + JOIN && p.kind !== 'preview')) continue;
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
    function group(first) {
      const list = [first];
      let to = first.stop;
      if (first.kind === 'ending') return { list, to };
      for (const p of passages) {
        if (p.start <= first.start || p === first || p.kind === 'ending' || p.kind === 'preview') continue;
        if (p.mode !== 'auto' || stateOf(p).phase !== 'armed' || p.start > to + JOIN) continue;
        if (p.stop > to) { list.push(p); to = p.stop; }
      }
      return { list, to };
    }

    function jump(first, t, by = 'auto') {
      const { list, to } = group(first);
      if (to - t < REST && by === 'auto') return false;
      pending = { list, to, from: t, by, tries: 1, since: clock(), asked: clock() };
      prompt(null);
      hooks.log('saut_demande', { passages: list.map((p) => p.kind), de: t, vers: to, par: by });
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

        const here = passages.find((p) => t >= p.start - LEAD && t < p.stop - (p.kind === 'preview' ? 0 : 0.3) && stateOf(p).phase !== 'done');
        if (!here) return prompt(null);
        const s = stateOf(here);
        if (s.phase === 'blocked') {
          s.watched += dt;
          return undefined;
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
        chosen = to;
        const blocked = blockAround(to);
        for (const p of passages) {
          const s = stateOf(p);
          if (!blocked.includes(p) && p.start - 0.5 > to && s.watched < 3) s.phase = 'armed';
        }
        hooks.log('geste', { de: from, vers: to, ne_saute_plus: blocked.map((p) => p.kind) });
        prompt(null);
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

  globalThis.asPassages = { buildPassages, createSkipper, labelOf, landing };
})();
