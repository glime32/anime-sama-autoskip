// Ce qu'il a vu, sauté et loupé : noté par le vrai script du lecteur, relu par la vraie commande (tools/vu.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import '../../src/content/viewing.js';
import { ouvrirTheatre } from './theatre.mjs';

const horaires = () => ({
  duration: 1430, recap: { start: 0, end: 20, source: 'images' }, opening: { start: 20.1, end: 110, source: 'ecoute', confidence: 0.99 }, intermissions: [{ start: 632, end: 640, source: 'ecoute', sharp: true }],
  ending: { start: 1310, end: 1400, source: 'ecoute', confidence: 0.99 }, preview: { start: 1400, end: 1430, source: 'images' }, repeats: [], meta: { analysed: true, measured: true }
});
const fiche = { episode: 16, season: 3, malId: 36456, listenKey: 'mha:s3:vostfr' };

function relire(journal, ...args) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vu-'));
  const debut = Date.parse('2026-12-24T01:00:00Z');
  fs.writeFileSync(path.join(d, '2026-12-24.jsonl'), journal.map((l, i) => JSON.stringify({ t: new Date(debut + i * 1000).toISOString(), v: '2.6.6', e: l.e, d: { ...l, e: undefined } })).join('\n'));
  const r = execFileSync(process.execPath, [new URL('../../tools/vu.mjs', import.meta.url).pathname, ...args], { env: { ...process.env, AUTOSKIP_JOURNAL: d } }).toString();
  fs.rmSync(d, { recursive: true });
  return r;
}
const morceaux = (t) => t.journal.filter((l) => l.e === 'vu').map((l) => [l.de, l.a]);

test('un épisode entier : chaque seconde est vue, sautée ou loupée, avec sa raison', () => {
  const t = ouvrirTheatre();
  t.commencer(horaires(), { episodeIndex: 15, descriptor: fiche });
  t.lire(200);
  // Six appuis sur la flèche droite, puis l'onglet caché une minute
  for (let i = 0; i < 6; i++) { t.toucher('keydown', { key: 'ArrowRight' }); t.aller(t.video.currentTime + 5); }
  t.lire(700);
  const l = morceaux(t);
  assert.ok(l.length && l.every(([a, b], i) => b > a && (!i || a >= l[i - 1][1] - 0.35)), JSON.stringify(l));
  assert.ok(t.journal.some((x) => x.e === 'saut_demande' && /^ecoute, 0.99/.test(x.regles[0])), 'la règle du saut est notée');
  const [e] = JSON.parse(relire(t.journal, '--json'));
  const raisons = e.manques.map((m) => m.raison);
  assert.ok(raisons.includes('sauté par AutoSkip (opening)') && raisons.includes('sauté par AutoSkip (eyecatch)') && raisons.includes('avancé à la main'), raisons.join(' | '));
  const main = e.manques.filter((m) => m.raison === 'avancé à la main').reduce((n, m) => n + m.b - m.a, 0);
  assert.ok(Math.abs(main - 30) < 3, `avance à la main : ${main} s`);
});

test('touche S : une seule, et le passage est passé jusqu à sa fin ; hors d un passage, rien', () => {
  const t = ouvrirTheatre();
  t.commencer({ ...horaires(), opening: { start: 60, end: 150, source: 'ecoute', confidence: 0.99 }, recap: { start: 0, end: 60, source: 'images' } }, { episodeIndex: 15, descriptor: fiche });
  t.lire(10);
  assert.equal(t.dit('SHOW_SKIP_PROMPT').at(-1).payload.label, 'Passer le résumé');
  t.toucher('keydown', { key: 's' });
  t.lire(2);
  // Le résumé, et l'opening qui le touche, d'un seul coup
  assert.ok(Math.abs(t.video.currentTime - 151.7) < 1, `${t.video.currentTime}`);
  assert.ok(t.journal.some((l) => l.e === 'bouton_passer') && !t.journal.some((l) => l.e === 'bouton_ignore'));
  const n = t.sauts.length;
  t.toucher('keydown', { key: 's' });
  t.lire(2);
  assert.equal(t.sauts.length, n);
});

test('panne en pleine scène : le morceau manqué, sa raison et le lien pour y revenir', () => {
  const ep = { serie: 36456, saison: 3, ep: 16 };
  const texte = relire([
    { e: 'vu', ...ep, de: 170, a: 632, visible: true }, { e: 'saut_fait', ...ep, passages: ['intermission'], de: 632, arrivee: 640.2 },
    { e: 'vu', ...ep, de: 640.2, a: 900, visible: true }, { e: 'panne', ...ep, raison: 'lecteur', ou: 900, http: 502 }, { e: 'vu', ...ep, de: 960, a: 1250, visible: true }
  ], '3x16');
  assert.match(texte, /3x16 {2}15:00 → 16:00 +60 s {2}panne du lecteur \(code 502\)/);
  assert.match(texte, /saison3\/vostfr\/#lien=898,Episode%2016/);
});

test('onglet caché : joué, mais pas vu', () => {
  const ep = { serie: 36456, saison: 3, ep: 16 };
  const texte = relire([{ e: 'vu', ...ep, de: 200, a: 300, visible: true }, { e: 'vu', ...ep, de: 300, a: 360, visible: false }, { e: 'vu', ...ep, de: 360, a: 500, visible: true }], '3x16');
  assert.match(texte, /5:00 → 6:00 +onglet caché/);
});

test('coût : quelques dizaines de lignes par épisode, moins d une milliseconde de calcul par minute', () => {
  const { createViewing } = globalThis.asViewing;
  let lignes = 0;
  let ms = 0;
  const v = createViewing(() => lignes++, () => ms);
  const debut = process.cpuUsage();
  for (let t = 0; t < 86400; t += 0.25) { ms += 250; v.tick(t, { rate: 1, visible: true, muted: false }); }
  const { user, system } = process.cpuUsage(debut);
  const parMinute = (user + system) / 1000 / 1440;
  assert.ok(lignes <= 1440, `${lignes} lignes pour 24 h`);
  assert.ok(parMinute < 1, `${parMinute} ms par minute de vidéo`);
  console.log(`# ${(lignes / 24).toFixed(0)} lignes par heure, ${(parMinute * 1000).toFixed(0)} µs de calcul par minute de vidéo`);
});
