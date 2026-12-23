// Ce que le service worker écrit dans le journal commun : les décisions et leurs raisons, l'écoute d'avance.
// Une série n'y apparaît que par son numéro MyAnimeList.
import '../shared/journal.js';

const { journal } = globalThis;
journal.ouvrir('autoskip');

const series = new Map();
export const rememberSerie = (listenKey, malId) => series.set(listenKey, malId || null);

const about = (d) => ({ serie: d.malId || null, saison: d.season, ep: d.episode });

let last = '';
export function noteDecision(descriptor, ts) {
  const m = ts.meta || {};
  const line = {
    ...about(descriptor), mesuree: Boolean(m.analysed), voisins: m.neighbours || [], sources: m.sourcesPresent || [],
    base_confirmee: m.baseValid ?? null, decalage_base: m.baseShift ?? 0, calage: m.shift || 0, duree: ts.duration
  };
  const choices = ts.journal || [
    ['opening', ts.opening], ['ending', ts.ending], ['résumé', ts.recap], ['résumé après opening', ts.postOpRecap],
    ['eyecatch', ts.intermissions?.[0]], ['aperçu', ts.preview], ['scène après générique', ts.postCredits]
  ].map(([what, s]) => ({ what, from: s?.start, to: s?.end, why: s ? `base seule : ${s.source}${s.confidence ? `, confiance ${s.confidence}` : ''}` : 'rien trouvé' }));
  const key = JSON.stringify([line, choices]);
  if (key === last) return;
  last = key;
  journal.noter('decision', line);
  for (const c of choices) journal.noter('choix', { ...about(descriptor), quoi: c.what, de: c.from ?? null, a: c.to ?? null, pourquoi: c.why });
}

export function noteListening(d) {
  const line = { serie: series.get(d.season) ?? null, saison: Number(String(d.season || '').match(/:s(\d+)/)?.[1]) || null, ep: d.episode };
  if (d.type === 'heard') journal.noter('episode_ecoute', { ...line, lecteur: d.source, secondes: d.seconds, mo: d.megabytes, images: Boolean(d.images) });
  else if (d.type === 'found') journal.noter('episode_analyse', { ...line, voisins: d.neighbours, musiques: d.themes, eyecatch: d.found?.eyecatch || null });
  else if (d.type === 'edges') journal.noter('bords_eyecatch', { ...line, avant: d.before, apres: d.after });
  else if (d.type === 'themes') journal[d.slugs.length ? 'noter' : 'alerte']('musiques_officielles', { serie: d.malId, ep: d.episode, musiques: d.slugs, texte: d.error || undefined });
  else if (d.type === 'deaf') journal.alerte('aucun_lecteur_leger', line);
  else if (d.type === 'blind') journal.alerte('images_illisibles', { ...line, codec: d.codec, texte: d.error });
  else if (d.type === 'idle') d.error ? journal.erreur('ecoute_arretee', { ...line, texte: d.error }) : journal.noter('ecoute_finie', line);
}
