// MPEG-TS → son AAC (ADTS) et images H.264 (Annex B), avec leurs horodatages en secondes.
// Un paquet PES ne contient pas toujours une image entière : chez Uqload, il déborde de quelques octets sur la
// suivante, parfois d'un segment à l'autre. Les images sont donc recoupées sur leur délimiteur (NAL 9).

function readPts(b, p) {
  return (((b[p] & 0x0e) * 0x20000000) + (b[p + 1] << 22) + ((b[p + 2] & 0xfe) << 14) + (b[p + 3] << 7) + (b[p + 4] >> 1)) / 90000;
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// Paquets TS → charges utiles des deux flux, avec la place des débuts de PES
function split(buffer) {
  const b = new Uint8Array(buffer);
  let offset = 0;
  while (offset + 376 < b.length && !(b[offset] === 0x47 && b[offset + 188] === 0x47)) offset++;
  let pmt = -1;
  const pid = { audio: -1, video: -1 };
  const audio = [];
  let audioPts = null;
  const video = [];
  const stamps = [];
  let videoLength = 0;

  for (let i = offset; i + 188 <= b.length; i += 188) {
    if (b[i] !== 0x47 || !(b[i + 3] & 0x10)) continue;
    const start = (b[i + 1] & 0x40) !== 0;
    const id = ((b[i + 1] & 0x1f) << 8) | b[i + 2];
    let p = i + 4;
    if (b[i + 3] & 0x20) p += 1 + b[p];
    const end = i + 188;
    if (p >= end) continue;

    if (id === 0 && pmt < 0 && start) {
      const s = p + 1 + b[p];
      for (let q = s + 8; q + 4 <= end - 4; q += 4) {
        if ((b[q] << 8) | b[q + 1]) { pmt = ((b[q + 2] & 0x1f) << 8) | b[q + 3]; break; }
      }
    } else if (id === pmt && start && pid.audio < 0 && pid.video < 0) {
      const s = p + 1 + b[p];
      const stop = Math.min(end, s + 3 + (((b[s + 1] & 0x0f) << 8) | b[s + 2]) - 4);
      let q = s + 12 + (((b[s + 10] & 0x0f) << 8) | b[s + 11]);
      while (q + 5 <= stop) {
        const stream = ((b[q + 1] & 0x1f) << 8) | b[q + 2];
        if (b[q] === 0x0f && pid.audio < 0) pid.audio = stream;
        if (b[q] === 0x1b && pid.video < 0) pid.video = stream;
        q += 5 + (((b[q + 3] & 0x0f) << 8) | b[q + 4]);
      }
    } else if (id === pid.audio || id === pid.video) {
      let pts = null;
      if (start && b[p] === 0 && b[p + 1] === 0 && b[p + 2] === 1) {
        pts = b[p + 7] & 0x80 ? readPts(b, p + 9) : null;
        p += 9 + b[p + 8];
      }
      if (id === pid.video) {
        if (pts !== null) stamps.push({ at: videoLength, pts });
        if (p < end) { video.push(b.subarray(p, end)); videoLength += end - p; }
      } else {
        if (pts !== null) audioPts ??= pts;
        if (p < end) audio.push(b.subarray(p, end));
      }
    }
  }
  return { audio: join(audio), audioPts, video: join(video), stamps };
}

// Débuts d'images : les délimiteurs (NAL 9) ; à défaut, les débuts de PES
function pictureStarts(d, stamps) {
  const starts = [];
  for (let i = 0; i + 3 < d.length; i++) {
    if (d[i + 2] > 1) { i += 2; continue; }
    if (d[i] === 0 && d[i + 1] === 0 && d[i + 2] === 1) {
      if ((d[i + 3] & 0x1f) === 9) starts.push(i > 0 && d[i - 1] === 0 ? i - 1 : i);
      i += 3;
    }
  }
  return starts.length ? starts : stamps.map((s) => s.at);
}

// Image clé ? servant de référence à d'autres ? et le profil, s'il est annoncé
function describe(d) {
  let key = false;
  let reference = false;
  let codec = null;
  for (let i = 0; i + 4 < d.length; i++) {
    if (d[i] !== 0 || d[i + 1] !== 0 || d[i + 2] !== 1) continue;
    const type = d[i + 3] & 0x1f;
    if (type === 5) key = true;
    if (type === 7) codec = `avc1.${[d[i + 4], d[i + 5], d[i + 6]].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
    if (type === 1 || type === 5) {
      reference = (d[i + 3] & 0x60) !== 0;
      break;
    }
    i += 3;
  }
  return { key, reference, codec };
}

// Lecteur de segments qui se suivent. push() rend le son du segment et les images complètes ;
// la dernière image attend le segment suivant, qui peut en contenir la fin.
export function createDemuxer() {
  let pending = null;
  const finish = () => {
    if (!pending) return [];
    const data = join(pending.parts);
    const unit = { pts: pending.pts, data, ...describe(data) };
    pending = null;
    return unit.pts === null ? [] : [unit];
  };
  return {
    push(buffer) {
      const { audio, audioPts, video, stamps } = split(buffer);
      const starts = pictureStarts(video, stamps);
      const units = [];
      // Ce qui précède la première image appartient à la dernière du segment d'avant
      const lead = starts.length ? starts[0] : video.length;
      if (pending && lead > 0) pending.parts.push(video.subarray(0, lead));
      let s = 0;
      starts.forEach((from, k) => {
        units.push(...finish());
        // L'horodatage d'un PES vaut pour la première image qui commence dedans
        while (s + 1 < stamps.length && stamps[s + 1].at <= from) s++;
        const stamp = stamps[s];
        const fresh = stamp && stamp.at <= from && !stamp.used;
        if (fresh) stamp.used = true;
        const last = units[units.length - 1]?.pts ?? null;
        pending = { pts: fresh ? stamp.pts : last, parts: [video.subarray(from, k + 1 < starts.length ? starts[k + 1] : video.length)] };
      });
      return { audio, audioPts, video: units, videoPts: stamps.length ? Math.min(...stamps.slice(0, 8).map((x) => x.pts)) : null };
    },
    flush: finish
  };
}
