// Chaque plainte qu'il a écrite, rejouée. Les horaires sont ceux des vrais épisodes, mesurés à l'image.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../src/content/passages.js';

const { buildPassages, createSkipper, labelOf } = globalThis.asPassages;
const REGLAGES = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };
const mesure = (ts) => ({ duration: 1430, intermissions: [], ...ts, meta: { analysed: true } });

// Un lecteur de théâtre : il avance, obéit aux sauts (ou pas), et raconte
function seance(ts, { obeit = () => true, reglages = REGLAGES, suite = true } = {}) {
  let horloge = 0;
  const s = { t: 0, faits: [], annonces: [], suivant: null, journal: [], affiche: null };
  const skipper = createSkipper({
    seek: (to, essai) => { if (obeit(essai)) s.t = to; },
    landed: (x) => { s.faits.push([Math.round(x.from), Math.round(x.at)]); s.annonces.push(labelOf(x.passages)); },
    next: (raison, t) => { s.suivant = { raison, t }; },
    prompt: (p) => { s.affiche = p?.kind || null; },
    wrong: (l) => { s.faux = l.map((p) => p.kind); },
    log: (type, detail) => s.journal.push({ type, ...detail })
  }, () => horloge);
  skipper.reset(buildPassages(ts, reglages));
  s.skipper = skipper;
  s.lire = (jusque) => {
    let tours = 0;
    while (s.t < jusque && !s.suivant && tours++ < 20000) {
      s.t += 0.25;
      horloge += 250;
      skipper.tick(s.t, { canAdvance: suite, duration: 1430, settled: s.t > 3 });
    }
    return s;
  };
  s.aller = (to) => { const de = s.t; s.t = to; skipper.userSeek(de, to); return s; };
  return s;
}

const S2E9 = mesure({ recap: { start: 0, end: 26.5, mergesIntoOp: true, proven: true }, opening: { start: 26.5, end: 117.1 }, postOpRecap: { start: 117.1, end: 185, proven: true }, intermissions: [{ start: 696.9, end: 704.9 }], ending: { start: 1310.5, end: 1400.3 }, preview: { start: 1400.3, end: 1430 } });

test('20/12 « sa a skip que 1min30 alors qu il fallait plus » : opening et résumé qui suit en un saut', () => {
  const s = seance(S2E9).lire(300);
  assert.deepEqual(s.faits, [[0, 185]]);
  assert.equal(s.annonces[0], 'Résumé et opening passés');
});

test('21/12 « sa a skip le resumé mais pas l op » : le résumé qui touche l opening emporte l opening', () => {
  const s = seance(mesure({ recap: { start: 0, end: 41.9, mergesIntoOp: true, proven: true }, opening: { start: 41.9, end: 132 } })).lire(200);
  assert.deepEqual(s.faits, [[0, 132]]);
});

test('20/12 « ca commence par l opening mais sa a skip que 1min en disant resumé » : le bon nom, la bonne fin', () => {
  const s = seance(mesure({ opening: { start: 0, end: 90 } })).lire(200);
  assert.deepEqual(s.faits, [[0, 90]]);
  assert.equal(s.annonces[0], 'Opening passé');
});

test('23/12 « tu ma fais loupé plein de scene » (3x18, 3x19) : un résumé sans preuve n est jamais sauté d office', () => {
  const ts = mesure({ recap: { start: 0, end: 20.2, mergesIntoOp: true }, opening: { start: 20.2, end: 110 }, postOpRecap: { start: 110, end: 149.5 }, intermissions: [{ start: 772.2, end: 780.2, recapEnd: 790 }] });
  const s = seance(ts).lire(900);
  assert.deepEqual(s.faits, [[20, 110], [772, 780]]);
  const modes = Object.fromEntries(globalThis.asPassages.buildPassages(ts, REGLAGES).map((p) => [p.kind, p.mode]));
  assert.deepEqual([modes.recap, modes['post-op-recap'], modes.replay, modes.opening], ['button', 'button', 'button', 'auto']);
});

const repete = (kind, start, end, seen = true) => ({ kind, start, end, seen, from: { ep: 18, at: 1362 } });

test('morceaux répétés et prouvés : sautés un par un, jamais la scène neuve entre eux', () => {
  const s = seance(mesure({ opening: { start: 0, end: 90 }, repeats: [repete('post-op-recap', 90.2, 100), repete('post-op-recap', 103, 112), repete('post-op-recap', 112.4, 120)] })).lire(200);
  assert.deepEqual(s.faits, [[0, 100], [103, 120]]);
});

