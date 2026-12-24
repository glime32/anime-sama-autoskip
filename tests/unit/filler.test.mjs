// Canon ou filler : lecture de la liste, calage de la saison par sa date, et silence dès qu'il y a un doute
import test from 'node:test';
import assert from 'node:assert/strict';
import { episodeKind, nameKey, parseEpisodes, parseShows, seasonStart } from '../../src/catalog/filler.js';

const ligne = (n, type, date) => `<tr class="x odd" id="eps-${n}"><td class="Number">${n}</td><td class="Title"><a href="/shows/a/b" rel="nofollow">L&#039;${n}</a></td><td class="Type"><span>${type}</span></td><td class="Date">${date}</td> </tr>`;
const MHA = [ligne(1, 'Manga Canon', '2016-04-03'), ligne(38, 'Manga Canon', '2017-09-30'), ligne(39, 'Filler', '2018-04-07'), ligne(40, 'Manga Canon', '2018-04-14'), ligne(54, 'Mixed Canon/Filler', '2018-07-28'), ligne(55, 'Anime Canon', '2018-08-04')].join('\n');
const LISTE = '<li><a href="/shows/my-hero-academia-movies">My Hero Academia Films</a></li><li><a href="/shows/my-hero-academia">My Hero Academia (Boku no Hero Academia)</a></li>';

// Un faux réseau, qui compte les demandes
function monde({ debut = { year: 2018, month: 4, day: 7 }, nom = 'My Hero Academia Season 3', panne = false, mal = '', malMuet = false } = {}) {
  const demandes = [];
  const garde = {};
  globalThis.chrome = { storage: { local: { async get(k) { return { [k]: structuredClone(garde[k]) }; }, async set(o) { Object.assign(garde, structuredClone(o)); } } } };
  globalThis.fetch = async (url) => {
    demandes.push(String(url));
    if (panne) return { ok: false, status: 503 };
    if (url.includes('anilist')) return { ok: true, json: async () => ({ data: { Media: { startDate: debut, title: { english: null, romaji: nom }, synonyms: [] } } }) };
    if (url.includes('myanimelist')) { if (malMuet === 404) return { ok: false, status: 404 }; if (malMuet) throw new Error('muet'); return { ok: true, text: async () => mal }; }
    return { ok: true, text: async () => (url.endsWith('/shows') ? LISTE : MHA) };
  };
  return demandes;
}
const ep = (episode, plus = {}) => ({ malId: 36456, title: 'My Hero Academia', slug: 'my-hero-academia', season: 3, episode, episodeIndex: episode - 1, ...plus });

test('23/12 « si l episode actuel est filler anime canon ou canon » : la 3x01 est le 39, un filler', async () => {
  const demandes = monde();
  const liste = (kind, number) => ({ kind, number, from: 'animefillerlist.com' });
  assert.deepEqual(await episodeKind(ep(1)), liste('filler', 39));
  assert.deepEqual(await episodeKind(ep(2)), liste('canon', 40));
  assert.deepEqual(await episodeKind(ep(16)), liste('mixte', 54));
  assert.deepEqual(await episodeKind(ep(17)), liste('anime', 55));
  assert.equal(demandes.length, 3, 'une date, une liste, une page : rien de plus pour toute la saison');
});

test('aucune source, date inconnue ou série renumérotée : « pas d info » ; site muet : rien', async () => {
  monde({ nom: 'Sousou no Frieren' });
  assert.deepEqual(await episodeKind(ep(1, { title: 'Frieren', slug: 'frieren', malId: 52991 })), { kind: 'inconnu' });
  monde({ debut: { year: 2018, month: 4, day: null } });
  assert.deepEqual(await episodeKind(ep(1, { malId: 1 })), { kind: 'inconnu' });
  monde({ debut: { year: 2020, month: 1, day: 1 } });
  assert.deepEqual(await episodeKind(ep(1, { malId: 2 })), { kind: 'inconnu' });
  monde({ panne: true });
  assert.equal(await episodeKind(ep(1, { malId: 3 })), null, 'une panne n est pas un manque d info');
  monde({ nom: 'Sousou no Frieren', malMuet: true });
  assert.equal(await episodeKind(ep(1, { title: 'Frieren', slug: 'frieren', malId: 52991 })), null);
  monde({ nom: 'Sousou no Frieren', malMuet: 404 });
  assert.deepEqual(await episodeKind(ep(1, { title: 'Frieren', slug: 'frieren', malId: 52991 })), { kind: 'inconnu' }, 'page absente : le site a répondu');
  monde({ debut: { year: 2016, month: 4, day: 3 } });
  assert.deepEqual(await episodeKind(ep(1, { malId: 4 })), { kind: 'inconnu' }, 'saison 3 qui aurait la date de la première : numéros inconnus');
  assert.equal((await episodeKind(ep(38, { malId: 4, episodeIndex: 0 }))).number, 38, 'mais « Episode 38 » en tête de liste est un vrai numéro');
  assert.equal(await episodeKind(ep(1, { mediaType: 'movie' })), null, 'un film : la question ne se pose pas');
  assert.deepEqual(await episodeKind(ep(1, { malId: null })), { kind: 'inconnu' });
});

