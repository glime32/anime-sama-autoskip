// Ses plaintes, jouées par le vrai script du lecteur : la version de l'époque rate, la version actuelle réussit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirTheatre, version } from './theatre.mjs';

const ancien = version('v2.1.0');
const sansHistorique = ancien('manifest.json') === null;
const meta = { analysed: true, animeSkipVerified: true };
const horaires = (ts) => ({ duration: 1430, recap: null, opening: null, postOpRecap: null, intermissions: [], ending: null, postCredits: null, preview: null, ...ts, meta });

function jouer(lire, ts, scene, options = {}) {
  const t = ouvrirTheatre({ lire, ...options });
  t.commencer(horaires(ts));
  scene(t);
  return t;
}

// S2E9 : opening 0:26 → 1:57, résumé jusqu'à 3:05
const S2E9 = { recap: { start: 0, end: 26.5, mergesIntoOp: true, proven: true }, opening: { start: 26.5, end: 117.1, confidence: 0.97 }, postOpRecap: { start: 117.1, end: 185, proven: true } };
// S2E22 : ending 20:29 → 21:59, puis une scène, puis l'aperçu
const S2E22 = { ending: { start: 1229.5, end: 1319.5, confidence: 0.97 }, postCredits: { start: 1319.5, end: 1400, explicit: true }, preview: { start: 1400, end: 1430 } };

const plaintes = [
  {
    // Épisode 21 : une base dit 0:27 → 1:57, la bonne (1:25 → 2:55) arrive pendant qu'il recule
    nom: '23/12 n° 5 « revenu en arriere par pas de 5sec […] sa ma rejouté 1min », horaires corrigés entre-temps',
    ts: { opening: { start: 27.4, end: 117.8, confidence: 0.9, source: 'introdb' } },
    scene(t) {
      t.lire(8);
      t.toucher();
      t.aller(132);
      t.ordre('UPDATE_TIMESTAMPS', { episodeIndex: 5, timestamps: horaires({ opening: { start: 85, end: 175.1, confidence: 0.97 } }) });
      t.toucher('keydown', { key: 'ArrowLeft' });
      t.reculer(1);
      t.lire(8);
    },
    bon: (t) => t.video.temps < 145
  },
  {
    nom: '23/12 n° 5 « revenu en arriere par pas de 5sec […] sa ma rejouté 1min »',
    seulementApres: true,
    ts: S2E9,
    scene(t) {
      t.lire(8);
      // Il revient sur la dernière image de l'opening, puis laisse jouer
      t.aller(114.4);
      t.lire(12);
    },
    bon: (t) => t.video.temps < 140
  },
  {
    nom: '23/12 n° 5 bis : retour juste après la fin de l opening, le résumé ne le renvoie pas plus loin',
    seulementApres: true,
    ts: S2E9,
    scene(t) {
      t.lire(8);
      t.aller(118);
      t.lire(10);
    },
    bon: (t) => t.video.temps < 140
  },
  {
    nom: '23/12 n° 12 « sa a dit ending passé mais sa ma mis la » (le lecteur ignore le premier ordre)',
    ts: S2E22,
    options: { obeit: (n) => n > 1 },
    scene(t) {
      t.aller(1215);
      t.lire(40);
    },
    bon: (t) => t.annonces().every((a) => a.a > 1317) && t.video.temps > 1319
  },
  {
    nom: '23/12 n° 12 bis : si le lecteur n obéit jamais, rien n est annoncé',
    ts: S2E22,
    options: { obeit: () => false },
    scene(t) {
      t.aller(1215);
      t.lire(40);
    },
    bon: (t) => t.annonces().length === 0
  }
];

for (const p of plaintes) {
  test(`avant : ${p.nom} → raté`, { skip: (sansHistorique && 'étiquette v2.1.0 absente') || (p.seulementApres && 'pas reproduit dans la 2.1.0') }, () => {
    assert.equal(p.bon(jouer(ancien, p.ts, p.scene, p.options)), false);
  });
  test(`après : ${p.nom} → bon`, () => {
    assert.equal(p.bon(jouer(undefined, p.ts, p.scene, p.options)), true);
  });
}

