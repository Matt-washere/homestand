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

// Live video arrives in uneven chunks. Playing right at the front edge means stopping whenever one is late,
// so keep some seconds in hand, and more on a channel that has run dry before.
const CUSHION = { start: 6, most: 22, step: 5 };

class StreamPlayer {
  // on: { busy(bool), error(msg), ended(), playing() }
  constructor(video, on) {
    this.v = video;
    this.on = on;
    this.gen = 0;
    this.src = null;
    this.target = null; // where we're seeking to, until playback catches up
    video.addEventListener('error', () => { if (this.src && video.error) this.decodeFailed(); });
    video.addEventListener('ended', () => { if (this.src && !this.src.live) on.ended(); });
    setInterval(() => this.tick(), 250);
  }
  load(src, opts = {}) {
    Object.assign(this, { src, tc: false, retries: 0, audio: opts.audio ?? -1, sub: opts.sub ?? -1, quality: opts.quality ?? -1, sdr: opts.sdr ?? true, wantPlay: true, cushion: CUSHION.start });
    this.textSub = src.subs?.some((x) => x.index === this.sub && x.type === 'text') ? this.sub : -1;
    this.run(opts.start || 0);
  }
  stop() {
    this.gen++;
    this.src = null;
    this.target = null;
    this.primed = false;
    this.ctl?.abort();
    clearTimeout(this.again);
    this.v.pause();
    this.v.removeAttribute('src');
    this.v.load();
  }
  ahead() {
    const b = this.v.buffered;
    const t = this.v.currentTime;
    for (let i = 0; i < b.length; i++) if (t >= b.start(i) && t <= b.end(i)) return b.end(i) - t;
    return 0;
  }
  time() { return this.target ?? this.v.currentTime; }
  seek(t) {
    const s = this.src;
    if (!s) return;
    const b = this.v.buffered;
    if (s.live) {
      if (b.length) this.v.currentTime = Math.max(b.start(0), Math.min(t, b.end(b.length - 1) - 1));
      return;
    }
    t = Math.max(0, Math.min(t, (s.duration || 1e9) - 1));
    if (this.target == null) {
      for (let i = 0; i < b.length; i++) if (t >= b.start(i) && t <= b.end(i) - 0.2) { this.v.currentTime = t; return; }
    }
    // Collapse a burst of skips into one reconnect.
    this.target = t;
    this.on.busy(true);
    clearTimeout(this.again);
    this.again = setTimeout(() => this.run(t), 220);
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
    if (this.src?.live && this.done) this.run(0);
    else if (!this.holding) this.v.play().catch(() => {});
  }
  pause() { this.wantPlay = false; this.v.pause(); }
  setTracks({ audio = this.audio, sub = this.sub, quality = this.quality, sdr = this.sdr }) {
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
    const at = this.src.live ? 0 : this.time();
    if (!this.tc) { this.tc = true; this.run(at); } else this.retry(at, "This stream's video couldn't be decoded.");
  }
  retry(at, msg) {
    const gen = ++this.gen;
    this.ctl?.abort();
    this.done = false; // or tick() would ask for another retry before this one runs
    this.dropped = null;
    if (++this.retries > 5) { this.on.error(msg); return; }
    this.on.busy(true);
    clearTimeout(this.again);
    this.again = setTimeout(() => { if (gen === this.gen) this.run(at); }, Math.min(this.retries, 4) * 700);
  }

