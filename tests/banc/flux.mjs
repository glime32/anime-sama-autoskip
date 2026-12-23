// Trouve la playlist (ou le MP4) derrière une page de lecteur, sans exécuter son code.
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';

export async function lire(url, referer, options = {}) {
  for (let essai = 0; ; essai++) {
    try {
      const r = await fetch(url, { headers: { Referer: referer, 'User-Agent': UA, ...options }, signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return { url: r.url, octets: Buffer.from(await r.arrayBuffer()), entetes: r.headers };
    } catch (e) {
      if (essai >= 4) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (essai + 1)));
    }
  }
}

// « eval(function(p,a,c,k,e,d) … » : simple table de mots à remettre à leur place
function deplier(html) {
  let texte = html;
  for (const m of html.matchAll(/}\('((?:[^'\\]|\\.)*)',(\d+),(\d+),'((?:[^'\\]|\\.)*)'\.split\('\|'\)/g)) {
    const mots = m[4].split('|');
    const base = Number(m[2]);
    texte += m[1].replace(/\\'/g, "'").replace(/\b\w+\b/g, (w) => mots[parseInt(w, base)] || w);
  }
  return texte;
}

export async function trouverFlux(embed) {
  const { octets } = await lire(embed, 'https://anime-sama.tv/');
  const texte = deplier(octets.toString('utf8'));
  const urls = [...new Set(texte.match(/https?:\/\/[^"'\s\\]+\.(?:m3u8|mp4)[^"'\s\\]*/g) || [])];
  return urls.find((u) => /m3u8/.test(u)) || urls[0] || null;
}

export async function lirePlaylist(embed) {
  const referer = `${new URL(embed).origin}/`;
  const flux = await trouverFlux(embed);
  if (!flux) return { flux: null };
  if (!/m3u8/.test(flux)) return { flux, referer };
  let { octets, url } = await lire(flux, referer);
  const maitre = octets.toString('utf8');
  const variantes = [];
  if (!maitre.includes('#EXTINF')) {
    const lignes = maitre.split(/\r?\n/).map((l) => l.trim());
    lignes.forEach((l, i) => {
      if (l.startsWith('#EXT-X-STREAM-INF')) {
        const suite = lignes.slice(i + 1).find((x) => x && !x.startsWith('#'));
        variantes.push({ debit: Number(l.match(/[:,]BANDWIDTH=(\d+)/)?.[1]), taille: l.match(/RESOLUTION=([\dx]+)/)?.[1], url: new URL(suite, url).href });
      }
    });
    variantes.sort((a, b) => a.debit - b.debit);
    ({ octets, url } = await lire(variantes[0].url, referer));
  }
  const imagesCles = maitre.match(/I-FRAME-STREAM-INF:[^\n]*URI="([^"]+)"/)?.[1];
  const audioSeul = maitre.match(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*URI="([^"]+)"/)?.[1];
  let t = 0;
  let duree = 0;
  const segments = [];
  for (const l of octets.toString('utf8').split(/\r?\n/).map((x) => x.trim())) {
    if (l.startsWith('#EXTINF:')) duree = parseFloat(l.slice(8));
    else if (l && !l.startsWith('#')) {
      segments.push({ url: new URL(l, url).href, debut: t, duree });
      t += duree;
    }
  }
  return {
    flux, referer, segments, duree: t, variantes,
    imagesCles: imagesCles ? new URL(imagesCles, flux).href : null,
    audioSeul: audioSeul ? new URL(audioSeul, flux).href : null
  };
}

if (import.meta.main) {
  for (const embed of process.argv.slice(2)) {
    try {
      const p = await lirePlaylist(embed);
      const s = p.segments?.[0];
      const tete = s ? await fetch(s.url, { headers: { Referer: p.referer, 'User-Agent': UA, Range: 'bytes=0-399' } }) : null;
      const o = tete ? Buffer.from(await tete.arrayBuffer()) : Buffer.alloc(0);
      console.log(new URL(embed).hostname, '|', p.flux ? new URL(p.flux).hostname + new URL(p.flux).pathname.slice(-22) : 'aucun flux', '|', p.variantes?.map((v) => `${v.taille}@${Math.round(v.debit / 1000)}k`).join(' '),
        '|', p.segments?.length, 'segments de', s?.duree, 's', Math.round(p.duree || 0), 's', '| images', !!p.imagesCles, '| audio seul', !!p.audioSeul,
        '| TS', o[0] === 0x47, '| début', o.subarray(0, 8).toString('hex'), '| CORS', tete?.headers.get('access-control-allow-origin'), '| cache', tete?.headers.get('cache-control'), '| taille', tete?.headers.get('content-range'));
    } catch (e) { console.log(embed, e.message); }
  }
}
