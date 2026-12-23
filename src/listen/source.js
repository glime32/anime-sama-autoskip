// Du lien d'un lecteur à la liste de ses segments vidéo, dans la variante la plus légère.
// Rien n'est exécuté : la page du lecteur est seulement lue.

async function read(url, { headers, signal } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers, signal: signal || AbortSignal.timeout(30000), priority: 'low' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r;
    } catch (e) {
      if (attempt >= 3 || signal?.aborted) throw e;
      await new Promise((done) => setTimeout(done, 1500 * (attempt + 1)));
    }
  }
}

export async function readBytes(url, options) {
  return (await read(url, options)).arrayBuffer();
}

// « eval(function(p,a,c,k,e,d) … » : une table de mots à remettre à leur place
export function unpack(html) {
  let text = html;
  for (const m of html.matchAll(/}\('((?:[^'\\]|\\.)*)',(\d+),(\d+),'((?:[^'\\]|\\.)*)'\.split\('\|'\)/g)) {
    const words = m[4].split('|');
    const base = Number(m[2]);
    text += m[1].replace(/\\'/g, "'").replace(/\b\w+\b/g, (w) => words[parseInt(w, base)] || w);
  }
  return text;
}

export function findStream(html) {
  const urls = unpack(html).match(/https?:\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*/g) || [];
  return urls[0] || null;
}

export function parseVariants(text, url) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const variants = [];
  lines.forEach((l, i) => {
    if (!l.startsWith('#EXT-X-STREAM-INF')) return;
    const uri = lines.slice(i + 1).find((x) => x && !x.startsWith('#'));
    if (uri) variants.push({ bandwidth: Number(l.match(/[:,]BANDWIDTH=(\d+)/)?.[1]) || Infinity, url: new URL(uri, url).href });
  });
  return variants.sort((a, b) => a.bandwidth - b.bandwidth);
}

export function parseSegments(text, url) {
  const segments = [];
  let start = 0;
  let duration = 0;
  for (const l of text.split(/\r?\n/).map((x) => x.trim())) {
    if (l.startsWith('#EXTINF:')) duration = parseFloat(l.slice(8)) || 0;
    else if (l && !l.startsWith('#')) {
      segments.push({ url: new URL(l, url).href, start, duration });
      start += duration;
    }
  }
  return segments;
}

// { segments, duration, bandwidth } ; null si ce lecteur n'a pas de flux HLS lisible
export async function openPlaylist(embedUrl, options = {}) {
  const stream = findStream(await (await read(embedUrl, options)).text());
  if (!stream) return null;
  let answer = await read(stream, options);
  let text = await answer.text();
  let bandwidth = Infinity;
  if (!text.includes('#EXTINF')) {
    const [lightest] = parseVariants(text, answer.url || stream);
    if (!lightest) return null;
    bandwidth = lightest.bandwidth;
    answer = await read(lightest.url, options);
    text = await answer.text();
  }
  const segments = parseSegments(text, answer.url || stream);
  if (segments.length < 5) return null;
  const last = segments[segments.length - 1];
  return { segments, bandwidth, duration: last.start + last.duration };
}