test('3x19 : la répétition d une scène qu il n a pas vue (panne au 3x18) n est pas sautée d office', () => {
  const ts = mesure({ opening: { start: 20, end: 110 }, postOpRecap: { start: 110, end: 149.5 }, repeats: [repete('post-op-recap', 117, 149, false)] });
  assert.deepEqual(seance(ts).lire(200).faits, [[20, 110]]);
});

test('résumé en partie prouvé : le prouvé est sauté, le reste montré avec un bouton jusqu à la fin de tout', () => {
  const ts = () => mesure({ recap: { start: 0, end: 60, mergesIntoOp: true }, opening: { start: 60, end: 150 }, repeats: [repete('recap', 20, 35)] });
  const s = seance(ts()).lire(10);
  assert.equal(s.affiche, 'recap');
  assert.equal(s.lire(40).affiche, 'recap');
  assert.deepEqual(s.faits, [[20, 35]]);
  assert.deepEqual(s.lire(200).faits, [[20, 35], [60, 150]]);
  const b = seance(ts()).lire(10);
  b.skipper.skipNow(b.skipper.passages[0].id, b.t);
  assert.deepEqual(b.lire(200).faits, [[10, 150]]);
});

const ENTIER = () => mesure({ recap: { start: 0, end: 30 }, opening: { start: 30, end: 120 }, ending: { start: 1310, end: 1400 }, preview: { start: 1400, end: 1430 } });

test('flèche droite jusque dans un passage : le reste est sauté, plus besoin de continuer à la main', () => {
  const s = seance(ENTIER()).lire(28);
  s.aller(33).lire(200);
  assert.deepEqual(s.faits, [[33, 120]]);
  s.t = 1300;
  for (const t of [1305, 1310.4]) s.aller(t);
  s.lire(1312);
  assert.equal(s.suivant?.raison, 'ending');
});

test('résumé avancé à la flèche, ou revu en arrière : l opening qui le suit est sauté quand même', () => {
  const s = seance(ENTIER()).lire(3);
  for (const t of [8, 13, 18]) s.aller(t);
  assert.deepEqual(s.lire(200).faits, [[30, 120]]);
  const r = seance(ENTIER()).lire(20);
  assert.deepEqual(r.aller(5).lire(200).faits, [[30, 120]]);
});

test('un endroit visé dans la barre, au milieu d un opening : il y reste', () => {
  const s = seance(ENTIER()).lire(5);
  s.aller(60).lire(200);
  assert.deepEqual(s.faits, []);
});

test('revenu dans un passage déjà sauté : il s y tient, même en avançant ensuite à la flèche', () => {
  const s = seance(ENTIER()).lire(130);
  s.aller(100).aller(105).lire(200);
  assert.deepEqual(s.faits, [[30, 120]]);
});

test('résumé pas prouvé : le bouton reste quand on avance dedans, et part à la fin', () => {
  const s = seance(mesure({ recap: { start: 0, end: 42.5 }, opening: { start: 42.5, end: 132 } })).lire(2.9);
  assert.equal(s.affiche, 'recap');
  for (const vers of [12.9, 23, 33.1]) {
    assert.equal(s.aller(vers).affiche, 'recap', `à ${vers} s`);
    assert.equal(s.lire(vers + 1).affiche, 'recap', `à ${vers + 1} s`);
  }
  assert.equal(s.aller(60).affiche, null);
});

test('23/12 23 h 12 : il revient dans un résumé sauté → ce saut est noté faux, et n est plus fait', () => {
  const ts = mesure({ opening: { start: 20, end: 110 }, repeats: [repete('post-op-recap', 110, 149.5)] });
  const s = seance(ts).lire(160);
  assert.deepEqual(s.faits, [[20, 150]]);
  s.aller(111);
  s.lire(200);
  assert.deepEqual(s.faux, ['post-op-recap']);
  assert.equal(s.faits.length, 1);
  assert.deepEqual(seance({ ...ts, meta: { ...ts.meta, wrong: ['post-op-recap'] } }).lire(200).faits, [[20, 110]]);
});

test('21/12 eyecatch : sauté, et la scène rejouée derrière aussi', () => {
  const s = seance(mesure({ intermissions: [{ start: 613.8, end: 621.8, recapEnd: 635, proven: true }] })).lire(700);
  assert.deepEqual(s.faits, [[614, 635]]);
  assert.equal(s.annonces[0], 'Eyecatch et scène rejouée passés');
});

