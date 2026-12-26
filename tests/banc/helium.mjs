// Helium sans fenêtre, muet, au profil jetable : rien ne touche le vrai navigateur ni ses reprises.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const attendre = (ms) => new Promise((r) => setTimeout(r, ms));

// options : arguments de plus pour Helium ; journalNavigateur : fichier où garder ce qu'il écrit
// lectureLibre : false laisse la vraie règle de lecture automatique du navigateur
export async function ouvrirHelium({ extension = null, limiteSec = 110, surErreur = () => {}, options = [], journalNavigateur = null, lectureLibre = true } = {}) {
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'autoskip-essai-'));
  const port = 19000 + (process.pid % 900);
  // Dans un profil tout neuf, uBlock retient toutes les requêtes une vingtaine de secondes, environ une minute après
  // le lancement, le temps de compiler ses listes. MODELE : un profil où c'est déjà fait (voir preparer-profil.mjs).
  // Le verrou (Singleton…) n'est jamais copié : Helium croirait le profil déjà ouvert ailleurs, et le demanderait.
  const copier = (de, vers) => fs.cpSync(de, vers, { recursive: true, verbatimSymlinks: true, filter: (f) => !/\/(Singleton\w+|Cache|Code Cache|run|muets)$/.test(f) });
  if (process.env.MODELE && fs.existsSync(process.env.MODELE)) copier(process.env.MODELE, profil);
  else {
    fs.mkdirSync(`${profil}/Default`);
    fs.writeFileSync(`${profil}/Default/Preferences`, JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
  }

  // Un profil à part a ses propres hôtes natifs : celui qui reconnaît un partage de connexion
  const hote = path.join(os.homedir(), '.config/net.imput.helium/NativeMessagingHosts/com.glime.autoskip.json');
  if (fs.existsSync(hote)) {
    fs.mkdirSync(`${profil}/NativeMessagingHosts`, { recursive: true });
    fs.copyFileSync(hote, `${profil}/NativeMessagingHosts/com.glime.autoskip.json`);
  }

  // Jamais rien sur son écran (23/12, une boîte « profil déjà utilisé » par-dessus son épisode). « --headless » ne suffit
  // pas : Helium lance kdialog ou zenity à part, qui trouvent l'écran par l'environnement, ou seuls dans XDG_RUNTIME_DIR.
  // L'essai n'a donc ni écran, ni bus de session, ni ces programmes : à leur place, un script qui note la demande.
  const muets = `${profil}/muets`;
  const boites = `${profil}/boites.txt`;
  fs.mkdirSync(muets);
  fs.mkdirSync(`${profil}/run`, { mode: 0o700 });
  for (const nom of ['kdialog', 'zenity', 'yad', 'xmessage', 'notify-send', 'xdg-open', 'xdg-settings', 'xdg-mime']) {
    fs.writeFileSync(`${muets}/${nom}`, `#!/bin/sh\nprintf '%s\\n' "${nom} $*" >> '${boites}'\nexit 1\n`, { mode: 0o755 });
  }
  const env = {
    HOME: process.env.HOME, LANG: process.env.LANG || 'fr_FR.UTF-8', PATH: `${muets}:/usr/local/bin:/usr/bin:/bin`,
    XDG_RUNTIME_DIR: `${profil}/run`, DBUS_SESSION_BUS_ADDRESS: 'disabled:', QT_QPA_PLATFORM: 'offscreen', GDK_BACKEND: 'none', AUTOSKIP_ESSAI: '1'
  };

  // timeout : même si ce script est tué, le navigateur d'essai s'arrête tout seul. Le programme lui-même, pas son
  // lanceur, qui ajoute les options de l'écran.
  const lance = spawn('timeout', [
    '-k', '3', String(limiteSec + 15), 'nice', '-n', '19', process.env.HELIUM || '/opt/helium-browser-bin/helium',
    `--user-data-dir=${profil}`, `--remote-debugging-port=${port}`,
    ...(extension ? [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] : []),
    '--headless=new', '--ozone-platform=headless', '--password-store=basic', '--mute-audio', '--no-first-run', ...(lectureLibre ? ['--autoplay-policy=no-user-gesture-required'] : []),
    '--window-size=1280,800',
    // Lancé derrière un relais qui plafonne le débit : le navigateur y passe aussi
    ...(process.env.BRIDE || process.env.HTTPS_PROXY ? [`--proxy-server=${process.env.BRIDE || process.env.HTTPS_PROXY}`] : []),
    '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
    ...options, 'about:blank'
  ], { env, stdio: journalNavigateur ? ['ignore', 'ignore', fs.openSync(journalNavigateur, 'w')] : 'ignore', detached: true });

  // Tout ce qu'il a lancé : son groupe, puis ce qui porte encore le nom de ce profil (nom unique, tiré au hasard)
  const fermer = () => {
    try { process.kill(-lance.pid, 'SIGKILL'); } catch {}
    try { execFileSync('pkill', ['-9', '-f', path.basename(profil)]); } catch {}
    if (fs.existsSync(boites)) console.log('BOÎTES demandées (jamais affichées) :', fs.readFileSync(boites, 'utf8').trim().slice(0, 300));
    // GARDER : les épisodes écoutés resservent d'un essai à l'autre, sans les retélécharger
    if (process.env.GARDER) copier(profil, process.env.GARDER);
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
