// 24/12 « pas de lecteur sd sur anime sama » : à 17 h 00, Vidmoly est tombé et le secours a pris VOE, que le site affiche
// en SD. Le vrai script de la page, dans node, face à un faux site. En vrai : tests/e2e/panne.mjs --panne sd.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { version } from './theatre.mjs';

const INFOS = { 'ansembed.net': { nom: 'Vidmoly', hd: true }, 'uqload.vc': { nom: 'Uqload', hd: true }, 'voe.sx': { nom: 'VOE', hd: false }, 'ok.ru': { nom: 'OK.ru' } };
const lien = (hote, n) => (hote ? `https://${hote}/e/${n}` : null);

// lecteurs : l'hôte de chaque ligne du menu ; saison : ceux de la saison suivante
function ouvrirPage({ lecteurs, episodes = 3, choisi = 0, saison = null, etiquette = null }) {
  const code = version(etiquette)('src/content/host-main.js');
  const canal = code.match(/const CHANNEL = '(\w+)'/)[1];
  const fen = new EventTarget();
  const menu = (n) => Object.assign(new EventTarget(), { options: Array.from({ length: n }, (_, i) => ({ text: `Episode ${i + 1}` })), selectedIndex: 0 });
  const elements = { selectEpisodes: menu(episodes), selectLecteurs: menu(lecteurs.length) };
  elements.selectLecteurs.selectedIndex = choisi;
  const reponses = new Map();
  const c = vm.createContext({
    console, Event, URL, AbortController, Map, Set, Promise, setTimeout: (f, ms) => setTimeout(f, ms).unref(), encodeURIComponent,
    document: Object.assign(new EventTarget(), { getElementById: (id) => elements[id] || null, querySelector: () => null }),
    location: { href: 'https://anime-sama.tv/catalogue/x/saison1/vostfr/', pathname: '/catalogue/x/saison1/vostfr/' },
    localStorage: { setItem() {} }, lecteursInfos: INFOS, epsMeta: {},
    addEventListener: fen.addEventListener.bind(fen),
    postMessage: (m) => { if (m.dir === 'from-main') reponses.get(m.reqId)?.(m.payload); },
    selectEpisode() {}, selectLecteur() {},
    fetch: async () => ({ text: async () => (saison || []).map((h, k) => `var eps${k + 1} = ${JSON.stringify([lien(h, 1)])};`).join('\n') })
  });
  c.window = c;
  lecteurs.forEach((h, k) => { c[`eps${k + 1}`] = Array.from({ length: episodes }, (_, i) => lien(h, i + 1)); });
  if (saison) c.ctSaisonSuivante = { url: '/catalogue/x/saison2/vostfr/', nom: 'Saison 2' };
  vm.runInContext(code, c);
  let n = 0;
  return {
    elements,
    demander: (action, payload) => new Promise((r) => {
      reponses.set(++n, r);
      const e = Object.assign(new Event('message'), { data: { channel: canal, dir: 'to-main', reqId: n, action, payload } });
      Object.defineProperty(e, 'source', { value: vm.runInContext('window', c) });
      fen.dispatchEvent(e);
    })
  };
}
const TROIS = ['uqload.vc', 'ansembed.net', 'voe.sx'];
const resoudre = (p, plus) => p.demander('RESOLVE_EPISODE', { episodeIndex: 1, preferredHostName: 'Vidmoly', fallbackPlayerIndex: 1, ...plus });

test('secours : Vidmoly et Uqload tombés, VOE n est pas pris, il est proposé', async () => {
  const p = ouvrirPage({ lecteurs: TROIS, choisi: 1 });
  assert.equal((await resoudre(p, { avoid: [1] })).playerName, 'Uqload');
  const r = await resoudre(p, { avoid: [0, 1] });
  assert.equal(r.ok, false);
  assert.equal(JSON.stringify(r.sd), '{"playerIndex":2,"playerName":"VOE"}');
  assert.equal((await resoudre(p, { avoid: [0, 1], pick: 2 })).playerName, 'VOE');
});