test('21/12 « CT LA FIN DE L EPISODE POURTANT SA A PAS SKIP » : ending, scène gardée, puis pas d aperçu', () => {
  const s = seance(mesure({ ending: { start: 1260.9, end: 1351.2 }, postCredits: { start: 1351.2, end: 1400, explicit: true }, preview: { start: 1400, end: 1430 } }));
  s.t = 1200;
  s.lire(1430);
  assert.deepEqual(s.faits, [[1261, 1351]]);
  assert.equal(s.suivant.raison, 'preview');
  assert.ok(Math.abs(s.suivant.t - 1400) < 0.5);
});

test('21/12 « je veux pas les trucs prochain episode » : aperçu estimé, sauf au dernier épisode', () => {
  const S2E13 = { duration: 1430, intermissions: [], ending: { start: 1260.9, end: 1351.2, confidence: 0.99 }, postCredits: { start: 1351.2, end: null }, preview: { start: 1400, end: 1430, estimated: true }, meta: { animeSkipVerified: true } };
  assert.ok(buildPassages(S2E13, REGLAGES, { hasNext: true }).some((p) => p.kind === 'preview'));
  assert.ok(!buildPassages(S2E13, REGLAGES, { hasNext: false }).some((p) => p.kind === 'preview'));
});

test('la fiche découpée à la main se trompe : l oreille gagne si une autre base la soutient ou après 20 s reconnues', () => {
  // Solo Leveling E4 : fiche 1:34 → 3:03, IntroDB et AniSkip 1:03 → 2:33, vrai opening 1:07 → 2:37
  const { mergeHeard } = globalThis.asPassages;
  const fiche = () => ({ opening: { start: 94.3, end: 183.4, source: 'anime-skip(verified)', confidence: 0.94 }, intermissions: [], meta: { animeSkipVerified: true, baseStarts: { op: [63], ed: [] } } });
  const entendu = (heard) => ({ segs: [{ kind: 'op', start: 66.7, end: 156.7, official: 'OP1v1', ber: 0.2, heard }] });
  const soutenu = fiche();
  assert.equal(mergeHeard(soutenu, entendu(9)).length, 1);
  assert.equal(soutenu.opening.start, 66.7);
  for (const [heard, start] of [[9, 94.3], [24, 66.7]]) {
    const seul = fiche();
    seul.meta.baseStarts.op = [];
    mergeHeard(seul, entendu(heard));
    assert.equal(seul.opening.start, start);
  }
});

test('Mushoku Tensei E3 : une fiche seule contre l oreille ne fait pas sauter 95 s d histoire', () => {
  const ts = (baseStarts) => ({ duration: 1421, intermissions: [], opening: { start: 31.1, end: 128, source: 'anime-skip(verified)', confidence: 0.94 }, meta: { animeSkipVerified: true, baseStarts: { op: baseStarts, ed: [] } } });
  const mode = (t, ear) => buildPassages(t, REGLAGES, ear).find((p) => p.kind === 'opening')?.mode || 'rien';
  const oreille = (until) => ({ kinds: ['op'], until });
  assert.equal(mode(ts([126]), oreille(30)), 'rien', 'on attend l oreille');
  assert.equal(mode(ts([126]), oreille(60)), 'button', 'pas entendu');
  assert.equal(mode(ts([32]), oreille(60)), 'auto', 'une autre base est d accord');
  assert.equal(mode(ts([126]), {}), 'auto', 'sans oreille, la fiche reste le meilleur avis');
});

test('deux bases contraires : on saute ce qu elles ont en commun, et on ne file pas au suivant s il reste quelque chose', () => {
  // S3E1 : IntroDB 21:24 → 22:54, AniSkip 21:55 → 23:50
  const ts = { duration: 1432, intermissions: [], ending: { start: 1315, end: 1430, source: 'aniskip' }, meta: { edConflictCandidates: [{ start: 1284, end: 1374 }, { start: 1315, end: 1430 }] } };
  const s = seance(ts);
  s.t = 1270;
  s.lire(1400);
  assert.deepEqual(s.faits, [[1315, 1373]]);
  assert.equal(s.suivant, null);
});

test('deux bases contraires sans rien en commun : un bouton, aucun saut', () => {
  const s = seance({ duration: 1430, intermissions: [], opening: { start: 18, end: 108, source: 'introdb' }, meta: { opConflictCandidates: [{ start: 18, end: 108 }, { start: 138, end: 228 }] } });
  s.lire(60);
  assert.deepEqual(s.faits, []);
  assert.equal(s.affiche, 'opening');
});

