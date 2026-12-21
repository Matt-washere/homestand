'use strict';
// Reading fragmented MP4: used by the window for its buffer (mse.js), and by the app for keeping live TV to rewind (rewind.js).
// Length of ftyp+moov once fully received, else 0.
function initLength(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let o = 0;
  while (o + 8 <= buf.length) {
    const n = dv.getUint32(o);
    if (n < 8 || o + n > buf.length) return 0;
    const type = String.fromCharCode(...buf.subarray(o + 4, o + 8));
    o += n;
    if (type === 'moov') return o;
  }
  return 0;
}

// Cuts the stream into whole fragments (moof + mdat), so something else can be put in the buffer between two of them.
class Fragments {
  constructor() { this.parts = []; this.size = 0; this.need = 8; }
  // Returns the fragments completed by this piece, if any.
  push(piece) {
    this.parts.push(piece);
    this.size += piece.length;
    if (this.size < this.need) return [];
    const j = join(this.parts);
    const dv = new DataView(j.buffer, j.byteOffset, j.byteLength);
    const out = [];
    let cut = 0;
    let o = 0;
    let need = 8;
    while (o + 8 <= j.length) {
      const n = dv.getUint32(o);
      if (n < 8) { o = j.length; out.push(j.subarray(cut)); cut = o; break; } // not something ffmpeg writes: pass it on as it is
      if (o + n > j.length) { need = o + n; break; }
      const mdat = dv.getUint32(o + 4) === 0x6d646174;
      o += n;
      need = o + 8;
      if (mdat) { out.push(j.subarray(cut, o)); cut = o; }
    }
    this.parts = cut < j.length ? [j.slice(cut)] : [];
    this.size = j.length - cut;
    this.need = Math.max(8, need - cut);
    return out;
  }
  rest() { const j = join(this.parts); this.parts = []; this.size = 0; return j; }
}
function join(parts) {
  if (parts.length === 1) return parts[0];
  const j = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { j.set(p, o); o += p.length; }
  return j;
}
// The boxes directly inside buf[from, to): [type, start of contents, end]
function boxes(buf, from = 0, to = buf.length) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = [];
  for (let o = from; o + 8 <= to;) { const n = dv.getUint32(o); if (n < 8) break; out.push([String.fromCharCode(...buf.subarray(o + 4, o + 8)), o + 8, Math.min(to, o + n)]); o += n; }
  return out;
}
const inside = (buf, b, type) => (b ? boxes(buf, b[1], b[2]).filter((x) => x[0] === type) : []);
// The picture track's number and clock, from the header.
function pictureTrack(init) {
  const dv = new DataView(init.buffer, init.byteOffset, init.byteLength);
  const moov = boxes(init).find((b) => b[0] === 'moov');
  for (const trak of inside(init, moov, 'trak')) {
    const [mdia] = inside(init, trak, 'mdia');
    const [hdlr] = inside(init, mdia, 'hdlr');
    if (!hdlr || dv.getUint32(hdlr[1] + 8) !== 0x76696465) continue; // 'vide'
    const [tkhd] = inside(init, trak, 'tkhd');
    const [mdhd] = inside(init, mdia, 'mdhd');
    return { id: dv.getUint32(tkhd[1] + (init[tkhd[1]] ? 20 : 12)), scale: dv.getUint32(mdhd[1] + (init[mdhd[1]] ? 20 : 12)) };
  }
  return null;
}
// When a fragment's first picture is shown and decoded, and whether it stands on its own.
function firstPicture(frag, track) {
  const dv = new DataView(frag.buffer, frag.byteOffset, frag.byteLength);
  const moof = boxes(frag).find((b) => b[0] === 'moof');
  for (const traf of inside(frag, moof, 'traf')) {
    const [tfhd] = inside(frag, traf, 'tfhd');
    if (dv.getUint32(tfhd[1] + 4) !== track.id) continue;
    const [tfdt] = inside(frag, traf, 'tfdt');
    const [trun] = inside(frag, traf, 'trun');
    if (!tfdt || !trun) return null;
    const hf = dv.getUint32(tfhd[1]) & 0xffffff;
    let p = tfhd[1] + 8;
    for (const [bit, n] of [[1, 8], [2, 4], [8, 4], [16, 4]]) if (hf & bit) p += n;
    let flags = hf & 32 ? dv.getUint32(p) : 0;
    const rf = dv.getUint32(trun[1]) & 0xffffff;
    p = trun[1] + 8;
    if (rf & 1) p += 4;
    if (rf & 4) { flags = dv.getUint32(p); p += 4; }
    if (rf & 0x100) p += 4;
    if (rf & 0x200) p += 4;
    if (rf & 0x400) { if (!(rf & 4)) flags = dv.getUint32(p); p += 4; }
    const shift = rf & 0x800 ? dv.getInt32(p) : 0;
    const dts = frag[tfdt[1]] ? Number(dv.getBigInt64(tfdt[1] + 4)) : dv.getUint32(tfdt[1] + 4);
    return { pts: (dts + shift) / track.scale, dts: dts / track.scale, key: !(flags & 0x10000) };
  }
  return null;
}
// The first track of any kind, for a channel with sound only.
function anyTrack(init) {
  const dv = new DataView(init.buffer, init.byteOffset, init.byteLength);
  const [trak] = inside(init, boxes(init).find((b) => b[0] === 'moov'), 'trak');
  if (!trak) return null;
  const [tkhd] = inside(init, trak, 'tkhd');
  const [mdhd] = inside(init, inside(init, trak, 'mdia')[0], 'mdhd');
  return { id: dv.getUint32(tkhd[1] + (init[tkhd[1]] ? 20 : 12)), scale: dv.getUint32(mdhd[1] + (init[mdhd[1]] ? 20 : 12)) };
}
if (typeof module !== 'undefined') module.exports = { initLength, Fragments, pictureTrack, anyTrack, firstPicture };
