'use strict';
// Feeds the local ffmpeg stream into a <video>. Handles seeking, buffering limits, live reconnects,
// and falls back to re-encoding when the window can't decode a format.
const HEVC_OK = ['hvc1.1.6.L120.90', 'hvc1.2.4.L153.B0'].every((c) => MediaSource.isTypeSupported(`video/mp4; codecs="${c}"`));

// Works out the exact codec string the browser wants from the stream's own header.
function codecString(init) {
  const find = (s) => {
    const c = [...s].map((x) => x.charCodeAt(0));
    for (let i = 0; i < init.length - 4; i++) if (c.every((x, n) => init[i + n] === x)) return i + 4;
    return -1;
  };
  const hx = (n) => n.toString(16).padStart(2, '0').toUpperCase();
  const dd = (n) => String(n).padStart(2, '0');
  const out = [];
  let p;
  if ((p = find('avcC')) > 0) out.push(`avc1.${hx(init[p + 1])}${hx(init[p + 2])}${hx(init[p + 3])}`);
  else if ((p = find('hvcC')) > 0) {
    const b = init[p + 1];
    let flags = ((init[p + 2] << 24) | (init[p + 3] << 16) | (init[p + 4] << 8) | init[p + 5]) >>> 0;
    let rev = 0;
    for (let i = 0; i < 32; i++) { rev = ((rev << 1) | (flags & 1)) >>> 0; flags >>>= 1; }
    const cons = [...init.slice(p + 6, p + 12)];
    while (cons.length && !cons[cons.length - 1]) cons.pop();
    out.push(`hvc1.${['', 'A', 'B', 'C'][b >> 6]}${b & 31}.${rev.toString(16).toUpperCase()}.${b & 32 ? 'H' : 'L'}${init[p + 12]}${cons.map((c) => '.' + c.toString(16).toUpperCase()).join('')}`);
  } else if ((p = find('av1C')) > 0) {
    const f = init[p + 2];
    out.push(`av01.${init[p + 1] >> 5}.${dd(init[p + 1] & 31)}${f & 128 ? 'H' : 'M'}.${f & 64 ? (f & 32 ? 12 : 10) : '08'}`);
  } else if ((p = find('vpcC')) > 0) {
    out.push(`vp09.${dd(init[p + 4])}.${dd(init[p + 5])}.${dd(init[p + 6] >> 4)}`);
  }
  if (find('mp4a') > 0) out.push('mp4a.40.2');
  return out.join(',');
}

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

// Sound and picture arrive together. For their own buffers, each gets a copy with the other's tables blanked out; where
// the data sits doesn't change. In one buffer, sound starting a moment before the picture would cut the last pictures before a join.
function trackIds(init) {
  const dv = new DataView(init.buffer, init.byteOffset, init.byteLength);
  const moov = boxes(init).find((b) => b[0] === 'moov');
  return inside(init, moov, 'trak').map((t) => { const [k] = inside(init, t, 'tkhd'); return dv.getUint32(k[1] + (init[k[1]] ? 20 : 12)); });
}
function only(buf, id) {
  const j = buf.slice();
  const dv = new DataView(j.buffer);
  const blank = (b) => dv.setUint32(b[1] - 4, 0x66726565); // 'free'
  let left = 0;
  for (const top of boxes(j)) {
    if (top[0] === 'moov') {
      for (const t of inside(j, top, 'trak')) { const [k] = inside(j, t, 'tkhd'); if (dv.getUint32(k[1] + (j[k[1]] ? 20 : 12)) !== id) blank(t); else left++; }
      for (const x of inside(j, top, 'mvex')) for (const t of inside(j, x, 'trex')) if (dv.getUint32(t[1] + 4) !== id) blank(t);
    } else if (top[0] === 'moof') for (const t of inside(j, top, 'traf')) { const [k] = inside(j, t, 'tfhd'); if (dv.getUint32(k[1] + 4) !== id) blank(t); else left++; }
  }
  return left ? j : null;
}

// What's just before the place someone jumped to is loaded quietly afterwards, this much in all and at a time.
// Someone who has paused may well be about to step back further, and nothing else needs the connection then.
const BEHIND = { most: 40, paused: 150, step: 12 };

// Live video arrives in uneven chunks. Playing right at the front edge means stopping whenever one is late,
// so keep some seconds in hand, and more on a channel that has run dry before.
const CUSHION = { start: 6, most: 22, step: 5 };

