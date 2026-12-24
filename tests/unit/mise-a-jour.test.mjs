// Une version neuve arrive : jamais pendant une vidéo, et sans rien perdre de ce qui vient d'être regardé.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ouvrirTheatre, version } from './theatre.mjs';

const lire = version(null);
const attente = lire('src/background/service-worker.js').match(/^globalThis\.attendreRecharge = .*$/m)[0];

async function chargerRecharge(onglets, surDisque = '2.0.1') {
  let recharges = 0;
  const alarmes = [];
  const chrome = {
    runtime: { getURL: (f) => `chrome-extension://x/${f}`, getManifest: () => ({ version: '2.0.0' }), reload: () => recharges++, onInstalled: { addListener() {} } },
    alarms: { get: async () => null, create() {}, onAlarm: { addListener: (f) => alarmes.push(f) } },
    tabs: { query: async ({ audible } = {}) => onglets.filter((t) => !audible || t.audible) }
  };
  const c = vm.createContext({ chrome, fetch: async () => ({ json: async () => ({ version: surDisque }) }), Date, Map, Set });
  vm.runInContext(lire('src/background/recharge-seule.js'), c);
  vm.runInContext(attente, c);
  const calme = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  await calme();
  return { recharges: () => recharges, sonner: async () => { alarmes.forEach((f) => f({ name: 'recharge-seule' })); await calme(); } };
}

test('version neuve pendant un épisode : elle attend, puis se charge à la pause', async () => {
  const onglet = { url: 'https://anime-sama.tv/catalogue/x/saison1/vostfr/', audible: true };
  const r = await chargerRecharge([onglet]);
  await r.sonner();
  assert.equal(r.recharges(), 0);
  onglet.audible = false;
  await r.sonner();
  assert.equal(r.recharges(), 1);
});

test('du son ailleurs ne retient pas la mise à jour ; même version, rien', async () => {
  assert.equal((await chargerRecharge([{ url: 'https://exemple.test/', audible: true }])).recharges(), 1);
  assert.equal((await chargerRecharge([], '2.0.0')).recharges(), 0);
});

test('le script remplacé en pleine lecture donne son dernier morceau au nouveau', () => {
  const t = ouvrirTheatre();
  t.commencer({ duration: 1430, intermissions: [], repeats: [], meta: { analysed: true, measured: true } }, { episodeIndex: 3, descriptor: { episode: 4, season: 1, malId: 1, listenKey: 'x:s1:vostfr' } });
  t.lire(30);
  t.remplacer();
  t.regler({ timestamps: null, episodeIndex: 3, descriptor: { episode: 4, season: 1, malId: 1, listenKey: 'x:s1:vostfr' } });
  t.lire(30);
  t.video.pause();
  const l = t.journal.filter((x) => x.e === 'vu').map((x) => [x.ep, x.de, x.a]);
  assert.equal(l.length, 2, JSON.stringify(l));
  assert.ok(l[0][2] >= 29.7 && l[1][1] - l[0][2] < 1 && l[1][2] >= 59.5, JSON.stringify(l));
  assert.ok(l.every(([ep]) => ep === 4));
});
