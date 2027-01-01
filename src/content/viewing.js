// Ce qu'il a vraiment regardé, au dixième de seconde. Aucun accès à la page ni au lecteur : tout se teste dans node.
(() => {
  if (typeof window !== 'undefined') {
    const top = window === window.top ? location.origin : [...(location.ancestorOrigins || [])].pop() || '';
    if (!/anime-sama\.[a-z]+$/.test(top)) return;
  }

  // Un morceau est écrit au moins chaque minute : une fermeture brutale ne perd que la dernière
  const PIECE = 60;

  // write({ from, to, rate, visible, muted }) à chaque morceau fini : saut, pause, autre vitesse, onglet caché, son coupé.
  function createViewing(write, clock = () => performance.now()) {
    let cur = null;
    const elapsed = () => ((clock() - cur.at) / 1000) * cur.how.rate;
    function close(to) {
      const { from, how } = cur;
      cur = null;
      if (to - from >= 0.1) write({ from, to, ...how });
    }
    return {
      tick(t, how) {
        if (cur) {
          const step = t - cur.to;
          // Plus loin que le temps passé, ou en arrière : il a été déplacé sans qu'on le voie
          if (step < -0.05 || step > elapsed() + 0.5) close(cur.to);
          else {
            cur.to = Math.max(cur.to, t);
            cur.at = clock();
            if (cur.to - cur.from >= PIECE || Object.keys(how).some((k) => how[k] !== cur.how[k])) close(cur.to);
          }
        }
        cur ||= { from: t, to: t, at: clock(), how };
      },
      // t absent : la position a déjà sauté ailleurs, on ajoute ce qui a joué depuis la dernière lecture (0,25 s au plus)
      stop(t) {
        if (!cur) return;
        const guess = cur.to + Math.min(0.3, elapsed());
        close(t >= cur.to && t <= guess + 0.5 ? t : t === undefined ? guess : cur.to);
      }
    };
  }

  function merge(ranges) {
    const out = [];
    for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
      const last = out.at(-1);
      if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
    }
    return out;
  }

  // Un épisode d'avant compte comme vu, sauf preuve du contraire : arrêté avant la scène, ou scène sautée.
  // ranges : ce qui est noté de cet épisode. Rien, ou rien d'aussi tôt : vu avant que ce soit noté.
  // playing : il le regarde en ce moment, la suite de cet épisode n'est pas encore jugée.
  function presumedSeen(ranges, from, to, playing = false) {
    if (!ranges?.length) return true;
    const start = Math.max(from, Math.min(...ranges.map(([a]) => a)));
    const end = playing ? Math.min(to, Math.max(...ranges.map(([, b]) => b))) : to;
    const got = ranges.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, end) - Math.max(a, start)), 0);
    return got >= (end - start) * 0.9;
  }

  // Un premier épisode rejoue la fin de la saison d'avant : ce qu'il en a vu est noté sous la clé de cette saison-là
  const originKey = (listenKey, from) => (from.saison ? listenKey.replace(/:s\d+/, `:s${from.saison}`) : listenKey);

  globalThis.asViewing = { createViewing, merge, presumedSeen, originKey };
})();
