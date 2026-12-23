// L'écoute d'avance seule : la page cachée de l'extension, dans le vrai navigateur, face aux empreintes du banc.
//   node tests/e2e/ecoute.mjs liens.json données/ my-hero-academia/saison2/vostfr 16 [malId] [--limite 120]
import fs from 'node:fs';
import path from 'node:path';
import { ouvrirHelium, attendre } from '../banc/helium.mjs';
import { charger } from '../banc/corpus.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--limite');
const limiteSec = i < 0 ? 120 : Number(args.splice(i, 2)[1]);
const [liens, donnees, serie, ep, malId] = args;
const n = Number(ep);
const extension = path.resolve(import.meta.dirname, '../..');
const debut = Date.now();
const dire = (...a) => console.log(`${String(Math.round((Date.now() - debut) / 1000)).padStart(3)}s`, ...a);
const h = await ouvrirHelium({ extension, limiteSec, surErreur: (e) => dire('ERREUR', String(e).slice(0, 500)) });
h.ecouter((m) => {
  if (m.method === 'Runtime.consoleAPICalled') dire('console', m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400));
  if (m.method === 'Log.entryAdded') dire('journal', m.params.entry.text.slice(0, 300), (m.params.entry.url || '').slice(-60));
});

try {
  const sw = (await h.cibles()).find((c) => c.type === 'service_worker');
  const id = new URL(sw.url).host;
  await h.cdp('Log.enable', {}, h.page);
  await h.aller(`chrome-extension://${id}/src/listen/page.html`);
  await attendre(1500);
  const tous = JSON.parse(fs.readFileSync(liens, 'utf8'))[serie].episodes;
  const sources = Object.fromEntries([n, n + 1, n - 1, n + 2].filter((e) => tous[e]?.Uqload).map((e) => [e, [{ name: 'Uqload', url: tous[e].Uqload }]]));
  await h.js(h.page, `(() => {
    window.recu = [];
    const w = new Worker('worker.js', { type: 'module' });
    w.onerror = (e) => recu.push({ type: 'ERREUR', texte: e.message + ' ' + e.filename + ':' + e.lineno });
    w.onmessage = async ({ data }) => {
      if (data.type !== 'decode') { recu.push(data); return; }
      try {
        const s = await new OfflineAudioContext(1, 1, data.rate).decodeAudioData(data.bytes.buffer);
        const pcm = s.getChannelData(0).slice();
        if (s.numberOfChannels > 1) { const d = s.getChannelData(1); for (let i = 0; i < pcm.length; i++) pcm[i] = (pcm[i] + d[i]) / 2; }
        w.postMessage({ type: 'decoded', id: data.id, pcm }, [pcm.buffer]);
      } catch (e) { recu.push({ type: 'son', texte: String(e) }); w.postMessage({ type: 'decoded', id: data.id, pcm: null }); }
    };
    w.postMessage({ type: 'plan', plan: { season: 'essai', episode: ${n}, malId: ${malId || null}, sources: ${JSON.stringify(sources)} } });
  })()`);
  let lus = 0;
  while ((Date.now() - debut) / 1000 < limiteSec - 12) {
    await attendre(1000);
    const nouveaux = (await h.js(h.page, `recu.slice(${lus})`)) || [];
    lus += nouveaux.length;
    for (const m of nouveaux) dire(JSON.stringify(m).slice(0, 600));
    if (nouveaux.some((m) => m.type === 'idle' || m.type === 'ERREUR')) break;
  }
  const b64 = await h.js(h.page, `new Promise((ok) => {
    const r = indexedDB.open('autoskip', 1);
    r.onsuccess = () => { const q = r.result.transaction('prints').objectStore('prints').get('essai:e${n}'); q.onsuccess = () => {
      const p = q.result; if (!p) return ok(null);
      const t = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
      ok({ mots: t(new Uint8Array(p.words.buffer)), images: p.images && t(p.images), duree: p.duration });
    }; };
  })`, 20000);
  if (b64) {
    const ref = charger(`${donnees}/${serie}`, n);
    const mots = new Uint32Array(new Uint8Array(Buffer.from(b64.mots, 'base64')).buffer);
    const bits = (x) => { let c = 0; for (let v = x >>> 0; v; v >>>= 1) c += v & 1; return c; };
    let meilleur = null;
    for (let d = -8; d <= 8; d++) {
      let e = 0; let k = 0;
      for (let j = 500; j < 20000; j += 7) if (mots[j] && ref.words[j + d]) { e += bits(mots[j] ^ ref.words[j + d]); k += 32; }
      if (k && (!meilleur || e / k < meilleur.erreur)) meilleur = { decalage: d, erreur: e / k };
    }
    dire('son : erreur', meilleur.erreur.toFixed(3), 'au décalage', meilleur.decalage, 'trames');
    if (b64.images) {
      const im = Buffer.from(b64.images, 'base64');
      let bon = 0; let k = 0;
      for (let f = 20; f < 2800; f += 9) {
        const A = im.subarray(f * 144, f * 144 + 144); const B = ref.images.subarray(f * 144, f * 144 + 144);
        const m = (v) => v.reduce((x, y) => x + y, 0) / 144; const ma = m(A); const mb = m(B);
        let ab = 0; let aa = 0; let bb = 0;
        for (let q = 0; q < 144; q++) { ab += (A[q] - ma) * (B[q] - mb); aa += (A[q] - ma) ** 2; bb += (B[q] - mb) ** 2; }
        if (Math.min(aa, bb) < 5184) continue;
        k++; if (ab / Math.sqrt(aa * bb) > 0.975) bon++;
      }
      dire(`images : ${bon}/${k} identiques à celles du banc`);
    } else dire('pas d\'images');
  }
} catch (e) { dire('échec', e.message); } finally { h.fermer(); }
process.exit(0);
