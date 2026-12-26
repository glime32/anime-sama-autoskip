// Autres animes mesurés sans rien télécharger (tests/banc/autres.mjs) : éteints par défaut, et jamais une scène sautée.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installerFauxChrome } from '../banc/faux-chrome.mjs';
import { decide } from '../../src/timestamps/decision.js';
import { fuseTimestamps } from '../../src/timestamps/fusion.js';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '../../src/shared/constants.js';
import '../../src/content/passages.js';

const { disque } = installerFauxChrome();
const { askMeasure, measuredFor } = await import('../../src/background/measured.js');
const { buildPassages } = globalThis.asPassages;
const REGLAGES = { skipOpening: 'auto', skipEnding: 'auto', skipRecap: 'auto', skipIntermission: 'auto', protectPostCredits: true };
const HXH = 11061;
const sauts = (m) => buildPassages(decide({ found: m.found, base: { intermissions: [], meta: {} }, duration: m.duration }), REGLAGES).filter((p) => p.mode === 'auto');

test('éteint : les autres animes ne sont pas lus, My Hero Academia si', async () => {
  assert.equal(DEFAULT_SETTINGS.measuredOthers, true);
  disque[STORAGE_KEYS.SETTINGS] = { measuredOthers: false };
  assert.equal(await measuredFor(HXH, 1, 'vostfr'), null);
  assert.ok(await measuredFor(36456, 5, 'vostfr'));
});

test('allumé : Hunter x Hunter, les quatre logos sont dans le vrai carton, relevé à l œil à une demi-seconde près', async () => {
  disque[STORAGE_KEYS.SETTINGS] = { measuredOthers: true };
  for (const [n, debut, fin] of [[1, 618.5, 628.5], [2, 764.5, 774.5], [3, 744, 754], [4, 742.5, 752.5]]) {
    const logo = sauts(await measuredFor(HXH, n, 'vostfr')).find((p) => p.kind === 'intermission');
    assert.ok(logo.start - logo.lead >= debut - 0.5 && logo.stop <= fin, `épisode ${n} : ${logo.start}→${logo.stop}`);
  }
  assert.equal(await measuredFor(HXH, 5, 'vostfr'), null);
  delete disque[STORAGE_KEYS.SETTINGS];
});

test('Spy x Family 1 : la musique de l ending passe sur d autres images que chez le voisin, rien n est sauté', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../../src/data/autres/50265.json', import.meta.url), 'utf8')).episodes[1];
  assert.ok(m.found.ed.pictured < 0.25);
  assert.deepEqual(sauts(m), []);
});

test('Hunter x Hunter 3 : la fiche d un montage plus long d une minute ne fait plus sauter 9 s d histoire', () => {
  const fiche = (baseDuration) => ({ baseDuration, timestamps: [['Intro', 35], ['Canon', 130], ['Transition', 768.3], ['Canon', 778.7], ['Credits', 1312.6], ['Preview', 1340]].map(([name, at]) => ({ at, type: { name } })) });
  const logo = (d) => buildPassages(fuseTimestamps({ introDb: null, aniSkip: null, animeSkipEpisode: fiche(d), actualDuration: 1357.2, descriptor: null }), REGLAGES).find((p) => p.kind === 'intermission');
  assert.equal(logo(1417.4).mode, 'button');
  assert.equal(logo(1357.5).mode, 'auto');
});

test('mesurée par l autre PC : l hôte natif donne la saison ; la demande dit où il en est, et rien pour une saison livrée', async () => {
  const envois = [];
  chrome.runtime.sendNativeMessage = async (hote, m) => {
    envois.push(m);
    return m.saison === 77 ? { saison: { lang: 'vostfr', episodes: { 3: { duration: 1430, found: { op: null } } } } } : { saison: null };
  };
  assert.equal((await measuredFor(77, 3, 'vostfr')).duration, 1430);
  assert.equal(await measuredFor(77, 4, 'vostfr'), null);
  assert.equal(envois.length, 1);
  const page = { pathname: '/catalogue/un-anime/saison2/vostfr/', totalEpisodes: 24 };
  await askMeasure({ malId: 78, episode: 15, malEpisode: 3 }, page);
  assert.deepEqual(envois.pop(), { demande: { mal: 78, chemin: 'un-anime/saison2/vostfr', episode: 3, total: 24, decalage: 12 } });
  await askMeasure({ malId: 36456, episode: 5 }, page);
  await askMeasure({ malId: null, episode: 5 }, page);
  assert.equal(envois.length, 1);
});
