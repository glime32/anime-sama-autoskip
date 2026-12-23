// Canon ou filler : lecture de la liste, calage de la saison par sa date, et silence dès qu'il y a un doute
import test from 'node:test';
import assert from 'node:assert/strict';
import { episodeKind, nameKey, parseEpisodes, parseShows, seasonStart } from '../../src/catalog/filler.js';

const ligne = (n, type, date) => `<tr class="x odd" id="eps-${n}"><td class="Number">${n}</td><td class="Title"><a href="/shows/a/b" rel="nofollow">L&#039;${n}</a></td><td class="Type"><span>${type}</span></td><td class="Date">${date}</td> </tr>`;
const MHA = [ligne(1, 'Manga Canon', '2016-04-03'), ligne(38, 'Manga Canon', '2017-09-30'), ligne(39, 'Filler', '2018-04-07'), ligne(40, 'Manga Canon', '2018-04-14'), ligne(54, 'Mixed Canon/Filler', '2018-07-28'), ligne(55, 'Anime Canon', '2018-08-04')].join('\n');
const LISTE = '<li><a href="/shows/my-hero-academia-movies">My Hero Academia Films</a></li><li><a href="/shows/my-hero-academia">My Hero Academia (Boku no Hero Academia)</a></li>';

// Un faux réseau, qui compte les demandes
function monde({ debut = { year: 2018, month: 4, day: 7 }, nom = 'My Hero Academia Season 3', panne = false } = {}) {
  const demandes = [];
  const garde = {};
  globalThis.chrome = { storage: { local: { async get(k) { return { [k]: structuredClone(garde[k]) }; }, async set(o) { Object.assign(garde, structuredClone(o)); } } } };
  globalThis.fetch = async (url) => {
    demandes.push(String(url));
    if (panne) return { ok: false, status: 503 };
    if (url.includes('anilist')) return { ok: true, json: async () => ({ data: { Media: { startDate: debut, title: { english: null, romaji: nom }, synonyms: [] } } }) };
    return { ok: true, text: async () => (url.endsWith('/shows') ? LISTE : MHA) };
  };
  return demandes;
}
const ep = (episode, plus = {}) => ({ malId: 36456, title: 'My Hero Academia', slug: 'my-hero-academia', season: 3, episode, episodeIndex: episode - 1, ...plus });

test('23/12 « si l episode actuel est filler anime canon ou canon » : la 3x01 est le 39, un filler', async () => {
  const demandes = monde();
  assert.deepEqual(await episodeKind(ep(1)), { kind: 'filler', number: 39 });
  assert.deepEqual(await episodeKind(ep(2)), { kind: 'canon', number: 40 });
  assert.deepEqual(await episodeKind(ep(16)), { kind: 'mixte', number: 54 });
  assert.deepEqual(await episodeKind(ep(17)), { kind: 'anime', number: 55 });
  assert.equal(demandes.length, 3, 'une date, une liste, une page : rien de plus pour toute la saison');
});

test('rien trouvé, date inconnue, panne ou série renumérotée : rien d écrit', async () => {
  monde({ nom: 'Sousou no Frieren' });
  assert.equal(await episodeKind(ep(1, { title: 'Frieren', slug: 'frieren', malId: 52991 })), null);
  monde({ debut: { year: 2018, month: 4, day: null } });
  assert.equal(await episodeKind(ep(1, { malId: 1 })), null);
  monde({ debut: { year: 2020, month: 1, day: 1 } });
  assert.equal(await episodeKind(ep(1, { malId: 2 })), null);
  monde({ panne: true });
  assert.equal(await episodeKind(ep(1, { malId: 3 })), null);
  monde({ debut: { year: 2016, month: 4, day: 3 } });
  assert.equal(await episodeKind(ep(1, { malId: 4 })), null, 'saison 3 qui aurait la date de la première : numéros inconnus');
  assert.deepEqual(await episodeKind(ep(38, { malId: 4, episodeIndex: 0 })), { kind: 'canon', number: 38 }, 'mais « Episode 38 » en tête de liste est un vrai numéro');
});

test('noms : saison, ponctuation et autre nom entre parenthèses', () => {
  assert.equal(nameKey('My Hero Academia Season 3'), nameKey('My Hero Academia'));
  assert.equal(nameKey('Haikyuu!!'), nameKey('Haikyu!!'));
  assert.equal(nameKey('JUJUTSU KAISEN 2nd Season'), nameKey('Jujutsu Kaisen'));
  assert.notEqual(nameKey('My Hero Academia Films'), nameKey('My Hero Academia'));
  assert.deepEqual(parseShows(LISTE)[1], { slug: 'my-hero-academia', main: 'myheroacademia', other: 'bokunoheroacademia' });
  assert.equal(parseEpisodes(MHA).length, 6);
  assert.equal(seasonStart(parseEpisodes(MHA), '2018-04-05'), 39);
  assert.equal(seasonStart(parseEpisodes(MHA), '2018-04-01'), null);
});