class StreamPlayer {
  // on: { busy(bool, why), error(msg), ended(), playing(), still() }. why: 'seek' after a jump, 'load' otherwise.
  // still() comes just before the picture is about to go away.
  constructor(video, on) {
    this.v = video;
    this.on = on;
    this.gen = 0;
    this.src = null;
    this.target = null; // where we're seeking to, until playback catches up
    this.hop = false; // waiting because of a jump, rather than because the video ran dry
    this.turn = Promise.resolve(); // one thing at a time goes into the buffer
    video.addEventListener('error', () => { if (this.src && video.error) this.decodeFailed(); });
    video.addEventListener('ended', () => { if (this.src && !this.src.live) on.ended(); });
    video.addEventListener('seeked', () => { if (this.target == null) this.hop = false; });
    setInterval(() => this.tick(), 250);
  }
  busy(b) { this.on.busy(b, this.hop ? 'seek' : 'load'); }
  load(src, opts = {}) {
    this.hop = false;
    Object.assign(this, { src, tc: false, retries: 0, audio: opts.audio ?? -1, sub: opts.sub ?? -1, quality: opts.quality ?? -1, sdr: opts.sdr ?? true, back: opts.tile ? 30 : src.live ? 90 : 900, front: src.live ? 60 : opts.tile ? 45 : 120, wantPlay: true, cushion: CUSHION.start });
    this.textSub = src.subs?.some((x) => x.index === this.sub && x.type === 'text') ? this.sub : -1;
    this.run(opts.start || 0);
  }
  stop() {
    this.gen++;
    this.remote = null;
    this.src = null;
    this.target = null;
    this.primed = false;
    this.hop = false;
    this.ctl?.abort();
    this.filling = null;
    clearTimeout(this.again);
    this.v.pause();
    this.v.removeAttribute('src');
    this.v.load();
  }
  ahead() {
    if (this.remote) return 0;
    const b = this.v.buffered;
    const t = this.v.currentTime;
    for (let i = 0; i < b.length; i++) if (t >= b.start(i) && t <= b.end(i)) return b.end(i) - t;
    return 0;
  }
  // Big files fill the memory there is long before the usual times are up, so what's ahead leaves room for what's behind.
  limits() {
    const secs = this.rate ? (this.src?.room || 300) * 1e6 / this.rate : Infinity;
    return { front: Math.min(this.front, Math.max(10, secs * 0.5)), back: Math.min(this.back, Math.max(10, secs * 0.35)) };
  }
  // remote: set while another device is playing this instead (see cast.js). It answers for the video element.
  time() { return this.remote ? this.remote.time() : this.target ?? this.v.currentTime; }
  // Hands over to another device: nothing more is fetched, and the last picture stays.
  lend(remote) {
    this.gen++;
    this.ctl?.abort();
    clearTimeout(this.again);
    Object.assign(this, { remote, target: null, hop: false, filling: null, dropped: null, primed: true, done: false });
    this.v.pause();
  }
  takeBack(at) { this.remote = null; if (this.src) this.run(this.src.live ? 0 : at); }
  seek(t) {
    const s = this.src;
    if (!s) return;
    if (this.remote) { if (!s.live) this.remote.seek(Math.max(0, Math.min(t, (s.duration || 1e9) - 1))); return; }
    const b = this.v.buffered;
    if (s.live) {
      if (b.length) this.v.currentTime = Math.max(b.start(0), Math.min(t, b.end(b.length - 1) - 1));
      return;
    }
    t = Math.max(0, Math.min(t, (s.duration || 1e9) - 1));
    if (this.target == null) {
      for (let i = 0; i < b.length; i++) if (t >= b.start(i) && t <= b.end(i) - 0.2) { if (t < this.v.currentTime) this.behind = true; this.hop = true; this.v.currentTime = t; return; }
      const f = this.filling;
      if (f && t >= f.from && t < f.to) { this.hop = true; this.v.currentTime = t; return; } // already on its way
    }
    const back = !s.fill && t < this.v.currentTime ? 15 : 0; // one step back is often followed by another
    // Collapse a burst of skips into one reconnect.
    this.target = t;
    this.hop = true;
    this.v.pause(); // stop on the frame the jump was made from
    this.busy(true);
    clearTimeout(this.again);
    this.again = setTimeout(() => this.run(t, back), 220);
  }
  goLive() {
    const b = this.v.buffered;
    this.wantPlay = true;
    if (this.done || !b.length) { this.run(0); return; }
    this.v.currentTime = Math.max(b.start(0), b.end(b.length - 1) - this.cushion);
    this.play();
  }
  play() {
    this.wantPlay = true;
    if (this.remote) { this.remote.play(true); return; }
    if (this.target != null) return; // starts by itself on arriving
    if (this.src?.live && this.done) this.run(0);
    else if (!this.holding) this.v.play().catch(() => {});
  }
  pause() {
    this.wantPlay = false;
    if (this.remote) { this.remote.play(false); return; }
    this.v.pause();
    if (this.src?.fill) this.behind = true;
  }
  setTracks({ audio = this.audio, sub = this.sub, quality = this.quality, sdr = this.sdr }) {
    if (this.remote) { Object.assign(this, { audio, sub, quality, sdr }); this.textSub = -1; this.remote.changed(); return; }
    // Text subtitles keep arriving alongside the picture, so turning them off, or back on to the same ones,
    // only hides or shows them. Picture-based ones are drawn into the video, and do need a fresh start.
    const text = (i) => i >= 0 && !!this.src?.subs?.some((x) => x.index === i && x.type === 'text');
    if (audio === this.audio && quality === this.quality && sdr === this.sdr && sub !== this.sub && (sub < 0 ? text(this.sub) : sub === this.textSub)) {
      this.sub = sub;
      for (const tr of this.v.textTracks) tr.mode = sub < 0 ? 'hidden' : 'showing';
      return;
    }
    this.textSub = text(sub) ? sub : -1; // what ffmpeg will be sending
    this.quality = quality;
    this.sdr = sdr;
    this.tc = false;
    this.audio = audio;
    this.sub = sub;
    this.run(this.src.live ? 0 : this.time());
  }
  decodeFailed() {
    if (this.remote) return;
    const at = this.src.live ? 0 : this.time();
    if (!this.tc) { this.tc = true; this.run(at); } else this.retry(at, "This stream's video couldn't be decoded.");
  }
  retry(at, msg) {
    const gen = ++this.gen;
    this.ctl?.abort();
    this.done = false; // or tick() would ask for another retry before this one runs
    this.dropped = null;
    if (++this.retries > 5) { this.on.error(msg); return; }
    this.busy(true);
    clearTimeout(this.again);
    this.again = setTimeout(() => { if (gen === this.gen) this.run(at); }, Math.min(this.retries, 4) * 700);
  }

