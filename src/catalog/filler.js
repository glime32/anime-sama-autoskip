// Un épisode vient-il du manga ? D'après animefillerlist.com : canon, anime canon, mixte ou filler. La liste numérote
// d'un trait toutes les saisons ; on y place la saison par sa date de première diffusion (AniList), jamais au jugé.
// Une page par anime, gardée sur ce PC. Rien trouvé, ou un doute sur le calage : pas de réponse.
const SITE = 'https://www.animefillerlist.com/shows';
const KEY = 'as_filler_v1';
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
    const [, main, other] = plain(name).match(/^(.*?)(?:\s*\(([^)]*)\))?$/) || [];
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

// Numéro, dans la liste, du premier épisode de la saison : celui diffusé à trois jours près à la date de début
export function seasonStart(episodes, start) {
  const day = Date.parse(start);
  if (!Number.isFinite(day)) return null;
  const close = episodes.filter((e) => Math.abs(Date.parse(e.date) - day) <= 3 * DAY).sort((a, b) => a.n - b.n);
  return close[0]?.n ?? null;
}

async function read() { return (await chrome.storage.local.get(KEY))[KEY] || { names: null, seasons: {}, shows: {} }; }

async function page(url) {
  const r = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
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

export const episodeKind = (descriptor) => oneAtATime(async () => {
  const { malId, title, slug } = descriptor;
  const episode = descriptor.malEpisode ?? descriptor.episode;
  if (!malId || !Number.isInteger(episode)) return null;
  const saved = await read();
  const now = Date.now();
  const fresh = (x, keep = KEEP) => x && now - x.at < keep;
  try {
    if (!fresh(saved.seasons[malId])) saved.seasons[malId] = { ...(await seasonOf(malId)), at: now };
    if (!fresh(saved.names)) saved.names = { list: parseShows(await page(SITE)), at: now };
    const names = new Set([nameKey(title), nameKey(slug), ...saved.seasons[malId].names]);
    const show = saved.names.list.find((s) => names.has(s.main)) || saved.names.list.find((s) => s.other && names.has(s.other));
    if (!show) return null;

    let list = saved.shows[show.slug];
    const place = () => {
      const episodes = list?.episodes || [];
      const first = seasonStart(episodes, saved.seasons[malId].start);
      // Une série d'un seul bloc, découpée en « saisons » par le site et renumérotée depuis 1 : on ne sait pas où l'on est
      const renumbered = descriptor.season > 1 && first === episodes[0]?.n && episode === descriptor.episodeIndex + 1;
      return first === null || renumbered ? null : episodes.find((e) => e.n === first + episode - 1) || null;
    };
    if (!fresh(list) || (!place() && !fresh(list, KEEP_MISSING))) {
      list = { episodes: parseEpisodes(await page(`${SITE}/${show.slug}`)), at: now };
      saved.shows[show.slug] = list;
    }
    const found = place();
    return found ? { kind: found.kind, number: found.n } : null;
  } catch (e) {
    globalThis.journal?.alerte('canon_introuvable', { serie: malId, ep: episode, texte: String(e?.message || e) });
    return null;
  } finally {
    await chrome.storage.local.set({ [KEY]: saved });
  }
});