test('VOE en premier dans le menu : le secours passe devant, chez un lecteur HD', async () => {
  const r = await resoudre(ouvrirPage({ lecteurs: ['voe.sx', 'ansembed.net', 'uqload.vc'], choisi: 1 }), { avoid: [1] });
  assert.equal(r.playerName, 'Uqload');
});

test('il regarde VOE, choisi par lui : relancé sur VOE, mais la suite revient en HD', async () => {
  const p = ouvrirPage({ lecteurs: TROIS, choisi: 2 });
  assert.equal((await resoudre(p, { preferredHostName: 'VOE', fallbackPlayerIndex: 2, keep: 2 })).playerName, 'VOE');
  assert.equal((await resoudre(p, { preferredHostName: 'VOE', fallbackPlayerIndex: 2 })).playerName, 'Uqload');
  await p.demander('ADVANCE_NORMAL', { preferredHostName: 'VOE' });
  assert.equal(p.elements.selectLecteurs.selectedIndex, 0);
});

test('ancien lecteur préféré en SD : plus jamais remis à l ouverture, et une page qui s ouvre sur VOE repasse en HD', async () => {
  const hd = ouvrirPage({ lecteurs: TROIS, choisi: 1 });
  await hd.demander('APPLY_PREFERRED_PLAYER', { preferredHostName: 'VOE' });
  assert.equal(hd.elements.selectLecteurs.selectedIndex, 1);
  const sd = ouvrirPage({ lecteurs: TROIS, choisi: 2 });
  assert.equal((await sd.demander('GET_SNAPSHOT')).playerSd, true);
  await sd.demander('APPLY_PREFERRED_PLAYER', {});
  assert.equal(sd.elements.selectLecteurs.selectedIndex, 0);
});

test('saison suivante : jamais VOE s il y a mieux ; seule, elle est proposée', async () => {
  const suite = (lecteurs) => resoudre(ouvrirPage({ lecteurs: TROIS, saison: lecteurs }), { episodeIndex: 0, nextSeason: true, preferredHostName: 'Earnvids' });
  assert.equal((await suite(['voe.sx', 'ansembed.net'])).playerName, 'Vidmoly');
  const r = await suite(['voe.sx']);
  assert.equal(r.ok, false);
  assert.equal(r.sd.playerName, 'VOE');
  assert.equal(r.season.total, 1);
});

test('la suite seulement en SD : dit avant de toucher à quoi que ce soit', async () => {
  const p = ouvrirPage({ lecteurs: ['voe.sx'] });
  assert.equal((await p.demander('ONLY_SD', { episodeIndex: 1 })).sd.playerName, 'VOE');
  assert.equal(p.elements.selectEpisodes.selectedIndex, 0);
  assert.equal((await ouvrirPage({ lecteurs: TROIS }).demander('ONLY_SD', { episodeIndex: 1 })).sd, null);
});

test('lecteur sans pastille : pris après les HD, et plus du tout une fois vu en 480', async () => {
  const p = ouvrirPage({ lecteurs: ['ok.ru', 'ansembed.net'], choisi: 1 });
  assert.equal((await resoudre(p, { preferredHostName: null, fallbackPlayerIndex: -1 })).playerName, 'Vidmoly');
  const r = await resoudre(p, { avoid: [1] });
  assert.equal(r.playerName, 'OK.ru');
  assert.equal(r.hd, null);
  await p.demander('PLAYER_SEEN', { playerName: 'OK.ru', height: 480 });
  assert.equal((await resoudre(p, { avoid: [1] })).sd.playerName, 'OK.ru');
});

test('avant : la 2.7.2 prenait VOE', async (t) => {
  if (!version('v2.7.2')('src/content/host-main.js')) return t.skip('étiquette absente');
  const p = ouvrirPage({ lecteurs: TROIS, choisi: 1, etiquette: 'v2.7.2' });
  assert.equal((await resoudre(p, { avoid: [0, 1] })).playerName, 'VOE');
});