// Une autre extension qui note où il en est et y ramène la vidéo : au chargement, puis tant que la lecture
// n'a pas 8 s, en arrière autant de fois qu'il faut, en avant une seule fois. Rien si on a touché au lecteur.
const REPRISE = `(() => {
  let geste = 0, garde = 0, joue = false, avance = false;
  const tenir = (e) => {
    const v = e.target;
    if (!garde || geste || performance.now() > garde) return;
    const trop = v.currentTime > POSITION + 20;
    if (v.currentTime >= POSITION - 5 && (!trop || avance)) return;
    if (trop) avance = true;
    v.currentTime = POSITION;
  };
  const sur = (t, f) => document.addEventListener(t, f, true);
  sur('loadedmetadata', (e) => { e.target.currentTime = POSITION; garde = performance.now() + 60000; });
  sur('playing', (e) => { if (!joue) garde = performance.now() + 8000; joue = true; tenir(e); });
  sur('timeupdate', tenir);
  sur('seeked', tenir);
  sur('pointerdown', () => { geste = 1; });
})()`;
const reprise = (position) => [{ code: REPRISE.replaceAll('POSITION', position) }];
const avecReprise = [
  {
    nom: '23/12 n° 12 « sa a dit ending passé mais sa ma mis la » : rouvert à 21:10, une autre extension y ramène la vidéo',
    jouer(lire) {
      const t = ouvrirTheatre({ lire, autres: reprise(1270) });
      t.evt('loadedmetadata');
      t.commencer(horaires(S2E22));
      t.lire(12);
      return t;
    },
    bon: (t) => t.annonces().length === 1 && t.video.temps > 1319.5
  },
  {
    nom: 'rouvert juste avant l opening : passé une fois, pour de bon',
    jouer(lire) {
      const t = ouvrirTheatre({ lire, autres: reprise(20) });
      t.evt('loadedmetadata');
      t.commencer(horaires(S2E9));
      t.lire(15);
      return t;
    },
    bon: (t) => t.video.temps > 185
  },
  ...[[38.8, 'après son résumé'], [0, 'à 0:00']].map(([depart, ou]) => ({
    nom: `23/12 n° 14 « il y avait pas de preloading » : épisode suivant préparé ${ou}, et pas à la position de l épisode en cours`,
    jouer(lire) {
      const t = ouvrirTheatre({ lire, nom: 'as-preload-frame', autres: reprise(1185) });
      t.evt('loadedmetadata');
      const ts = horaires({ ending: { start: 1311, end: 1401 } });
      const commun = { episodeIndex: 22, hasNextEpisode: true, timestamps: ts, descriptor: { episode: 23, season: 2, malId: 1 }, preloadTargetStart: depart };
      t.regler(commun);
      t.lire(45);
      t.prepare = t.video.temps;
      t.ordre('ACTIVATE_PRELOADED', commun);
      t.lire(10);
      return t;
    },
    bon: (t) => Math.abs(t.prepare - depart) < 0.5 && Math.abs(t.video.temps - depart - 10) < 1.5
  }))
];
for (const p of avecReprise) {
  test(`avant : ${p.nom} → raté`, { skip: sansHistorique && 'étiquette v2.1.0 absente' }, () => assert.equal(p.bon(p.jouer(ancien)), false));
  test(`après : ${p.nom} → bon`, () => assert.equal(p.bon(p.jouer()), true));
}

// Épisode 21 : IntroDB et AniSkip disent ensemble 0:27 → 1:57, le vrai opening est à 1:25
const faux21 = { opening: { start: 27.4, end: 117.8, confidence: 0.96, source: 'consensus(introdb+aniskip)' } };
const vrai21 = { opening: { start: 85, end: 175.1, confidence: 0.97, source: 'consensus(introdb+anime-skip)' } };
const seules = (ts, plus = {}) => ({ ...horaires(ts), meta: { animeSkipVerified: false, ...plus } });
for (const [quand, lire, bon] of [['avant', ancien, false], ['après', undefined, true]]) {
  test(`${quand} : une base lente n a pas encore répondu, on ne saute pas 57 s d histoire`, { skip: !bon && sansHistorique && 'étiquette v2.1.0 absente' }, () => {
    const t = ouvrirTheatre({ lire });
    t.commencer(seules(faux21, { partial: true }));
    t.lire(35);
    const histoireVue = t.video.temps < 40;
    t.ordre('UPDATE_TIMESTAMPS', { episodeIndex: 5, timestamps: horaires(vrai21) });
    t.lire(60);
    assert.equal(histoireVue && t.annonces().length === 1 && t.video.temps > 175, bon);
  });
}