const rang = (n, marque = '') => `<tr class="episode-list-data"> <td class="episode-number nowrap" data-raw="${n}">${n}</td> <td class="episode-title fs12"><a href="#">Un titre de Filler</a>${marque ? ` <span class="icon-episode-type-bg">${marque}</span>` : ''}</td></tr>`;

test('« pour tout les anime » : hors de la liste, MyAnimeList marque fillers et résumés, et ne dit jamais canon', async () => {
  const demandes = monde({ nom: 'World Trigger', mal: [rang(1), rang(2, 'Filler'), rang(3, 'Recap')].join('\n') });
  const wt = (n) => episodeKind(ep(n, { title: 'World Trigger', slug: 'world-trigger', malId: 24405, season: 1 }));
  assert.deepEqual(await wt(2), { kind: 'filler', number: 2, listed: true, from: 'MyAnimeList' });
  assert.deepEqual(await wt(3), { kind: 'resume', number: 3, listed: true, from: 'MyAnimeList' });
  assert.deepEqual(await wt(1), { kind: 'inconnu', number: 1, listed: true, from: 'MyAnimeList' });
  assert.equal(demandes.filter((u) => u.includes('myanimelist')).length, 1, 'une seule page pour toute la saison');
  assert.deepEqual(await wt(4), { kind: 'inconnu' });
});

test('même nom, deux séries : celle où la date tombe juste ; avant-première à six jours : trouvée', () => {
  assert.deepEqual(parseShows('<a href="/shows/a">Fruits Basket (2019)</a><a href="/shows/b">Rurouni Kenshin (2023) (Rurouni Kenshin: Meiji Kenkaku Romantan (2023))</a>'), [
    { slug: 'a', main: 'fruitsbasket', other: '' }, { slug: 'b', main: 'rurounikenshin', other: 'rurounikenshinmeijikenkakuromantan' }]);
  const debut = (...dates) => seasonStart(parseEpisodes(dates.map((d, i) => ligne(i + 1, 'Manga Canon', d)).join('')), '2012-07-08');
  assert.equal(debut('2012-07-14', '2012-07-21'), 1);
  assert.equal(debut('2012-02-22', '2012-07-14', '2012-07-21'), 1, 'Sword Art Online : le premier porte la date de l avant-première');
  assert.equal(debut('2011-01-01', '2011-01-08', '2012-07-14'), null, 'plus loin dans la liste : on ne devine pas');
});

test('noms : saison, ponctuation et autre nom entre parenthèses', () => {
  assert.equal(nameKey('My Hero Academia Season 3'), nameKey('My Hero Academia'));
  assert.equal(nameKey('Haikyuu!!'), nameKey('Haikyu!!'));
  assert.equal(nameKey('JUJUTSU KAISEN 2nd Season'), nameKey('Jujutsu Kaisen'));
  assert.notEqual(nameKey('My Hero Academia Films'), nameKey('My Hero Academia'));
  assert.deepEqual(parseShows(LISTE)[1], { slug: 'my-hero-academia', main: 'myheroacademia', other: 'bokunoheroacademia' });
  assert.equal(parseEpisodes(MHA).length, 6);
  assert.equal(seasonStart(parseEpisodes(MHA), '2018-04-05'), 39);
  assert.equal(seasonStart(parseEpisodes(MHA), '2018-03-20'), null);
});
