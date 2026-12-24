// Un épisode vient-il du manga ? D'après animefillerlist.com : canon, anime canon, mixte ou filler. La liste numérote
// d'un trait toutes les saisons ; on y place la saison par sa date de première diffusion (AniList), jamais au jugé.
// Elle ne connaît que 370 séries : ailleurs, MyAnimeList marque les fillers et les épisodes résumés, par le numéro d'anime déjà
// connu. Il n'écrit jamais « canon » : sans marque, on répond « inconnu ».
// Une page par anime, gardée sur ce PC. Un site qui ne répond pas : pas de réponse du tout.
const SITE = 'https://www.animefillerlist.com/shows';
const MAL = 'https://myanimelist.net/anime';
const KEY = 'as_filler_v2';
const DAY = 86400000;
const KEEP = 30 * DAY;
// Une série en cours s'allonge chaque semaine
const KEEP_MISSING = 3 * DAY;
const KINDS = { 'manga canon': 'canon', 'anime canon': 'anime', 'mixed canon/filler': 'mixte', filler: 'filler' };

const ENTITIES = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'" };
const plain = (html) => html.replace(/<[^>]*>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&(\w+);/g, (m, n) => ENTITIES[n] ?? m).trim();
// « My Hero Academia Season 3 », « Boku no Hero Academia 3 », « Haikyuu!! » : le même nom, sans saison ni ponctuation
export const nameKey = (name) => String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/\b(the )?final season\b|\b(season|part|cour|saison|partie)\s*\d+\b|\b\d+(st|nd|rd|th)\s+(season|part|cour)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').replace(/ (\d|i{1,3}|iv|v)$/, '').replace(/uu\b/g, 'u').replace(/ /g, '');

export function parseShows(html) {
  return [...html.matchAll(/<a href="\/shows\/([^"/]+)"[^>]*>([^<]+)<\/a>/g)].map(([, slug, name]) => {
    // « Rurouni Kenshin (2023) (Rurouni Kenshin: Meiji… (2023)) » : une année n'est pas un autre nom
    const [, main, inside = ''] = plain(name).match(/^(.*?)(?:\s*\((.*)\))?$/) || [];
    const other = inside.split(') (').map((x) => x.replace(/\(\d{4}\)?$/, '').trim()).filter((x) => !/^\d{4}$/.test(x)).at(-1);
    return { slug, main: nameKey(main), other: nameKey(other) };
  });
}

export function parseEpisodes(html) {
  return [...html.matchAll(/<tr class="[^"]*" id="eps-\d+">(.*?)<\/tr>/gs)].flatMap(([, row]) => {
    const cell = (name) => plain(row.match(new RegExp(`<td class="${name}">(.*?)</td>`, 's'))?.[1] || '');
    const kind = KINDS[cell('Type').toLowerCase()];
    const n = Number(cell('Number'));
    return kind && Number.isInteger(n) ? [{ n, kind, date: cell('Date') }] : [];
  });
}

// Numéro, dans la liste, du premier épisode de la saison : celui diffusé à trois jours près à la date de début. Au tout début
// de la liste, jusqu'à dix jours d'écart ; et si c'est le deuxième qui tombe une semaine après le début, le premier porte la
// date d'une avant-première (Sword Art Online). Plus loin dans la liste, un tel écart pourrait cacher un épisode de trop.
export function seasonStart(episodes, start) {
  const day = Date.parse(start);
  if (!Number.isFinite(day)) return null;
  const sorted = [...episodes].sort((a, b) => a.n - b.n);
  const late = (e) => (e ? (Date.parse(e.date) - day) / DAY : NaN);
  const close = sorted.find((e) => Math.abs(late(e)) <= 3);
  if (close) return close.n;
  const [first, second] = sorted;
  return Math.abs(late(first)) <= 10 || (late(second) >= 4 && late(second) <= 10) ? first.n : null;
}

export function parseMal(html) {
  const rows = [...html.matchAll(/<tr class="episode-list-data">(.*?)<\/tr>/gs)].map(([, row]) => ({ n: Number(row.match(/data-raw="(\d+)"/)?.[1]), row }));
  const marked = (word) => rows.filter(({ row }) => new RegExp(`>\\s*${word}\\s*<`).test(row)).map(({ n }) => n);
  return { episodes: rows.map(({ n }) => n), filler: marked('Filler'), recap: marked('Recap') };
}

async function read() { return (await chrome.storage.local.get(KEY))[KEY] || { names: null, seasons: {}, shows: {} }; }