test('si la base lente ne répond jamais, les autres servent après 45 s', () => {
  const t = ouvrirTheatre();
  t.commencer(seules({ opening: { start: 60, end: 150, confidence: 0.96, source: 'consensus(introdb+aniskip)' } }, { partial: true }));
  t.lire(70);
  assert.deepEqual(t.annonces().map((a) => a.texte), ['Opening passé']);
});

test('la musique officielle reconnue corrige une base fausse avant qu elle fasse sauter', () => {
  const t = ouvrirTheatre();
  t.commencer(seules(faux21), { audioKinds: ['op'] });
  t.ordre('AUDIO_FOUND', { found: { segs: [] }, epoch: 0, endSec: 20 });
  t.lire(24);
  t.ordre('AUDIO_FOUND', { found: { segs: [] }, epoch: 0, endSec: 55 });
  t.lire(40);
  assert.deepEqual(t.annonces(), [], 'rien à 0:27');
  t.ordre('AUDIO_FOUND', { found: { segs: [{ kind: 'op', start: 85, end: 175, official: 'OP2v1', ber: 0.12 }] }, epoch: 0, endSec: 100 });
  t.lire(40);
  assert.equal(t.annonces().length, 1);
  assert.ok(Math.abs(t.annonces()[0].a - 174.8) < 0.5, `atterri à ${t.annonces()[0].a}`);
});

test('ending reconnu à l oreille avec presque deux minutes derrière : on va à la scène, pas à l épisode suivant', () => {
  const t = ouvrirTheatre();
  t.commencer(seules({ ending: { start: 1310.5, end: 1400.7, confidence: 0.8, source: 'aniskip' } }), { audioKinds: ['ed'] });
  t.aller(1200);
  t.ordre('AUDIO_FOUND', { found: { segs: [{ kind: 'ed', start: 1229.5, end: 1319.5, official: 'ED2v1', ber: 0.1 }] }, epoch: 0, endSec: 1245 });
  t.lire(45);
  assert.deepEqual(t.annonces().map((a) => a.texte), ['Ending passé']);
  assert.ok(t.video.temps > 1319 && t.suivant() === null);
});

test('l oreille connaît l opening de la saison et ne l entend pas là où une base le dit : un bouton, pas un saut', () => {
  const t = ouvrirTheatre();
  t.commencer(seules(faux21), { audioKinds: ['op'] });
  t.ordre('AUDIO_FOUND', { found: { segs: [] }, epoch: 0, endSec: 60 });
  t.lire(40);
  assert.equal(t.annonces().length, 0);
  assert.ok(t.recu.some((m) => m.event === 'SHOW_SKIP_PROMPT' && m.payload.label === 'Passer l’opening'));
});

test('s il touche au lecteur, c est lui qui décide : retour dans l ending juste après le saut', () => {
  const t = ouvrirTheatre();
  t.commencer(horaires(S2E22));
  t.aller(1215);
  t.lire(17);
  assert.ok(t.video.temps > 1319, 'le saut a eu lieu');
  t.toucher();
  t.aller(1290);
  t.lire(10);
  assert.ok(t.video.temps > 1298 && t.video.temps < 1303, `position ${t.video.temps}`);
});

test('horaires corrigés en route : pas de second saut là où il s est remis lui-même', () => {
  const t = ouvrirTheatre();
  t.commencer(horaires({ opening: { start: 27.4, end: 117.8 } }));
  t.lire(30);
  t.toucher('keydown', { key: 'ArrowLeft' });
  t.reculer(2);
  t.lire(2);
  t.ordre('UPDATE_TIMESTAMPS', { episodeIndex: 5, timestamps: horaires({ opening: { start: 85, end: 175.1 } }) });
  t.lire(10);
  assert.ok(t.video.temps < 125, `position ${t.video.temps}`);
});

test('épisode entier sans toucher à rien : résumé, opening, eyecatch, ending et scène, puis la suite', () => {
  const t = jouer(undefined, { ...S2E9, intermissions: [{ start: 696.9, end: 704.9 }], ...S2E22 }, (x) => x.lire(1430));
  assert.deepEqual(t.annonces().map((a) => a.texte), ['Résumé et opening passés', 'Eyecatch passé', 'Ending passé']);
  assert.equal(t.suivant().payload.reason, 'preview');
  assert.ok(Math.abs(t.suivant().a - 1400) < 1);
});