  async run(start, lead = 0) {
    const s = this.src;
    const v = this.v;
    if (!s) return;
    const gen = ++this.gen;
    const dead = () => gen !== this.gen;
    clearTimeout(this.again);
    this.ctl?.abort();
    const ctl = this.ctl = new AbortController();
    Object.assign(this, { done: false, primed: false, holding: false, firstAt: 0, dropped: null, target: s.live ? null : start, filling: null, behind: !!s.fill && start > 0, ready: null, edge: null, trimmed: false, rate: 0, heldOff: 0, remote: null });
    this.busy(true);
    if (!s.sidecar && !this.keepCues) for (const tr of v.textTracks) {
      tr.mode = 'hidden';
      for (const c of [...(tr.cues || [])]) tr.removeCue(c);
    }
    const ms = new MediaSource();
    const url = URL.createObjectURL(ms);
    const opened = new Promise((ok) => { ms.addEventListener('sourceopen', ok, { once: true }); });
    this.on.still?.();
    v.src = url;
    try {
      const res = await this.ask(Math.max(0, start - lead), ctl);
      if (dead()) return;
      if (res.status === 429) { this.on.error(await res.text()); return; } // at the limit: retrying would keep us there
      if (!res.ok) { this.retry(start, (await res.text()) || "This stream couldn't be opened."); return; }
      await opened;
      URL.revokeObjectURL(url);
      if (dead()) return;
      const rd = res.body.getReader();
      let head = new Uint8Array(0);
      let sb = null;
      let track = null;
      let sent = 0;
      let first = 0;
      const cut = s.fill ? new Fragments() : null;
      const put = async (bytes) => {
        if (!cut) { await this.append(sb, bytes, dead); return; }
        for (const f of cut.push(bytes)) await this.alone(async () => {
          if (dead()) return;
          const p = track && firstPicture(f, track);
          if (p && !this.edge) this.edge = p;
          if (p && p.key && this.ready) await this.ready(); // a clean break: the next picture doesn't lean on the ones before
          if (dead()) return;
          await this.feed(f, dead);
        });
      };
      for (;;) {
        while (!dead() && sb && this.ahead() > this.limits().front && !this.ready) await new Promise((r) => setTimeout(r, 200));
        const { done, value } = await rd.read();
        if (dead()) return;
        if (done) break;
        sent += value.length;
        if (sb) {
          await put(value);
          const b = !dead() && v.buffered;
          if (b && b.length && !s.live) { first = first || b.start(0); const len = b.end(b.length - 1) - first; if (len > 3) this.rate = sent / len; }
        } else {
          const j = new Uint8Array(head.length + value.length);
          j.set(head);
          j.set(value, head.length);
          head = j;
          const n = initLength(head);
          if (!n) continue;
          const mime = `video/mp4; codecs="${codecString(head.subarray(0, n))}"`;
          if (!MediaSource.isTypeSupported(mime)) { this.decodeFailed(); return; }
          const ids = cut ? trackIds(head.subarray(0, n)) : [];
          const pic = cut && pictureTrack(head.subarray(0, n));
          this.lanes = null;
          if (pic && ids.length === 2) {
            const [vc, ac] = codecString(head.subarray(0, n)).split(',');
            this.lanes = ids.map((id) => ({ id, sb: ms.addSourceBuffer(id === pic.id ? `video/mp4; codecs="${vc}"` : `audio/mp4; codecs="${ac}"`) }));
            sb = this.lanes.find((l) => l.id === pic.id).sb;
          } else sb = ms.addSourceBuffer(mime);
          if (!s.live && s.duration) ms.duration = s.duration;
          if (!s.live) v.currentTime = start;
          if (cut) {
            this.init = head.slice(0, n);
            track = pictureTrack(this.init);
            this.sb = sb;
            await this.feed(this.init, dead);
            if (!dead()) await put(head.slice(n));
          } else await this.append(sb, head, dead);
          this.sb = sb;
          this.ms = ms;
        }
        if (dead()) return;
      }
      if (cut && cut.size) await this.alone(() => this.feed(cut.rest(), dead));
      if (dead()) return;
      const b = v.buffered;
      if (!b.length) { this.retry(start, "This stream didn't send any video."); return; }
      await this.finished(ms, dead);
    } catch (e) {
      if (dead() || e.name === 'AbortError') return;
      if (v.error) return; // the video element's own error handler deals with it
      this.retry(s.live ? 0 : this.time(), 'The stream was interrupted.');
    }
  }

