// Le son (30/12, « quand jfais reprendre mon anime le son est coupé, pareil à chaque fois que je mets pause »).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirTheatre } from './theatre.mjs';

const calme = () => new Promise((r) => setImmediate(r));
const objet = (classe) => ({ getAttribute: (a) => (a === 'class' ? classe : null), contains: () => false });
const bouton = objet('jw-icon jw-icon-volume');
const choix = (t) => t.dit('VOLUME_CHANGED').map((m) => ({ ...m.payload }));
const pause = (t) => { t.video.pause(); t.avancer(1000); t.video.play(); t.avancer(1000); };
const couper = (t, muted, cible) => {
  if (cible) t.toucher('pointerdown', { composedPath: () => [cible, t.video] });
  t.video.muted = muted;
  t.evt('volumechange');
  t.avancer(100);
};
function enLecture(playerPrefs = { volume: 0.8, muted: false }) {
  const t = ouvrirTheatre();
  t.commencer(null, { playerPrefs, settings: { enabled: true, preserveVolume: true } });
  t.avancer(2000);
  return t;
}

test('le lecteur se coupe seul : ce n est pas son choix, rien n est retenu', () => {
  const t = enLecture();
  couper(t, true);
  assert.deepEqual(choix(t), []);
});

test('coupé sans lui : son premier toucher rend le son, la pause ne le recoupe pas', () => {
  const t = enLecture();
  couper(t, true);
  t.toucher('touchend');
  t.avancer(600);
  assert.equal(t.video.muted, false);
  pause(t);
  assert.equal(t.video.muted, false);
});

test('il remet le son au bouton : la pause d après ne le recoupe pas', () => {
  const t = enLecture({ volume: 0.8, muted: true });
  assert.equal(t.video.muted, true);
  couper(t, false, bouton);
  assert.deepEqual(choix(t).at(-1), { volume: 0.8, muted: false });
  pause(t);
  assert.equal(t.video.muted, false);
});

test('il coupe le son au bouton : retenu, et la pause le garde coupé', () => {
  const t = enLecture();
  couper(t, true, bouton);
  assert.deepEqual(choix(t).at(-1), { volume: 0.8, muted: true });
  t.toucher('touchend');
  t.avancer(600);
  pause(t);
  assert.equal(t.video.muted, true);
});

test('un appui sur l image juste avant ne compte pas comme le bouton du son', () => {
  const t = enLecture();
  couper(t, true, objet('jw-media'));
  assert.deepEqual(choix(t), []);
});

test('mise à jour pendant une lecture muette sans lui : rien de retenu, le toucher rend le son', () => {
  const t = enLecture();
  couper(t, true);
  t.remplacer();
  t.regler({ timestamps: null, playerPrefs: { volume: 0.8, muted: false }, settings: { enabled: true, preserveVolume: true } });
  t.avancer(1000);
  assert.equal(choix(t).some((c) => c.muted), false);
  assert.equal(t.video.muted, true, 'pas de son sans geste');
  t.toucher('touchend');
  t.avancer(600);
  assert.equal(t.video.muted, false);
});

test('le lecteur se souvient d être muet et part seul : jamais arrêté, et le premier toucher rend le son', async () => {
  for (const [volume, autoTransitioned] of [[0.8, true], [null, true], [0.8, false]]) {
    const t = ouvrirTheatre({ refuseSon: true });
    t.video.muted = true;
    t.video.play();
    t.regler({ timestamps: null, autoTransitioned, playerPrefs: { volume, muted: false }, settings: { enabled: true, preserveVolume: true } });
    for (let i = 0; i < 8; i++) { await calme(); t.avancer(300); }
    assert.deepEqual([t.video.paused, t.video.muted], [false, true], `volume ${volume}, lancée seule ${autoTransitioned}`);
    t.geste.isActive = true;
    t.toucher('touchend');
    t.avancer(600);
    assert.deepEqual([t.video.paused, t.video.muted], [false, false]);
    assert.deepEqual(choix(t), []);
  }
});

test('le lecteur se coupe seul puis remet le son avant de partir : lancé muet quand même, au même volume', async () => {
  const t = ouvrirTheatre({ refuseSon: true });
  t.video.volume = 0.9;
  t.regler({ timestamps: null, playerPrefs: { volume: null, muted: false }, settings: { enabled: true, preserveVolume: true } });
  couper(t, true);
  couper(t, false);
  t.regler({ timestamps: null, autoTransitioned: true, playerPrefs: { volume: null, muted: false }, settings: { enabled: true, preserveVolume: true } });
  for (let i = 0; i < 8; i++) { await calme(); t.avancer(300); }
  assert.deepEqual([t.video.paused, t.video.muted], [false, true]);
  t.geste.isActive = true;
  t.toucher('touchend');
  assert.deepEqual([t.video.paused, t.video.muted, t.video.volume], [false, false, 0.9]);
});

test('refusé sans geste, puis repris par la notification du téléphone : le son revient', async () => {
  const t = ouvrirTheatre({ refuseSon: true });
  t.regler({ timestamps: null, autoTransitioned: true, playerPrefs: { volume: 0.8, muted: false }, settings: { enabled: true, preserveVolume: true } });
  for (let i = 0; i < 4; i++) { await calme(); t.avancer(300); }
  assert.deepEqual([t.video.paused, t.video.muted], [false, true]);
  assert.deepEqual(choix(t), []);
  t.video.pause();
  t.avancer(1000);
  t.geste.isActive = true;
  t.video.play();
  t.avancer(1000);
  assert.equal(t.video.muted, false);
});
