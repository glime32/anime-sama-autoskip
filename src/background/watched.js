// Ce qui a été regardé de chaque épisode, et les sauts défaits. Un épisode coupé avant sa fin, que le suivant rejoue : cette
// scène-là ne doit pas être sautée.
import '../content/viewing.js';

const { merge, presumedSeen, originKey } = globalThis.asViewing;
const SEEN = 'as_vus_v1:';
const WRONG = 'as_faux_v1:';
const KEPT = 40;
const REPEATS = ['recap', 'post-op-recap', 'replay'];

const read = async (key) => (await chrome.storage.local.get(key))[key] || {};
let chain = Promise.resolve();
const inOrder = (f) => { chain = chain.then(f, f); return chain; };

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
// ahead : épisode préparé pendant qu'il regarde celui d'avant ; la page rejuge au moment d'y passer.
export async function applyWatched(fused, listenKey, episode, ahead = false) {
  if (!listenKey) return;
  await chain;
  const [seen, wrong] = await Promise.all([read(SEEN + listenKey), read(WRONG + listenKey)]);
  const earlier = fused.repeats?.find((r) => r.from.saison)?.from;
  const before = earlier ? await read(SEEN + originKey(listenKey, earlier)) : null;
  for (const r of fused.repeats || []) {
    const { saison, ep, at } = r.from;
    r.seen = (!saison && ep === episode) || presumedSeen((saison ? before : seen)[ep], at, at + r.end - r.start, ahead && (saison ? episode === 1 : ep === episode - 1));
  }
  fused.meta.wrong = [...new Set([...(wrong[episode] || []), ...(wrong[episode - 1] || []).filter((k) => REPEATS.includes(k))])];
}
