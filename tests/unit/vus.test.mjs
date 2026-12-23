// Ce qu'il a regardé, et les sauts qu'il a défaits : gardés, réunis, et relus pour décider d'une répétition.
import test from 'node:test';
import assert from 'node:assert/strict';

const disque = {};
globalThis.chrome = { storage: { local: {
  get: async (k) => (k in disque ? { [k]: structuredClone(disque[k]) } : {}),
  set: async (o) => { Object.assign(disque, structuredClone(o)); },
  remove: async (l) => { for (const k of [l].flat()) delete disque[k]; }
} } };
const { applyWatched, covered, merge, noteWatched, noteWrong } = await import('../../src/background/watched.js');
const cle = 'mha:s3:vostfr';
const horaires = () => ({ meta: {}, repeats: [{ kind: 'post-op-recap', start: 117, end: 149, from: { ep: 18, at: 1362 } }] });

test('morceaux regardés réunis, même dans le désordre', () => {
  assert.deepEqual(merge([[30, 40], [0, 10], [10.5, 20]]), [[0, 20], [30, 40]]);
  assert.ok(covered([[0, 100]], 5, 90) && !covered([[0, 50]], 5, 90) && !covered(undefined, 0, 10));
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
