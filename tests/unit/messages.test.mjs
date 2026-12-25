// La page d'un lecteur est celle d'un autre site : ce qu'elle dit ne choisit ni l'ordre donné au script de fond, ni une
// adresse de cet ordinateur ou de la maison.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Navigateur } from './navigateur.mjs';

const racine = path.resolve(import.meta.dirname, '../..');
const nav = new Navigateur();
await nav.demarrer(racine, (f) => fs.readFileSync(path.join(racine, f), 'utf8'));
const recus = [];
const envoyer = nav.envoyer;
nav.envoyer = (m, de) => { recus.push(m); return envoyer(m, de); };
const page = nav.ouvrir(1, { episode: 8 });
await nav.passer(4000);
const cadre = page.doc.getElementById('playerDF').contentWindow;
const dire = async (event, payload) => {
  recus.length = 0;
  page.dire({ channel: 'AS_IFRAME_HOST', event, payload }, cadre);
  await nav.passer(500);
  return recus;
};

test('un saut faux reste un saut faux, et rien de plus ne passe', async () => {
  const messages = await dire('SKIP_WRONG', { listenKey: 'mha:s4:vostfr', episode: 8, kinds: ['recap'], type: 'AS_CLEAR_CACHE', settings: { enabled: false } });
  assert.deepEqual(messages.filter((m) => m.listenKey), [{ type: 'AS_WRONG', listenKey: 'mha:s4:vostfr', episode: 8, kinds: ['recap'] }]);
  assert.deepEqual(nav.disque['as_faux_v1:mha:s4:vostfr'], { 8: ['recap'] });
});

test('serveur vidéo : adresse publique demandée, sans suivre de redirection ; les autres jamais', async () => {
  const demandes = [];
  globalThis.fetch = async (u, o) => { demandes.push([u, o.redirect]); return { type: 'basic', status: 403 }; };
  const code = async (url) => (await envoyer({ type: 'AS_PROBE', url })).http;

  for (const url of ['https://cdn.exemple.net/a/index.m3u8', 'http://203.0.113.9/v.mp4', 'https://[2606:4700::1111]/v', 'https://10.exemple.net/v']) assert.equal(await code(url), 403, url);
  assert.deepEqual(new Set(demandes.map((d) => d[1])), new Set(['manual']));
  demandes.length = 0;
  for (const url of [
    'http://localhost:47330/', 'http://a.localhost/', 'http://localhost./', 'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0.0.0.0/',
    'http://10.0.0.1/', 'http://172.16.0.1/', 'http://172.31.255.1/', 'http://192.168.1.1/', 'http://169.254.1.1/', 'http://100.64.0.1/',
    'http://[::1]/', 'http://[::]/', 'http://[::ffff:127.0.0.1]/', 'http://[fd00::1]/', 'http://[fe80::1]/',
    'http://livebox/', 'http://livebox.home/', 'http://nas.local/', 'file:///etc/hostname', 'data:text/plain,a', 'chrome-extension://a/b', '', null, 'rien', { a: 1 }
  ]) assert.equal(await code(url), 0, String(url));
  assert.deepEqual(demandes, []);
});
