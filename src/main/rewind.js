'use strict';
// Pause and rewind for live TV. While a channel plays, everything ffmpeg makes of it is written to disk in short pieces,
// and the player reads from any of them. What's older than the limit is deleted as new pieces come in, and all of it
// when the channel is left.
const fs = require('fs');
const path = require('path');
const { initLength, Fragments, pictureTrack, anyTrack, firstPicture } = require('../renderer/boxes');

const MINUTES = 30;
const FILE = 24e6;       // bytes in one file, so old ones can be deleted while the rest stay
const EDGE = 8;          // seconds behind the newest picture that "live" starts at, so there's something in hand
const NEED = 4e9;        // free space below which nothing is kept
const SHARE = 0.25;      // of the free space, at most

let root = '';
let serial = 0;
// Leftovers from a crash go when the app starts.
function setFolder(dir) { root = dir; clear(); }
function clear() { if (root) try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* still in use: next time */ } }
// How many bytes may be kept, or 0 when the disk is too full for it.
function room() {
  if (!root) return 0;
  try { fs.mkdirSync(root, { recursive: true }); const d = fs.statfsSync(root); const free = d.bavail * d.bsize; return free < NEED ? 0 : free * SHARE; } catch { return 0; }
}

class Rewind {
  constructor({ most = room(), seconds = MINUTES * 60, fileSize = FILE, tell = () => {} } = {}) {
    Object.assign(this, { most, seconds, fileSize, tell, pieces: [], next: 0, inits: [], files: [], total: 0, running: false, error: '', started: 0, waiting: new Set(), told: 0, closed: false });
    this.name = path.join(root, `${process.pid}-${++serial}`);
    this.writing = Promise.resolve();
  }
  get from() { return this.pieces.length ? this.pieces[0].t : 0; }
  get to() { return this.pieces.length ? this.pieces[this.pieces.length - 1].t : 0; }

  // A new run of ffmpeg. Returns where on the timeline it should start: the clock keeps running while a channel is gone.
  begin() {
    this.started = this.started || Date.now();
    this.running = true; this.error = ''; this.head = []; this.cut = null;
    return this.pieces.length ? Math.max(this.to + 0.5, (Date.now() - this.started) / 1000) : 0;
  }
  // Throws away what's kept, for when the picture is about to change to another format.
  empty() { while (this.pieces.length) this.drop(); this.started = 0; }
  feed(d) {
    if (this.closed) return;
    if (!this.cut) {
      this.head.push(d);
      const j = Buffer.concat(this.head);
      const n = initLength(j);
      if (!n) return;
      const init = j.subarray(0, n);
      const last = this.inits[this.inits.length - 1];
      if (!last || !last.equals(init)) this.inits.push(Buffer.from(init));
      this.track = pictureTrack(init) || anyTrack(init);
      this.cut = new Fragments();
      this.head = [];
      d = j.subarray(n);
      if (!d.length) return;
    }
    for (const f of this.cut.push(d)) this.add(Buffer.from(f)); // a copy: the original is part of a bigger piece of memory
  }
  add(data) {
    const p = this.track && firstPicture(data, this.track);
    const piece = { n: this.next++, t: p ? Math.max(p.pts, this.to) : this.to, key: !!p && p.key, init: this.inits.length - 1, len: data.length, data, file: null, off: 0 };
    this.pieces.push(piece);
    this.total += piece.len;
    this.write(piece);
    while (this.pieces.length > 1 && (this.to - this.from > this.seconds || this.total > this.most)) this.drop();
    this.wake();
    if (Date.now() - this.told > 900) { this.told = Date.now(); this.tell({ from: this.from, to: this.to }); }
  }
  write(piece) {
    let f = this.files[this.files.length - 1];
    if (!f || f.size > this.fileSize) { f = { path: `${this.name}-${piece.n}.mp4`, size: 0, left: 0, fh: null }; this.files.push(f); }
    piece.file = f;
    piece.off = f.size;
    f.size += piece.len;
    f.left++;
    // In memory until it's safely on disk. If it can't be written it stays there, and there's less to go back to.
    this.writing = this.writing.then(async () => {
      if (this.closed || piece.gone) return;
      f.fh = f.fh || await fs.promises.open(f.path, 'w+');
      await f.fh.write(piece.data, 0, piece.len, piece.off);
      piece.data = null;
    }).catch(() => { this.most = Math.min(this.most, 60e6); });
  }
  drop() {
    const p = this.pieces.shift();
    p.gone = true;
    p.data = null;
    this.total -= p.len;
    if (--p.file.left === 0 && p.file !== this.files[this.files.length - 1]) { this.files.splice(this.files.indexOf(p.file), 1); this.writing = this.writing.then(() => remove(p.file)); }
  }
  // ffmpeg stopped. error: what it said, when it's not coming back.
  end(error) { this.running = false; this.error = error || ''; this.wake(); }
  wake() { for (const f of this.waiting) f(); this.waiting.clear(); }

  // The number of the piece to start from for a moment on the timeline; below 0 is live.
  find(at) {
    if (!this.pieces.length) return this.next;
    if (at < 0 || at > this.to) at = this.to - EDGE;
    let hit = null;
    for (const p of this.pieces) { if (p.t > at && hit) break; if (p.key) hit = p; }
    return (hit || this.pieces[0]).n;
  }
  // Hands out the pieces from number n on, waiting for new ones, until the channel ends or gone() says nobody's reading.
  async *read(n, gone) {
    let init = -1;
    while (!gone() && !this.closed) {
      const first = this.pieces.length ? this.pieces[0].n : this.next;
      if (n < first) n = (this.pieces.find((p) => p.key) || { n: first }).n; // paused so long that this part is gone
      const p = this.pieces[n - first];
      if (!p) {
        if (!this.running) return;
        await new Promise((ok) => { this.waiting.add(ok); });
        continue;
      }
      let data = p.data;
      if (!data) {
        data = Buffer.allocUnsafe(p.len);
        try { const { bytesRead } = await p.file.fh.read(data, 0, p.len, p.off); if (bytesRead !== p.len) throw new Error('short'); } catch { if (p.gone || this.closed) continue; n++; continue; }
      }
      if (p.init !== init) { init = p.init; yield this.inits[init]; }
      yield data;
      n++;
    }
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.running = false;
    this.wake();
    this.pieces = [];
    const files = this.files.splice(0);
    await this.writing;
    await Promise.all(files.map(remove));
  }
}
async function remove(f) {
  try { if (f.fh) await f.fh.close(); } catch { /* closed already */ }
  await fs.promises.rm(f.path, { force: true }).catch(() => {});
}

module.exports = { Rewind, setFolder, clear, room, MINUTES };
