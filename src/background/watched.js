// Ce qu'il a vraiment regardé de chaque épisode, et les sauts qu'il a lui-même défaits. Une scène répétée n'est sautée que
// s'il en a vu l'original : le 23/12, une panne lui avait caché la fin du 3x18, et le 3x19 la rejouait.
const SEEN = 'as_vus_v1:';
const WRONG = 'as_faux_v1:';
const KEPT = 40;
const REPEATS = ['recap', 'post-op-recap', 'replay'];

const read = async (key) => (await chrome.storage.local.get(key))[key] || {};
let chain = Promise.resolve();
const inOrder = (f) => { chain = chain.then(f, f); return chain; };

export function merge(ranges) {
  const out = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
export function covered(ranges = [], from, to) {
  const got = ranges.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0);
  return got >= (to - from) * 0.9;
}

export const noteWatched = ({ listenKey, episode, ranges }) => inOrder(async () => {
  if (!listenKey || !Number.isInteger(episode) || !ranges?.length) return;
  const key = SEEN + listenKey;
  const all = await read(key);
  all[episode] = merge([...(all[episode] || []), ...ranges]);
  await chrome.storage.local.set({ [key]: all });
  const { as_vus: order = [] } = await chrome.storage.local.get('as_vus');
  if (order[0] === key) return;
  const next = [key, ...order.filter((k) => k !== key)];
  const old = next.splice(KEPT);
  if (old.length) await chrome.storage.local.remove(old);
  await chrome.storage.local.set({ as_vus: next });
});

export const noteWrong = ({ listenKey, episode, kinds }) => inOrder(async () => {
  if (!listenKey || !Number.isInteger(episode) || !kinds?.length) return;
  const key = WRONG + listenKey;
  const all = await read(key);
  all[episode] = [...new Set([...(all[episode] || []), ...kinds])];
  await chrome.storage.local.set({ [key]: all });
});

// Un résumé défait dans un épisode ne se saute plus dans le suivant non plus. Un opening ou un ending, si : il a peut-être
// juste voulu le revoir.
export async function applyWatched(fused, listenKey, episode) {
  if (!listenKey) return;
  const [seen, wrong] = await Promise.all([read(SEEN + listenKey), read(WRONG + listenKey)]);
  for (const r of fused.repeats || []) r.seen = r.from.ep === episode || covered(seen[r.from.ep], r.from.at, r.from.at + r.end - r.start);
  fused.meta.wrong = [...new Set([...(wrong[episode] || []), ...(wrong[episode - 1] || []).filter((k) => REPEATS.includes(k))])];
}