test('ending sans scène : épisode suivant dès la première seconde de l ending', () => {
  const s = seance(S2E9);
  s.t = 1290;
  s.lire(1430);
  assert.equal(s.suivant.raison, 'ending');
  assert.ok(Math.abs(s.suivant.t - 1310.5) < 0.5);
});

test('23/12 « revenu en arriere par pas de 5sec, sa ma rejouté 1min » : son recul gagne, sur toute la suite', () => {
  const s = seance(S2E9).lire(186);
  s.aller(181).lire(182);
  s.aller(116).lire(300);
  assert.deepEqual(s.faits, [[0, 185]], 'un seul saut, le premier');
  assert.ok(s.journal.some((j) => j.type === 'geste' && j.ne_saute_plus.includes('opening')));
});

test('23/12 recul de 5 en 5 depuis la fin de l opening jusqu avant son début : il se saute de nouveau', () => {
  const s = seance(mesure({ opening: { start: 60, end: 150 } })).lire(151);
  for (let t = 146; t > 50; t -= 5) s.aller(t);
  s.lire(200);
  assert.deepEqual(s.faits, [[60, 150], [60, 150]]);
});

test('s il a vraiment regardé l opening, il ne se saute plus, même après être revenu avant', () => {
  const s = seance(mesure({ opening: { start: 60, end: 150 } })).lire(151);
  s.aller(100).lire(110);
  s.aller(50).lire(200);
  assert.deepEqual(s.faits, [[60, 150]]);
});

test('23/12 « sa a dit ending passé mais sa ma mis la » : rien n est annoncé tant que la position n a pas bougé', () => {
  const ts = mesure({ ending: { start: 1229.5, end: 1318.5 }, postCredits: { start: 1318.5, end: 1398, explicit: true }, preview: { start: 1398, end: 1430 } });
  const sourd = seance(ts, { obeit: () => false });
  sourd.t = 1220;
  sourd.lire(1240);
  assert.deepEqual(sourd.annonces, []);
  assert.ok(sourd.journal.some((j) => j.type === 'saut_rate'));
  assert.equal(sourd.affiche, 'ending');

  const tetu = seance(ts, { obeit: (essai) => essai === 2 });
  tetu.t = 1220;
  tetu.lire(1330);
  assert.equal(tetu.faits.length, 1);
  assert.equal(tetu.faits[0][1], 1319);
  assert.equal(tetu.annonces[0], 'Ending passé');
});

test('un saut ne dépasse jamais la fin mesurée, et s arrête avant une fin donnée par une base seule', () => {
  const vrai = seance(mesure({ opening: { start: 24.9, end: 115 } })).lire(140);
  assert.ok(vrai.journal.find((j) => j.type === 'saut_fait').vers <= 115);
  const base = { duration: 1430, intermissions: [], opening: { start: 27.35, end: 117.55 }, meta: {} };
  const s = seance(base).lire(140);
  assert.ok(s.journal.find((j) => j.type === 'saut_fait').vers <= 116.1);
});

test('20/12 épisode suivant qui atterrit à 21:20 : une position de fin au chargement ne déclenche rien', () => {
  const s = seance(mesure({ ending: { start: 1187.9, end: 1278.2 }, postCredits: { start: 1278.2, end: 1400, explicit: true }, preview: { start: 1400, end: 1430 } }));
  s.skipper.tick(1280, { settled: false, canAdvance: true });
  s.skipper.tick(1405, { settled: false, canAdvance: true });
  assert.equal(s.suivant, null);
  assert.deepEqual(s.faits, []);
});

test('mode « bouton » : rien ne saute seul, le bouton propose', () => {
  const s = seance(mesure({ opening: { start: 60, end: 150 } }), { reglages: { ...REGLAGES, skipOpening: 'button' } }).lire(70);
  assert.deepEqual(s.faits, []);
  assert.equal(s.affiche, 'opening');
  s.skipper.skipNow('opening:0', s.t);
  s.lire(160);
  assert.equal(s.faits.length, 1);
});

test('horaires affinés en cours de route : ce qu il a bloqué reste bloqué', () => {
  const s = seance(mesure({ opening: { start: 60, end: 150 } })).lire(151);
  s.aller(140);
  s.skipper.update(buildPassages(mesure({ opening: { start: 61, end: 149.5 } }), REGLAGES));
  s.lire(200);
  assert.equal(s.faits.length, 1);
});
