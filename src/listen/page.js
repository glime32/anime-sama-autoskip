// Page cachée de l'extension : relie le travailleur au service worker, et décode le son
// (le rééchantillonnage n'existe que dans une page).
const worker = new Worker('worker.js', { type: 'module' });

async function decode({ id, bytes, rate }) {
  try {
    const sound = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.buffer);
    const pcm = sound.getChannelData(0).slice();
    if (sound.numberOfChannels > 1) {
      const right = sound.getChannelData(1);
      for (let i = 0; i < pcm.length; i++) pcm[i] = (pcm[i] + right[i]) / 2;
    }
    worker.postMessage({ type: 'decoded', id, pcm }, [pcm.buffer]);
  } catch {
    worker.postMessage({ type: 'decoded', id, pcm: null });
  }
}

worker.onmessage = ({ data }) => {
  if (data.type === 'decode') decode(data);
  else chrome.runtime.sendMessage({ type: 'AS_LISTENED', detail: data }).catch(() => {});
};
worker.onerror = (e) => chrome.runtime.sendMessage({ type: 'AS_LISTENED', detail: { type: 'idle', error: e.message } }).catch(() => {});

// Plus rien à écouter : la page se ferme et rend sa mémoire
let closing = null;
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'AS_LISTEN') return false;
  clearTimeout(closing);
  if (msg.detail.type === 'rest') closing = setTimeout(() => window.close(), 20000);
  else worker.postMessage(msg.detail);
  return false;
});
chrome.runtime.sendMessage({ type: 'AS_LISTENED', detail: { type: 'ready' } }).catch(() => {});
