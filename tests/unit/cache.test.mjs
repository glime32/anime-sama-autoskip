// Un générique trouvé à l'oreille pendant que la préparation de la saison range ses résultats : les deux restent.
import test from 'node:test';
import assert from 'node:assert/strict';

// Comme le vrai : chaque lecture rend une copie, tout prend un tour, et écrire est plus lent
const disque = {};
const tour = (ms = 1) => new Promise((r) => setTimeout(r, ms));
globalThis.chrome = { storage: { local: {
  async get(k) { await tour(); return structuredClone(k in disque ? { [k]: disque[k] } : {}); },
  async set(o) { const c = structuredClone(o); await tour(4); Object.assign(disque, c); },
  async remove(l) { await tour(); for (const k of [l].flat()) delete disque[k]; }
} } };
const { saveAudioVerifiedSegment, setCachedTimestampsBatch, getCachedTimestamps, clearTimestampCache } = await import('../../src/shared/storage.js');

const op = { start: 60, end: 150, official: true };
const bases = (n) => ({ key: `s:e${n}`, data: { introDb: { n } } });

test("l'oreille et les bases écrivent en même temps, dans les deux ordres", async () => {
  for (const oreilleDabord of [true, false]) {
    await clearTimestampCache();
    const ecrire = [() => saveAudioVerifiedSegment('s:e1', 'op', op), () => setCachedTimestampsBatch([bases(1), bases(2)])];
    await Promise.all((oreilleDabord ? ecrire : ecrire.reverse()).map((f) => f()));
    const un = await getCachedTimestamps('s:e1');
    assert.equal(un?.audioVerified?.op?.start, 60, 'le générique entendu est effacé');
    assert.deepEqual(un.introDb, { n: 1 }, 'les bases sont effacées');
    assert.ok(await getCachedTimestamps('s:e2'));
  }
});

test('deux passages entendus en même temps restent tous les deux, et la réponse dit lequel est neuf', async () => {
  await clearTimestampCache();
  const neufs = await Promise.all([saveAudioVerifiedSegment('s:e1', 'op', op), saveAudioVerifiedSegment('s:e1', 'ed', { start: 1300, end: 1390 }), saveAudioVerifiedSegment('s:e1', 'op', op)]);
  assert.deepEqual(neufs, [true, true, false]);
  assert.deepEqual(Object.keys((await getCachedTimestamps('s:e1')).audioVerified).sort(), ['ed', 'op']);
});

test("vider le cache pendant une écriture ne ramène rien d'ancien, et une écriture ratée ne bloque pas les suivantes", async () => {
  await setCachedTimestampsBatch([bases(3)]);
  await Promise.all([saveAudioVerifiedSegment('s:e9', 'op', op), clearTimestampCache()]);
  assert.equal(await getCachedTimestamps('s:e3'), null);
  const { set } = chrome.storage.local;
  chrome.storage.local.set = async () => { throw new Error('disque plein'); };
  await assert.rejects(setCachedTimestampsBatch([bases(4)]));
  chrome.storage.local.set = set;
  await setCachedTimestampsBatch([bases(5)]);
  assert.ok(await getCachedTimestamps('s:e5'));
});
