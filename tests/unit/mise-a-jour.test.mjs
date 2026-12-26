// Une version neuve arrive : jamais pendant une vidéo, et sans rien perdre de ce qui vient d'être regardé.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ouvrirTheatre, version } from './theatre.mjs';

const lire = version(null);
const EPISODE = 'https://anime-sama.tv/catalogue/x/saison1/vostfr/';
const HEURE = 3600 * 1000;

// Le vrai open-player.js, face à des onglets ; il ne reçoit jamais leur adresse, seulement ceux que le navigateur a triés
const session = {};
let onglets = [];
let externe = null;
globalThis.chrome = {
  runtime: { getManifest: () => JSON.parse(lire('manifest.json')), onMessageExternal: { addListener: (f) => { externe = f; } } },
  storage: { session: { get: async (k) => ({ [k]: session[k] }), set: async (o) => void Object.assign(session, o) } },
  tabs: { query: async ({ url }) => onglets.filter((o) => url.some((m) => new RegExp(`^${m.replace(/[.]/g, '\\.').replace(/[*]/g, '.*')}$`).test(o.url))).map(({ url: _, ...reste }) => reste) }
};
const { playerHeard } = await import('../../src/background/open-player.js');
const demander = (message) => new Promise((r) => { if (externe(message, { id: 'autre' }, r) !== true) r(undefined); });

// sonner() : l'alarme de cinq minutes. chez : AutoSkip lui-même, ou une autre extension qui l'interroge
async function chargerRecharge({ chez = 'autoskip', surDisque = '2.0.1' } = {}) {
  let recharges = 0;
  const demandes = [];
  const alarmes = [];
  const chrome = {
    runtime: {
      getURL: (f) => `chrome-extension://x/${f}`, getManifest: () => ({ version: '2.0.0' }), reload: () => recharges++, onInstalled: { addListener() {} },
      sendMessage: async (id, m) => { demandes.push([id, m]); if (chez === 'sans AutoSkip') throw new Error('Could not establish connection. Receiving end does not exist.'); return demander(m); }
    },
    alarms: { get: async () => null, create() {}, onAlarm: { addListener: (f) => alarmes.push(f) } },
    tabs: { query: async () => [] }
  };
  const c = vm.createContext({ chrome, fetch: async () => ({ json: async () => ({ version: surDisque }) }), Date, Map, Set });
  if (chez === 'autoskip') c.attendreRecharge = globalThis.attendreRecharge;
  vm.runInContext(lire('src/background/recharge-seule.js'), c);
  const calme = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  await calme();
  return { recharges: () => recharges, demandes, sonner: async () => { alarmes.forEach((f) => f({ name: 'recharge-seule' })); await calme(); } };
}

for (const chez of ['autoskip', 'une autre extension']) {
  test(`version neuve, ${chez} : attend pendant l'épisode et pendant la pause, part quand la page est fermée`, async () => {
    const onglet = { url: EPISODE, audible: true };
    onglets = [onglet];
    await playerHeard();
    const r = await chargerRecharge({ chez });
    onglet.audible = false;
    await r.sonner();
    assert.equal(r.recharges(), 0);
    onglets = [];
    await r.sonner();
    assert.equal(r.recharges(), 1);
  });
}

test('en pause depuis plus de quatre heures : elle part ; en lecture depuis plus longtemps : non', async () => {
  onglets = [{ url: EPISODE, audible: false }];
  session.as_lecteur_vu = Date.now() - 3.9 * HEURE;
  assert.equal((await chargerRecharge()).recharges(), 0);
  session.as_lecteur_vu = Date.now() - 4.1 * HEURE;
  assert.equal((await chargerRecharge()).recharges(), 1);
  onglets = [{ url: EPISODE, audible: true }];
  assert.equal((await chargerRecharge()).recharges(), 0);
});

test('page déchargée, ou vidéo d un autre site : rien n attend', async () => {
  await playerHeard();
  onglets = [{ url: EPISODE, audible: false, discarded: true }, { url: 'https://exemple.test/', audible: true }];
  assert.equal((await chargerRecharge()).recharges(), 1);
});

test('AutoSkip absent ou trop ancien : l autre extension se recharge ; même version : elle ne demande rien', async () => {
  onglets = [{ url: EPISODE, audible: true }];
  const seule = await chargerRecharge({ chez: 'sans AutoSkip' });
  assert.deepEqual([seule.recharges(), seule.demandes], [1, [['ioappboflhehapjnmelbjjnefpglopec', 'lecteur ouvert ?']]]);
  const pareille = await chargerRecharge({ chez: 'une autre extension', surDisque: '2.0.0' });
  assert.deepEqual([pareille.recharges(), pareille.demandes], [0, []]);
});

test('les autres extensions apprennent oui ou non, et rien à une autre question', async () => {
  onglets = [{ url: EPISODE, audible: true }];
  assert.equal(await demander('lecteur ouvert ?'), true);
  onglets = [];
  assert.equal(await demander('lecteur ouvert ?'), false);
  for (const m of [{ type: 'AS_CLEAR_CACHE' }, 'autre', null]) assert.equal(await demander(m), undefined);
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