  ask(start, ctl) {
    const q = new URLSearchParams({ start, audio: this.audio, sub: this.sub, quality: this.quality, sdr: this.sdr ? 1 : 0, tc: this.tc ? 1 : 0, hevc: HEVC_OK ? 1 : 0, n: this.gen });
    return fetch(`${this.src.base}?${q}`, { signal: ctl.signal });
  }
  // Everything the download had to give is in.
  async finished(ms, dead) {
    const s = this.src;
    this.done = true;
    if (this.ready) await this.alone(this.ready);
    if (dead() || s.live) return; // live: tick() reconnects when the buffer runs low
    const b = this.v.buffered;
    const end = b.end(b.length - 1);
    if (s.duration && end < s.duration - 12) { this.dropped = end; return; } // connection lost mid-film
    if (ms.readyState === 'open') ms.endOfStream();
  }
  // The connection went, as it can after a long pause. There's still plenty to play, so pick up where it stopped
  // and add to what's there, without the viewer noticing. If that fails, tick() starts afresh once the rest has played.
  async carryOn(from) {
    const { ms, v, gen } = this;
    const dead = () => gen !== this.gen;
    const ctl = this.ctl = new AbortController();
    const all = this.lanes ? this.lanes.map((l) => l.sb) : [this.sb];
    this.done = false;
    this.dropped = null;
    let got = false;
    try {
      const res = await this.ask(Math.max(0, from - 0.5), ctl);
      if (dead()) return;
      if (!res.ok) throw new Error('refused');
      const rd = res.body.getReader();
      const cut = new Fragments();
      const put = async (frags) => { for (const f of frags) { if (dead()) return; await this.alone(() => this.feed(f, dead)); got = true; } };
      let head = new Uint8Array(0);
      let begun = false;
      for (;;) {
        while (!dead() && this.ahead() > this.limits().front && !this.ready) await new Promise((r) => setTimeout(r, 200));
        const { done, value } = await rd.read();
        if (dead()) return;
        if (done) break;
        if (begun) { await put(cut.push(value)); continue; }
        head = join([head, value]);
        const n = initLength(head);
        if (!n) continue;
        begun = true;
        for (const sb of all) sb.abort(); // forget the half piece the lost connection may have left
        await this.alone(() => this.feed(head.slice(0, n), dead));
        await put(cut.push(head.slice(n)));
      }
      const b = v.buffered;
      if (!got || b.end(b.length - 1) < from + 1) throw new Error('nothing more');
      if (cut.size) await put([cut.rest()]);
      if (!dead()) await this.finished(ms, dead);
    } catch (e) {
      if (dead() || v.error) return;
      this.done = true;
      const b = v.buffered;
      this.dropped = got && b.length ? b.end(b.length - 1) : from;
      this.heldOff = Date.now() + (got ? 1000 : 6000);
    }
  }

