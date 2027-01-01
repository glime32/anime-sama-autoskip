// Ce qu'il a regardé, et les sauts qu'il a défaits : gardés, réunis, et relus pour décider d'une répétition.
import test from 'node:test';
import assert from 'node:assert/strict';

const disque = {};
globalThis.chrome = { storage: { local: {
  get: async (k) => (k in disque ? { [k]: structuredClone(disque[k]) } : {}),
  set: async (o) => { Object.assign(disque, structuredClone(o)); },
  remove: async (l) => { for (const k of [l].flat()) delete disque[k]; }
} } };
const { applyWatched, noteWatched, noteWrong } = await import('../../src/background/watched.js');
const { createViewing, merge, presumedSeen } = globalThis.asViewing;
const cle = 'mha:s3:vostfr';
const horaires = () => ({ meta: {}, repeats: [{ kind: 'post-op-recap', start: 117, end: 149, from: { ep: 18, at: 1362 } }] });

test('morceaux regardés réunis, même dans le désordre', () => {
  assert.deepEqual(merge([[30, 40], [0, 10], [10.5, 20]]), [[0, 20], [30, 40]]);
});

test('24/12 : un épisode d avant compte comme vu, sauf arrêt avant la scène ou scène sautée', () => {
  assert.ok(presumedSeen(undefined, 1171, 1181), 'rien de noté');
  assert.ok(presumedSeen([[900, 1430]], 100, 130), 'regardé avant les notes');
  assert.ok(presumedSeen([[0, 1430]], 1171, 1181));
  assert.ok(!presumedSeen([[0, 1253]], 1362, 1394), 'arrêté avant');
  assert.ok(!presumedSeen([[0, 600], [700, 1430]], 620, 650), 'sautée');
});

test('3x25 préparé pendant le 3x24 : sa fin, pas encore jouée, ne passe pas pour manquée', async () => {
  await noteWatched({ listenKey: cle, episode: 24, ranges: [[0, 1225]] });
  const f = () => ({ meta: {}, repeats: [{ kind: 'recap', start: 0, end: 35, from: { ep: 24, at: 1269.7 } }] });
  const [prepare, arrive] = [f(), f()];
  await applyWatched(prepare, cle, 25, true);
  await applyWatched(arrive, cle, 25);
  assert.deepEqual([prepare.repeats[0].seen, arrive.repeats[0].seen], [true, false]);
});

test('5x01 : ce qui est noté du 4x25 décide, pas ce qui est noté du 5x25', async () => {
  const [s4, s5] = ['mha:s4:vostfr', 'mha:s5:vostfr'];
  const f = () => ({ meta: {}, repeats: [{ kind: 'recap', start: 20, end: 33, from: { saison: 4, ep: 25, at: 637 } }] });
  const vu = async (ahead) => { const x = f(); await applyWatched(x, s5, 1, ahead); return x.repeats[0].seen; };
  await noteWatched({ listenKey: s5, episode: 25, ranges: [[0, 100]] });
  assert.equal(await vu(), true, 'rien de noté du 4x25');
  await noteWatched({ listenKey: s4, episode: 25, ranges: [[0, 600]] });
  assert.deepEqual([await vu(), await vu(true)], [false, true], 'arrêté avant ; ou encore en train de le regarder');
  await noteWatched({ listenKey: s4, episode: 25, ranges: [[600, 1300]] });
  assert.equal(await vu(), true);
});

// Une lecture jouée au quart de seconde, comme le lecteur la donne
function lecture() {
  const morceaux = [];
  const s = { t: 0, ms: 0, how: { rate: 1, visible: true, muted: false }, morceaux };
  const v = createViewing(({ from, to, ...how }) => morceaux.push([Math.round(from * 10) / 10, Math.round(to * 10) / 10, how]), () => s.ms);
  s.lire = (secondes) => { for (let i = 0; i < secondes * 4; i++) { s.ms += 250; s.t += 0.25 * s.how.rate; v.tick(s.t, { ...s.how }); } return s; };
  s.attendre = (ms) => { s.ms += ms; return s; };
  s.sauter = (vers) => { v.stop(); s.t = vers; return s; };
  s.pause = () => { v.stop(s.t); return s; };
  s.bornes = () => morceaux.map(([a, b]) => [a, b]);
  return s;
}

test('journal de ce qu il regarde : saut, pause, vitesse, onglet caché, au dixième', () => {
  const s = lecture();
  s.lire(10).attendre(100).sauter(100);
  s.lire(5).pause();
  s.attendre(60000).lire(2);
  s.how = { ...s.how, rate: 2 };
  s.lire(3);
  s.how = { ...s.how, visible: false };
  s.lire(1).pause();
  assert.deepEqual(s.bornes(), [[0.3, 10.1], [100.3, 105], [105.3, 107.5], [107.5, 113.5], [113.5, 115]]);
  assert.deepEqual(s.morceaux.map((m) => [m[2].rate, m[2].visible]), [[1, true], [1, true], [1, true], [2, true], [2, false]]);
});

test('journal : écrit au moins chaque minute, et un déplacement jamais annoncé ne compte pas comme vu', () => {
  const s = lecture().lire(150);
  assert.deepEqual(s.bornes().slice(0, 2), [[0.3, 60.3], [60.3, 120.3]]);
  s.t = 700;
  s.lire(1).pause();
  assert.deepEqual(s.bornes().at(-2)[1], 150);
  assert.ok(s.bornes().at(-1)[0] >= 700);
});

test('fin du 3x18 jamais vue : la répétition du 3x19 reste ; vue, elle peut être sautée', async () => {
  await noteWatched({ listenKey: cle, episode: 18, ranges: [[0, 1253]] });
  let f = horaires();
  await applyWatched(f, cle, 19);
  assert.equal(f.repeats[0].seen, false);
  await noteWatched({ listenKey: cle, episode: 18, ranges: [[1343, 1401]] });
  f = horaires();
  await applyWatched(f, cle, 19);
  assert.equal(f.repeats[0].seen, true);
});

test('un résumé défait au 3x19 ne se saute plus au 3x20 ; un opening défait, seulement au 3x19', async () => {
  await noteWrong({ listenKey: cle, episode: 19, kinds: ['post-op-recap', 'opening'] });
  const f = horaires();
  await applyWatched(f, cle, 19);
  assert.deepEqual(f.meta.wrong, ['post-op-recap', 'opening']);
  await applyWatched(f, cle, 20);
  assert.deepEqual(f.meta.wrong, ['post-op-recap']);
  await applyWatched(f, cle, 21);
  assert.deepEqual(f.meta.wrong, []);
});
