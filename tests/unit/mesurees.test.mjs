// Saisons mesurées et livrées avec l'extension : le bon épisode, la bonne langue, et des horaires qui tiennent debout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { decide } from '../../src/timestamps/decision.js';
import '../../src/content/passages.js';
import { resumes } from '../banc/prouver.mjs';

const dossier = new URL('../../src/data/', import.meta.url);
const lire = (f) => JSON.parse(fs.readFileSync(new URL(f, dossier), 'utf8'));
const saisons = fs.readdirSync(dossier).filter((f) => f.endsWith('.json'));
globalThis.chrome = { runtime: { getURL: (x) => x }, storage: { local: { get: async () => ({}) } } };
globalThis.fetch = async (u) => {
  const f = u.split('/').pop();
  if (!fs.existsSync(new URL(f, dossier))) throw new TypeError('Failed to fetch');
  return { ok: true, json: async () => lire(f) };
};
const { measuredFor } = await import('../../src/background/measured.js');
const REGLAGES = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };

test('23/12 13 h 49 « jtrouve c pas assez rapide ni tot » : 3x05, le saut part avant la première image du logo', async () => {
  const m = await measuredFor(36456, 5, 'vostfr');
  // Capture à 11:06 : le logo est déjà là ; la fiche disait 11:07
  assert.ok(m.found.eyecatch.sharp && Math.abs(m.found.eyecatch.start - 665.1) < 0.2, JSON.stringify(m.found.eyecatch));
  const ts = decide({ found: m.found, base: { intermissions: [{ start: 667, end: 675 }], meta: {} }, duration: m.duration });
  const p = globalThis.asPassages.buildPassages(ts, REGLAGES).find((x) => x.kind === 'intermission');
  assert.ok(p.start - p.lead < m.found.eyecatch.start && p.start - p.lead > m.found.eyecatch.start - 0.2);
  assert.ok(p.stop > m.found.eyecatch.end && p.stop < m.found.eyecatch.end + 0.1);
});

test('saison 3 : la carte « Prochain épisode » arrive à 23:20, l aperçu ne part ni avant (3x18, 14 s de scène) ni après (3x05)', () => {
  for (const [n, { found }] of Object.entries(lire('36456.json').episodes)) {
    if (n !== '25') assert.ok(found.preview.start > 1399 && found.preview.start < 1403, `épisode ${n} : ${found.preview.start}`);
  }
});

test('4x19 et 5x01 : la scène après le générique est gardée jusqu à la carte « Prochain épisode »', () => {
  const [s4, s5] = ['38408.json', '41587.json'].map((f) => lire(f).episodes);
  assert.ok(Math.abs(s4[19].found.preview.start - 1400.1) < 0.6 && s4[19].found.ed.end < 1365, JSON.stringify(s4[19].found.preview));
  assert.ok(Math.abs(s5[1].found.preview.start - 1400.1) < 0.6, JSON.stringify(s5[1].found.preview));
});

test('saisons livrées : aucun résumé sauté d office tant que l original n a pas été vu', () => {
  for (const f of saisons) {
    for (const [n, m] of Object.entries(lire(f).episodes)) {
      const ts = decide({ found: m.found, base: { recap: { start: 0, end: 60 }, postOpRecap: { start: m.found.op?.end ?? 0, end: (m.found.op?.end ?? 0) + 45 }, intermissions: [], meta: {} }, duration: m.duration });
      const l = globalThis.asPassages.buildPassages(ts, REGLAGES).filter((p) => ['recap', 'post-op-recap', 'replay'].includes(p.kind) && p.mode === 'auto');
      assert.deepEqual(l, [], `${f} épisode ${n}`);
      for (const r of ts.repeats) assert.ok(r.end - r.start >= 2 && (r.from.saison ? n === '1' : r.from.ep <= Number(n)), `${f} épisode ${n}`);
    }
  }
});

