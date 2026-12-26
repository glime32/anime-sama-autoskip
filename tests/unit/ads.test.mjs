// Une adresse du site ajoutée au manifeste et oubliée dans les règles : ses pubs reviendraient sans bruit.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const lire = (f) => fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const manifeste = JSON.parse(lire('manifest.json'));
const regles = JSON.parse(lire('src/content/ads.json'));
const sites = (motifs) => [...new Set(motifs.map((m) => m.match(/anime-sama\.\w+/)[0]))].sort();
const hote = manifeste.content_scripts.find((c) => c.js?.includes('src/content/host-controller.js'));

test('les règles et le style visent les mêmes adresses que la page', () => {
  const attendu = sites(hote.matches);
  assert.deepEqual(sites(manifeste.content_scripts.find((c) => c.css?.includes('src/content/ads.css')).matches), attendu);
  for (const { condition } of regles) assert.deepEqual([...condition.topDomains].sort(), attendu);
});

test('aucune règle ne vaut hors du site, ni pour ses propres scripts', () => {
  for (const { condition } of regles) assert.ok(condition.topDomains.length);
  assert.ok(Number(manifeste.minimum_chrome_version) >= 145, 'avant Chrome 145, topDomains est ignoré');
  const [scripts] = regles;
  for (const s of scripts.condition.topDomains) assert.ok(scripts.condition.excludedInitiatorDomains.includes(s));
});