test('la suite est préchargée avant l ending, et demandée une seule fois', () => {
  const t = jouer(undefined, S2E22, (x) => { x.aller(1150); x.lire(300); });
  assert.equal(t.journal.filter((l) => l.e === 'suite_demandee').length, 1);
});

// 23/12, 11 h 15 à 11 h 54 : avec la 2.5.2, puis avec la version actuelle
const v252 = version('v2.5.2');
const deux = v252('manifest.json') === null ? [[undefined, true]] : [[v252, false], [undefined, true]];

test('23/12 11 h 54 « sa a affiché 0.5seconde l eyecatch » : 3x02, plus une seule image du logo', () => {
  for (const [lire, bon] of deux) {
    // La fiche dit 725 → 733 ; mesuré à l'image : 725,099 → 733,107
    const mesure = { start: 725.099, end: 733.107, source: 'ecoute', sharp: true };
    const t = ouvrirTheatre({ lire });
    t.commencer(bon ? horaires({ intermissions: [mesure] }) : { ...horaires({ intermissions: [{ start: 725, end: 733, source: 'anime-skip' }] }), meta: {} });
    t.aller(715);
    let logo = 0;
    for (let i = 0; i < 400; i++) {
      t.avancer(50);
      if (!t.video.seeking && t.video.temps >= 725.099 && t.video.temps < 733.107) logo += 0.05;
    }
    assert.equal(logo === 0, bon, `logo affiché ${logo.toFixed(2)} s`);
    assert.ok(t.video.temps > 733);
  }
});

test('23/12 11 h 29 « c allé la plutot que d avoir lancé » : arrivé tout seul sur un épisode, la lecture part', () => {
  for (const [lire, bon] of deux) {
    const t = ouvrirTheatre({ lire });
    t.regler({ timestamps: horaires({}), autoTransitioned: true });
    t.avancer(3000);
    assert.equal(!t.video.paused, bon);
  }
});

test('23/12 11 h 29 « et prechargé » : au dernier épisode, la saison suivante est préparée', () => {
  for (const [lire, bon] of deux) {
    const t = ouvrirTheatre({ lire });
    t.commencer(horaires(S2E22), { hasNextEpisode: false, hasNextSeason: true });
    t.aller(1150);
    t.lire(60);
    assert.equal(t.recu.some((m) => m.event === 'TRIGGER_PRELOAD_NEXT'), bon);
  }
});

test('Vidmoly, 2x25 : la vidéo cale un dixième avant sa fin sans dire « terminé », la suite part quand même', () => {
  for (const [lire, bon] of deux) {
    const t = ouvrirTheatre({ lire, duree: 1400.15 });
    t.commencer({ ...horaires({}), duration: 1400.15 });
    t.aller(1392);
    t.lire(8);
    t.video.pause();
    t.avancer(3000);
    assert.equal(Boolean(t.suivant()), bon);
  }
  // Une pause à lui, au même endroit, reste une pause
  const t = ouvrirTheatre({ duree: 1400.15 });
  t.commencer({ ...horaires({}), duration: 1400.15 });
  t.aller(1392);
  t.lire(7);
  t.toucher();
  t.video.pause();
  t.avancer(8000);
  assert.equal(t.suivant(), null);
});

test('arrivé tout seul, mais il a mis pause lui-même : la lecture n est pas relancée', () => {
  const t = ouvrirTheatre();
  t.regler({ timestamps: horaires({}), autoTransitioned: true });
  t.avancer(400);
  t.toucher();
  t.video.pause();
  t.avancer(5000);
  assert.equal(t.video.paused, true);
});

test('annuler (touche U) ramène au début du passage et ne le saute plus', () => {
  const t = jouer(undefined, S2E9, (x) => {
    x.lire(8);
    x.ordre('UNDO_SKIP', { ids: ['recap:0', 'opening:0', 'post-op-recap:0'], from: 1 });
    x.lire(60);
  });
  assert.ok(t.video.temps > 50 && t.video.temps < 70, `position ${t.video.temps}`);
});