  async alone(fn) {
    const before = this.turn;
    let next;
    this.turn = new Promise((ok) => { next = ok; });
    await before;
    try { return await fn(); } finally { next(); }
  }

  // Into the one buffer, or into the one each track has.
  async feed(bytes, dead, add = (sb, data) => this.append(sb, data, dead)) {
    if (!this.lanes) { await add(this.sb, bytes); return; }
    for (const l of this.lanes) {
      const mine = only(bytes, l.id);
      if (mine) await add(l.sb, mine);
      if (dead()) return;
    }
  }

  // Loads the stretch just before what's in the buffer, with a second short download, so stepping back is instant.
  async fill(to) {
    const s = this.src;
    const gen = this.gen;
    const dead = () => gen !== this.gen;
    const { edge, ms } = this;
    const sbs = this.lanes ? this.lanes.map((l) => l.sb) : [this.sb];
    const job = this.filling = { from: Math.max(0, to - BEHIND.step), to };
    try {
      const q = new URLSearchParams({ start: job.from, end: to, pts: edge.pts, dts: edge.dts, audio: this.audio, sub: this.sub, quality: this.quality, sdr: this.sdr ? 1 : 0, tc: this.tc ? 1 : 0, hevc: HEVC_OK ? 1 : 0, n: gen, fill: 1 });
      const res = await fetch(`${s.base}?${q}`, { signal: this.ctl.signal });
      if (!res.ok) throw new Error('no second download');
      const all = new Uint8Array(await res.arrayBuffer());
      if (dead()) return;
      const n = initLength(all);
      const frags = n ? new Fragments().push(all.subarray(n)) : [];
      const track = n && pictureTrack(all.subarray(0, n));
      const p = track && frags.length && firstPicture(frags[0], track);
      if (!p) throw new Error('nothing came');
      // Goes in between two runs of pictures. In the middle of one, the rest of that run would be lost.
      let told;
      const went = new Promise((ok, bad) => { told = [ok, bad]; });
      const insert = async () => {
        this.ready = null;
        if (dead()) return;
        const over = ms.readyState === 'ended';
        const add = (sb, data) => new Promise((ok, bad) => {
          sb.addEventListener('updateend', () => (this.v.error ? bad(new Error('refused')) : ok()), { once: true });
          sb.appendBuffer(data);
        });
        let full = false;
        try {
          await this.feed(all.subarray(0, n), dead, add);
          for (const sb of sbs) sb.appendWindowEnd = to;
          for (const f of frags) { if (dead()) return; await this.feed(f, dead, add); }
        } catch (e) { if (e.name !== 'QuotaExceededError') throw e; full = true; }
        if (dead()) return;
        for (const sb of sbs) sb.appendWindowEnd = Infinity;
        await this.feed(this.init, dead);
        if (over && !dead() && ms.readyState === 'open') ms.endOfStream();
        if (full) this.behind = false; else this.edge = p;
      };
      const go = () => insert().then(told[0], told[1]);
      this.ready = go;
      if (this.done) await this.alone(async () => { if (this.ready === go) await go(); });
      const stop = () => told[0]();
      this.ctl.signal.addEventListener('abort', stop, { once: true });
      await went;
    } catch (e) {
      if (dead()) return;
      s.fill = false; // the service may not allow a second download: carry on without
      this.behind = false;
    } finally {
      if (this.filling === job) this.filling = null;
      if (!dead() && this.src && !this.ahead() && !this.v.ended && this.v.currentTime < to) this.run(this.v.currentTime, 15); // someone was waiting for it
    }
  }
  // Called often: starts the next stretch when there's a reason to.
  lookBehind() {
    const { v } = this;
    if (!this.behind || this.filling || !this.edge || this.trimmed || !this.src.fill) return;
    const b = v.buffered;
    const t = v.currentTime;
    for (let i = 0; i < b.length; i++) if (t >= b.start(i) && t <= b.end(i)) {
      const lo = b.start(i);
      if (i > 0 || lo < 0.5 || t - lo >= Math.min(v.paused && !this.wantPlay ? BEHIND.paused : BEHIND.most, this.limits().back * 0.8)) { this.behind = false; return; }
      if (b.end(i) - t > 5 || this.done) this.fill(lo); // what's coming up goes first
      return;
    }
  }

