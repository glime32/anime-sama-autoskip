// Helium sans fenêtre, muet, au profil jetable : rien ne touche le vrai navigateur ni ses reprises.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

// options : arguments de plus pour Helium ; journalNavigateur : fichier où garder ce qu'il écrit
export async function ouvrirHelium({ extension = null, limiteSec = 110, surErreur = () => {}, options = [], journalNavigateur = null } = {}) {
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-essai-'));
  const port = 19000 + (process.pid % 900);
  // Dans un profil tout neuf, uBlock retient toutes les requêtes une vingtaine de secondes, environ une minute après
  // le lancement, le temps de compiler ses listes. MODELE : un profil où c'est déjà fait (voir preparer-profil.mjs).
  if (process.env.MODELE && fs.existsSync(process.env.MODELE)) fs.cpSync(process.env.MODELE, profil, { recursive: true });
  else {
    fs.mkdirSync(`${profil}/Default`);
    fs.writeFileSync(`${profil}/Default/Preferences`, JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
  }

  // timeout : même si ce script est tué, le navigateur d'essai s'arrête tout seul
  spawn('timeout', [
    '-k', '3', String(limiteSec + 15), 'nice', '-n', '19', '/usr/bin/helium-browser',
    `--user-data-dir=${profil}`, `--remote-debugging-port=${port}`,
    ...(extension ? [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] : []),
    '--headless=new', '--mute-audio', '--no-first-run', '--autoplay-policy=no-user-gesture-required',
    '--window-size=1280,800',
    '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
    ...options, 'about:blank'
  ], { stdio: journalNavigateur ? ['ignore', 'ignore', fs.openSync(journalNavigateur, 'w')] : 'ignore', detached: true });

  const fermer = () => {
    try { execFileSync('pkill', ['-9', '-f', `user-data-dir=${profil}`]); } catch {}
    fs.rmSync(profil, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  };
  const garde = setTimeout(() => { console.log('temps écoulé'); fermer(); process.exit(1); }, limiteSec * 1000);

  let adresse = null;
  for (let i = 0; i < 80 && !adresse; i++) {
    await attendre(200);
    try { adresse = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch {}
  }
  if (!adresse) { fermer(); throw new Error("Helium n'a pas démarré"); }

  const ws = new WebSocket(adresse);
  await new Promise((r) => { ws.onopen = r; });
  let n = 0;
  const attentes = new Map();
  const sessions = new Map();
  const ecoutes = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      if ((d.url || d.stackTrace?.callFrames?.[0]?.url || '').startsWith('chrome-extension')) surErreur(d.exception?.description || d.text);
    }
    if (m.method) for (const f of ecoutes) f(m);
    if (m.id) { attentes.get(m.id)?.(m.result); attentes.delete(m.id); }
  };
  const cdp = (method, params = {}, sessionId, delai = 12000) => new Promise((r) => {
    const id = ++n;
    attentes.set(id, r);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
    setTimeout(() => { attentes.delete(id); r(undefined); }, delai);
  });
  const cibles = async () => (await cdp('Target.getTargets'))?.targetInfos || [];
  const entrer = async (t) => {
    if (!sessions.has(t.targetId)) {
      const { sessionId } = (await cdp('Target.attachToTarget', { targetId: t.targetId, flatten: true })) || {};
      if (!sessionId) return null;
      sessions.set(t.targetId, sessionId);
      await cdp('Runtime.enable', {}, sessionId);
    }
    return sessions.get(t.targetId);
  };
  const js = async (session, expression, delai) =>
    (await cdp('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression }, session, delai))?.result?.value;

  const page = await entrer((await cibles()).find((t) => t.type === 'page'));
  return {
    page, js, cdp, cibles, entrer, profil,
    ecouter: (f) => ecoutes.push(f),
    aller: (url) => cdp('Page.navigate', { url }, page),
    fermer: () => { clearTimeout(garde); ws.close(); fermer(); }
  };
}