test('28/12 « ca c un enorme resumé » : 5x01, la fin de la saison 4 sautée où c est prouvé, un bouton pour tout le reste, la suite gardée', () => {
  const m = lire('41587.json').episodes[1];
  const ts = decide({ found: m.found, base: { intermissions: [], meta: {} }, duration: m.duration });
  assert.ok(ts.repeats.every((r) => r.from.saison === 4 && r.from.ep === 25));
  for (const r of ts.repeats) r.seen = true;
  const l = globalThis.asPassages.buildPassages(ts, REGLAGES).filter((p) => p.kind === 'recap');
  const auto = l.filter((p) => p.mode === 'auto');
  assert.deepEqual([auto[0].start, auto.at(-1).end], [20, 147.5]);
  assert.ok(l.filter((p) => p.mode === 'button' && p.start < 260).every((p) => p.goal === 163.5), JSON.stringify(l));
  assert.ok(l.every((p) => p.end <= 164 || p.start >= 260), 'la scène de classe, neuve, reste entière');
});

test('28/12 à 4:27 « encore chiant » : 5x01, la narration avant l opening a son bouton, qui mène après l opening ; jamais sautée d office', () => {
  const m = lire('41587.json').episodes[1];
  const ts = decide({ found: m.found, base: { intermissions: [], meta: {} }, duration: m.duration });
  for (const r of ts.repeats) r.seen = true;
  const sauts = [];
  const vus = [];
  const s = globalThis.asPassages.createSkipper({ seek: (to) => sauts.push(to), prompt: (p) => vus.push(p), landed() {}, next() {}, log() {} });
  s.reset(globalThis.asPassages.buildPassages(ts, REGLAGES));
  s.tick(200);
  assert.equal(vus.filter(Boolean).length, 0, 'rien pendant la classe');
  s.tick(267);
  assert.deepEqual(sauts, [], 'images neuves : pas de saut seul');
  s.skipNow(vus.at(-1).id, 267);
  assert.deepEqual(sauts, [m.found.op.end]);
});

test('4x18 : la narration du 4x01, mêmes images et mêmes phrases, sautée d office une fois vue', () => {
  const m = lire('38408.json').episodes[18];
  const ts = decide({ found: m.found, base: { intermissions: [], meta: {} }, duration: m.duration });
  assert.ok(ts.repeats.some((r) => r.kind === 'recap' && r.from.ep === 1));
  for (const r of ts.repeats) r.seen = true;
  const l = globalThis.asPassages.buildPassages(ts, REGLAGES).filter((p) => p.kind === 'recap' && p.mode === 'auto');
  assert.deepEqual([l[0].start, l.at(-1).end], [2, 49.5]);
});

test('3x23 et 3x25 : résumé d avant l opening sauté d office en entier, une fois l original vu', () => {
  for (const [n, fin] of [[23, 42.5], [25, 35]]) {
    const m = lire('36456.json').episodes[n];
    const ts = decide({ found: m.found, base: { intermissions: [], meta: {} }, duration: m.duration });
    for (const r of ts.repeats) r.seen = true;
    const l = globalThis.asPassages.buildPassages(ts, REGLAGES).filter((p) => p.kind === 'recap' && p.mode === 'auto');
    assert.equal(l[0].start, 0, `3x${n}`);
    assert.ok(Math.abs(l.at(-1).end - fin) < 0.6, `3x${n} : ${JSON.stringify(l)}`);
    l.slice(1).forEach((p, i) => assert.ok(p.start - l[i].end <= 0.6, `3x${n} : trou à ${l[i].end}`));
  }
});

test('épisodes jugés à l œil : zéro seconde neuve sautée, et 85 % au moins du répété sauté', () => {
  const [b] = JSON.parse(execFileSync(process.execPath, [new URL('../banc/deux-chiffres.mjs', import.meta.url).pathname, '--json']).toString());
  for (const [mal, s] of Object.entries(b.saisons)) {
    assert.equal(s.perdu, 0, `${mal} : ${s.perdu} s neuves sautées`);
    const repete = Object.values(s.detail).flatMap((d) => d.repete).reduce((n, [x, y]) => n + y - x, 0);
    assert.ok(s.reste <= 0.15 * repete, `${mal} : ${s.reste} s restées sur ${repete} s répétées`);
  }
});