  async append(sb, data, dead) {
    const v = this.v;
    const idle = () => new Promise((ok) => { sb.addEventListener('updateend', ok, { once: true }); });
    const trim = async (keep) => {
      const b = sb.buffered;
      if (b.length && b.start(0) < v.currentTime - keep - 5) { this.trimmed = true; sb.remove(0, v.currentTime - keep); await idle(); } // the start isn't where edge says any more
    };
    if (this.primed) await trim(this.limits().back);
    for (let tight = 0; ; tight++) {
      if (dead()) return;
      try {
        sb.appendBuffer(data);
        await idle();
        return;
      } catch (e) {
        if (e.name !== 'QuotaExceededError') throw e;
        await trim([90, 45, 25][tight] || 12); // buffer full: drop what's been watched, oldest first, then let playback use some up
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  tick() {
    const v = this.v;
    const s = this.src;
    if (!s || this.remote) return;
    const b = v.buffered;
    if (!this.primed) {
      if (!b.length) return;
      if (s.live) {
        this.firstAt = this.firstAt || Date.now();
        const got = b.end(0) - b.start(0);
        // Most channels send several seconds at once. Don't keep someone waiting long for one that doesn't.
        if (got < this.cushion && !(got >= 2 && Date.now() - this.firstAt > 4000) && !this.done) return;
        v.currentTime = b.start(0) + 0.05;
      } else {
        let a = this.ahead();
        // Sound and picture rarely start on the same instant; hop over the sliver between them.
        if (!a && b.start(0) > v.currentTime && b.start(0) - v.currentTime < 12) { v.currentTime = b.start(0) + 0.02; a = this.ahead(); }
        if (a < 0.8 && !this.done) return;
      }
      this.primed = true;
      this.target = null;
      this.goodSince = Date.now();
      if (this.wantPlay) v.play().catch(() => {});
      this.wasStalled = false;
      this.busy(false);
      this.hop = false;
      this.on.playing();
      return;
    }
    this.lookBehind();
    const a = this.ahead();
    if (Date.now() - this.goodSince > 10000 && a > 1) this.retries = 0;
    if ((!v.paused || this.holding) && a < 0.3 && !this.filling) {
      for (let i = 0; i < b.length; i++) {
        if (b.start(i) > v.currentTime && (this.holding || b.start(i) - v.currentTime < 3)) { v.currentTime = b.start(i) + 0.02; return; }
      }
    }
    if (s.live && this.done && this.wantPlay && a < 1) { this.goodSince = Date.now(); this.retry(0, 'This channel stopped sending video.'); return; }
    if (s.live && this.holding) {
      if (a < this.cushion && !this.done) return;
      this.holding = false;
      this.wasStalled = false;
      this.busy(false);
      if (this.wantPlay) v.play().catch(() => {});
      return;
    }
    if (s.live && this.wantPlay && !this.done && a < 0.3 && v.readyState < 3) {
      // Ran dry. Carrying on with the next sliver would only stop again, so build up a bigger cushion first.
      this.cushion = Math.min(CUSHION.most, this.cushion + CUSHION.step);
      this.holding = true;
      v.pause();
      this.busy(true);
      return;
    }
    if (!s.live && this.dropped != null && this.done && a >= 2 && Date.now() > this.heldOff) { this.carryOn(this.dropped); return; }
    if (!s.live && this.dropped != null && this.done && a < 2) { this.retry(this.dropped, 'The connection to the provider was lost.'); return; }
    if (this.target != null) return;
    const stalled = this.wantPlay && !v.ended && v.readyState < 3;
    if (stalled !== this.wasStalled) { this.wasStalled = stalled; this.busy(stalled); }
  }
}