// absent : cette page-là a le droit de ne pas exister, le site répond quand même
async function page(url, absent = false) {
  const r = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
  if (absent && r.status === 404) return '';
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

async function seasonOf(malId) {
  const r = await fetch('https://graphql.anilist.co', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ query: 'query($id:Int){Media(idMal:$id,type:ANIME){startDate{year month day} title{romaji english} synonyms}}', variables: { id: malId } })
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const { startDate: d, title, synonyms } = (await r.json()).data.Media;
  const start = d?.day ? `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}` : null;
  return { start, names: [title.english, title.romaji, ...(synonyms || [])].map(nameKey).filter((n) => n.length > 2) };
}

let line = Promise.resolve();
const oneAtATime = (work) => { const p = line.then(work); line = p.catch(() => {}); return p; };

const now = () => Date.now();
const fresh = (x, keep = KEEP) => x && now() - x.at < keep;

async function fromList(saved, descriptor, episode) {
  const { malId, title, slug } = descriptor;
  if (!fresh(saved.seasons[malId])) saved.seasons[malId] = { ...(await seasonOf(malId)), at: now() };
  if (!fresh(saved.names)) saved.names = { list: parseShows(await page(SITE)), at: now() };
  const names = new Set([nameKey(title), nameKey(slug), ...saved.seasons[malId].names]);
  // Deux séries du même nom (Fruits Basket 2001 et 2019) : celle où la date tombe juste
  const shows = [...saved.names.list.filter((s) => names.has(s.main)), ...saved.names.list.filter((s) => s.other && !names.has(s.main) && names.has(s.other))];
  for (const { slug: show } of shows.slice(0, 3)) {
    const place = () => {
      const episodes = saved.shows[show]?.episodes || [];
      const first = seasonStart(episodes, saved.seasons[malId].start);
      // Une série d'un seul bloc, découpée en « saisons » par le site et renumérotée depuis 1 : on ne sait pas où l'on est
      const renumbered = descriptor.season > 1 && first === episodes[0]?.n && episode === descriptor.episodeIndex + 1;
      return first === null || renumbered ? null : episodes.find((e) => e.n === first + episode - 1) || null;
    };
    if (!fresh(saved.shows[show]) || (!place() && !fresh(saved.shows[show], KEEP_MISSING))) {
      saved.shows[show] = { episodes: parseEpisodes(await page(`${SITE}/${show}`, true)), at: now() };
    }
    const found = place();
    if (found) return { kind: found.kind, number: found.n, from: 'animefillerlist.com' };
  }
  return null;
}

// Les épisodes y sont par centaines. listed : le site connaît l'épisode, et ne dit rien de spécial.
async function fromMal(saved, descriptor, episode) {
  const offset = Math.floor((episode - 1) / 100) * 100;
  const key = `${descriptor.malId}:${offset}`;
  saved.mal ||= {};
  const has = () => saved.mal[key]?.episodes.includes(episode);
  if (!fresh(saved.mal[key]) || (!has() && !fresh(saved.mal[key], KEEP_MISSING))) {
    saved.mal[key] = { ...parseMal(await page(`${MAL}/${descriptor.malId}/_/episode${offset ? `?offset=${offset}` : ''}`, true)), at: now() };
  }
  const { episodes, filler, recap } = saved.mal[key];
  // Une seule fiche pour toute une longue série, mais des « saisons » renumérotées ici : ce n'est pas le même numéro
  if (!has() || (descriptor.season > 1 && episodes.length === 100 && episode === descriptor.episodeIndex + 1)) return { kind: 'inconnu' };
  return { kind: filler.includes(episode) ? 'filler' : recap.includes(episode) ? 'resume' : 'inconnu', number: episode, listed: true, from: 'MyAnimeList' };
}

export const episodeKind = (descriptor) => oneAtATime(async () => {
  const { malId } = descriptor;
  const episode = descriptor.malEpisode ?? descriptor.episode;
  if (descriptor.mediaType && descriptor.mediaType !== 'tv') return null;
  if (!malId || !Number.isInteger(episode)) return { kind: 'inconnu' };
  const saved = await read();
  let silent = false;
  const ask = async (source) => {
    try { return await source(saved, descriptor, episode); } catch (e) {
      silent = true;
      globalThis.journal?.alerte('canon_introuvable', { serie: malId, ep: episode, texte: String(e?.message || e) });
      return null;
    }
  };
  const found = (await ask(fromList)) || (await ask(fromMal));
  await chrome.storage.local.set({ [KEY]: saved });
  return silent && (!found || found.kind === 'inconnu') ? null : found;
});