test('quelques secondes déjà vues au milieu d une scène neuve : pas un résumé', () => {
  const l = (...x) => x.map(([start, end]) => ({ start, end }));
  assert.deepEqual(resumes(l([144.5, 149.5], [160, 168]), [137.1]), [], '6x06, sept secondes après l opening');
  assert.deepEqual(resumes(l([53.5, 59.5], [86.5, 91.5]), [0, 104.2]), [], '6x12, un souvenir');
  assert.equal(resumes(l([4, 16.5], [23.5, 34.5], [39, 47], [115.5, 122]), [0, 172.2]).length, 3, '6x05, le résumé reste');
  assert.equal(resumes(l([73, 83]), [0, 83.1]).length, 1, '6x19, collé à l opening');
  assert.equal(resumes(l([48, 67]), [0, 130]).length, 1, '7x13, long et tout répété');
});

test('morceaux prouvés : l original n est jamais lui-même un morceau déjà sauté', () => {
  for (const f of saisons) {
    const episodes = lire(f).episodes;
    for (const [n, m] of Object.entries(episodes)) for (const r of Object.values(m.found.repeats || {}).flat()) {
      const avant = Object.values(episodes[r.from.ep]?.found.repeats || {}).flat();
      if (r.proof) assert.ok(r.from.ep === Number(n) || !avant.some((x) => r.from.at >= x.start && r.from.at < x.end - 1.5), `${f} ${n} à ${r.start} s, original ${r.from.ep} à ${r.from.at} s`);
    }
  }
});

test('6x25, 8x09 et 8x10 : ending sur une scène, proposé et jamais sauté d office', () => {
  for (const [f, n] of [['49918.json', 25], ['60098.json', 9], ['60098.json', 10]]) {
    const m = lire(f).episodes[n];
    const ts = decide({ found: m.found, base: { ending: { ...m.found.ed, confidence: 0.97, source: 'consensus' }, intermissions: [], meta: {} }, duration: m.duration });
    const p = globalThis.asPassages.buildPassages(ts, REGLAGES, { hasNext: true }).find((x) => x.kind === 'ending');
    assert.equal(p.mode, 'button', `${f} ${n}`);
  }
});

test('épisode ou anime pas mesuré, autre langue d une autre durée : rien', async () => {
  assert.equal(await measuredFor(36456, 99, 'vostfr'), null);
  assert.equal(await measuredFor(1, 1, 'vostfr'), null);
  assert.equal(await measuredFor(36456, 5, 'vf'), null);
  assert.equal(await measuredFor(36456, 5, 'vf', 1441), null);
  const { duration } = await measuredFor(36456, 5, 'vostfr');
  assert.ok(await measuredFor(36456, 5, 'vf', duration));
});

test('toutes les saisons livrées : passages dans l ordre, dans l épisode, de longueurs plausibles', () => {
  for (const f of saisons) {
    for (const [n, { duration, found }] of Object.entries(lire(f).episodes)) {
      const ici = `${f} épisode ${n}`;
      for (const [nom, min, max] of [['op', 40, 200], ['ed', 40, 200], ['eyecatch', 3, 21.5]]) {
        const s = found[nom];
        if (!s) continue;
        assert.ok(s.start >= 0 && s.end <= duration + 0.5 && s.end - s.start >= min && s.end - s.start <= max, `${ici} ${nom} ${s.start}→${s.end}`);
      }
      if (found.op && found.eyecatch) assert.ok(found.op.end < found.eyecatch.start, ici);
      if (found.ed && found.eyecatch) assert.ok(found.eyecatch.end < found.ed.start, ici);
    }
  }
});