  async run(start) {
    const s = this.src;
    const v = this.v;
    if (!s) return;
    const gen = ++this.gen;
    const dead = () => gen !== this.gen;
    clearTimeout(this.again);
    this.ctl?.abort();
    const ctl = this.ctl = new AbortController();
    Object.assign(this, { done: false, primed: false, holding: false, firstAt: 0, dropped: null, target: s.live ? null : start });
    this.on.busy(true);
    if (!s.sidecar && !this.keepCues) for (const tr of v.textTracks) {
      tr.mode = 'hidden';
      for (const c of [...(tr.cues || [])]) tr.removeCue(c);
    }
    const ms = new MediaSource();
    const url = URL.createObjectURL(ms);
    const opened = new Promise((ok) => { ms.addEventListener('sourceopen', ok, { once: true }); });
    v.src = url;
    try {
      const q = new URLSearchParams({ start, audio: this.audio, sub: this.sub, quality: this.quality, sdr: this.sdr ? 1 : 0, tc: this.tc ? 1 : 0, hevc: HEVC_OK ? 1 : 0, n: gen });
      const res = await fetch(`${s.base}?${q}`, { signal: ctl.signal });
      if (dead()) return;
      if (res.status === 429) { this.on.error(await res.text()); return; } // at the limit: retrying would keep us there
      if (!res.ok) { this.retry(start, (await res.text()) || "This stream couldn't be opened."); return; }
      await opened;
      URL.revokeObjectURL(url);
      if (dead()) return;
      const rd = res.body.getReader();
      let head = new Uint8Array(0);
      let sb = null;
      for (;;) {
        while (!dead() && sb && this.ahead() > (s.live ? 60 : 45)) await new Promise((r) => setTimeout(r, 200));
        const { done, value } = await rd.read();
        if (dead()) return;
        if (done) break;
        if (sb) await this.append(sb, value, dead);
        else {
          const j = new Uint8Array(head.length + value.length);
          j.set(head);
          j.set(value, head.length);
          head = j;
          const n = initLength(head);
          if (!n) continue;
          const mime = `video/mp4; codecs="${codecString(head.subarray(0, n))}"`;
          if (!MediaSource.isTypeSupported(mime)) { this.decodeFailed(); return; }
          sb = ms.addSourceBuffer(mime);
          if (!s.live && s.duration) ms.duration = s.duration;
          if (!s.live) v.currentTime = start;
          await this.append(sb, head, dead);
        }
        if (dead()) return;
      }
      const b = v.buffered;
      if (!b.length) { this.retry(start, "This stream didn't send any video."); return; }
      this.done = true;
      if (s.live) return; // tick() reconnects when the buffer runs low
      const end = b.end(b.length - 1);
      if (s.duration && end < s.duration - 12) { this.dropped = end; return; } // connection lost mid-film
      if (ms.readyState === 'open') ms.endOfStream();
    } catch (e) {
      if (dead() || e.name === 'AbortError') return;
      if (v.error) return; // the video element's own error handler deals with it
      this.retry(s.live ? 0 : this.time(), 'The stream was interrupted.');
    }
  }

  async append(sb, data, dead) {
    const v = this.v;
    const idle = () => new Promise((ok) => { sb.addEventListener('updateend', ok, { once: true }); });
    const trim = async (keep) => {
      const b = sb.buffered;
      if (b.length && b.start(0) < v.currentTime - keep - 5) { sb.remove(0, v.currentTime - keep); await idle(); }
    };
    if (this.primed) await trim(90);
    for (;;) {
      if (dead()) return;
      try {
        sb.appendBuffer(data);
        await idle();
        return;
      } catch (e) {
        if (e.name !== 'QuotaExceededError') throw e;
        await trim(8); // buffer full: drop what's been watched, then let playback use some up
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  tick() {
    const v = this.v;
    const s = this.src;
    if (!s) return;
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
      this.on.busy(false);
      this.on.playing();
      return;
    }
    const a = this.ahead();
    if (Date.now() - this.goodSince > 10000 && a > 1) this.retries = 0;
    if ((!v.paused || this.holding) && a < 0.3) {
      for (let i = 0; i < b.length; i++) {
        if (b.start(i) > v.currentTime && (this.holding || b.start(i) - v.currentTime < 3)) { v.currentTime = b.start(i) + 0.02; return; }
      }
    }
    if (s.live && this.done && this.wantPlay && a < 1) { this.goodSince = Date.now(); this.retry(0, 'This channel stopped sending video.'); return; }
    if (s.live && this.holding) {
      if (a < this.cushion && !this.done) return;
      this.holding = false;
      this.wasStalled = false;
      this.on.busy(false);
      if (this.wantPlay) v.play().catch(() => {});
      return;
    }
    if (s.live && this.wantPlay && !this.done && a < 0.3 && v.readyState < 3) {
      // Ran dry. Carrying on with the next sliver would only stop again, so build up a bigger cushion first.
      this.cushion = Math.min(CUSHION.most, this.cushion + CUSHION.step);
      this.holding = true;
      v.pause();
      this.on.busy(true);
      return;
    }
    if (!s.live && this.dropped != null && this.done && a < 2) { this.retry(this.dropped, 'The connection to the provider was lost.'); return; }
    if (this.target != null) return;
    const stalled = this.wantPlay && !v.ended && v.readyState < 3;
    if (stalled !== this.wasStalled) { this.wasStalled = stalled; this.on.busy(stalled); }
  }
}
