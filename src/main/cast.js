'use strict';
// Plays what's on in the app on a Google Cast device in the house: a SHIELD, a Chromecast, a TV with Google TV.
// Devices are found by asking the network (mDNS), spoken to over their own encrypted connection, and told to fetch the
// video from a small server here, which hands out only the one thing being cast, behind a random token.
const dgram = require('dgram');
const tls = require('tls');
const http = require('http');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');

// ---- finding devices ----
const SERVICE = '_googlecast._tcp.local';
const wires = () => Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal);
function question(name) {
  const q = Buffer.concat([...name.split('.').map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p)])), Buffer.from([0, 0, 12, 0x80, 1])]); // PTR, answer me directly
  return Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), q]);
}
// The records in an mDNS answer: [{ name, type, ...}]. Throws on anything malformed.
function records(b) {
  const nameAt = (o) => {
    const parts = [];
    let end = -1;
    for (let hops = 0; hops < 64; hops++) {
      const n = b[o];
      if (n === undefined) throw new Error('short');
      if (n === 0) { if (end < 0) end = o + 1; return [parts.join('.'), end]; }
      if (n >= 0xc0) { if (end < 0) end = o + 2; o = ((n & 63) << 8) | b[o + 1]; continue; }
      parts.push(b.toString('utf8', o + 1, o + 1 + n));
      o += n + 1;
    }
    throw new Error('loop');
  };
  let o = 12;
  for (let i = 0; i < b.readUInt16BE(4); i++) o = nameAt(o)[1] + 4;
  const out = [];
  const count = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10);
  for (let i = 0; i < count; i++) {
    const [name, p] = nameAt(o);
    const type = b.readUInt16BE(p);
    const len = b.readUInt16BE(p + 8);
    const at = p + 10;
    const r = { name, type };
    if (type === 12) r.to = nameAt(at)[0];
    if (type === 33) { r.port = b.readUInt16BE(at + 4); r.to = nameAt(at + 6)[0]; }
    if (type === 1 && len === 4) r.ip = [...b.subarray(at, at + 4)].join('.');
    if (type === 16) { r.txt = {}; for (let x = at; x < at + len && x < b.length; x += b[x] + 1) { const [k, ...v] = b.toString('utf8', x + 1, x + 1 + b[x]).split('='); if (k) r.txt[k] = v.join('='); } }
    out.push(r);
    o = at + len;
  }
  return out;
}
function devicesIn(recs, from) {
  const out = [];
  for (const s of recs.filter((r) => r.type === 33 && r.name.endsWith(SERVICE))) {
    const t = (recs.find((r) => r.type === 16 && r.name === s.name) || {}).txt || {};
    if (t.ca && !(+t.ca & 1)) continue; // no screen: a speaker
    const a = recs.find((r) => r.type === 1 && r.name === s.to);
    out.push({ id: t.id || s.name, name: t.fn || s.name.split('.')[0], model: t.md || '', host: (a && a.ip) || from, port: s.port });
  }
  return out;
}
const known = new Map();
let looking = null;
function look(tell) {
  if (looking) { looking.tell = tell; tell(all(), true); return; }
  const me = looking = { tell };
  const test = process.env.HOMESTAND_CAST_TEST; // the port of a pretend device on this PC, instead of the network
  if (test) { known.set('test', { id: 'test', name: 'Pretend TV', model: process.env.HOMESTAND_CAST_MODEL || 'Chromecast', host: '127.0.0.1', port: +test }); setTimeout(() => { looking = null; me.tell(all(), false); }, 100); return; }
  const ask = (s) => { try { s.send(question(SERVICE), 5353, '224.0.0.251'); } catch { /* closed */ } };
  const socks = wires().map((w) => {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', () => {});
    s.on('message', (b, from) => {
      try { for (const x of devicesIn(records(b), from.address)) known.set(x.id, x); me.tell(all(), true); } catch { /* not for us */ }
    });
    s.bind(0, w.address, () => { try { s.setMulticastInterface(w.address); } catch { /* the default will do */ } ask(s); });
    return s;
  });
  const again = setInterval(() => socks.forEach(ask), 1200);
  setTimeout(() => { clearInterval(again); for (const s of socks) try { s.close(); } catch { /* already */ } looking = null; me.tell(all(), false); }, 6000);
  me.tell(all(), true);
}
const all = () => [...known.values()].sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name, model }) => ({ id, name, model }));

// ---- talking to one ----
// Its messages are protocol buffers with six fields, all of which are text or a small number.
const varint = (n) => { const o = []; do { o.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return Buffer.from(o); };
function pack(from, to, ns, body) {
  const text = (f, s) => { const b = Buffer.from(s); return Buffer.concat([Buffer.from([f << 3 | 2]), varint(b.length), b]); };
  const m = Buffer.concat([Buffer.from([8, 0]), text(2, from), text(3, to), text(4, ns), Buffer.from([40, 0]), text(6, JSON.stringify(body))]);
  const n = Buffer.alloc(4);
  n.writeUInt32BE(m.length);
  return Buffer.concat([n, m]);
}
function unpack(m) {
  const f = {};
  let o = 0;
  const num = () => { let n = 0, s = 0, c; do { c = m[o++]; n += (c & 127) * 2 ** s; s += 7; } while (c & 128); return n; };
  while (o < m.length) {
    const k = num();
    if ((k & 7) === 0) f[k >> 3] = num();
    else if ((k & 7) === 2) { const n = num(); f[k >> 3] = m.toString('utf8', o, o + n); o += n; } else throw new Error('unknown field');
  }
  let body = {};
  try { body = JSON.parse(f[6]); } catch { /* binary: none of ours */ }
  return { from: f[2], to: f[3], ns: f[4], body };
}
const NS = 'urn:x-cast:com.google.cast.';
const CONN = NS + 'tp.connection', BEAT = NS + 'tp.heartbeat', RECV = NS + 'receiver', MEDIA = NS + 'media';
const PLAYER = 'CC1AD845'; // Google's ready-made player

class Device extends EventEmitter {
  constructor(dev) { super(); Object.assign(this, { dev, n: 0, wait: new Map(), app: null, media: 0, closed: false }); }
  open() {
    return new Promise((ok, bad) => {
      // Cast devices sign their own certificates, so there's nothing to check them against.
      const s = this.sock = tls.connect({ host: this.dev.host, port: this.dev.port, rejectUnauthorized: false });
      const t = setTimeout(() => s.destroy(new Error('timed out')), 8000);
      let buf = Buffer.alloc(0);
      s.on('secureConnect', () => {
        clearTimeout(t);
        this.address = String(s.localAddress).replace(/^::ffff:/, '');
        this.send('receiver-0', CONN, { type: 'CONNECT' });
        this.seen = Date.now();
        this.beat = setInterval(() => { if (Date.now() - this.seen > 20000) s.destroy(); else this.send('receiver-0', BEAT, { type: 'PING' }); }, 5000);
        ok();
      });
      s.on('data', (b) => {
        this.seen = Date.now();
        buf = Buffer.concat([buf, b]);
        while (buf.length >= 4) {
          const n = buf.readUInt32BE(0);
          if (n > 1e6) { s.destroy(); return; }
          if (buf.length < n + 4) break;
          let m = null;
          try { m = unpack(buf.subarray(4, n + 4)); } catch { /* skip it */ }
          buf = buf.subarray(n + 4);
          if (m) this.got(m);
        }
      });
      s.on('error', bad);
      s.on('close', () => { clearTimeout(t); clearInterval(this.beat); for (const w of [...this.wait.values()]) w.bad(new Error('closed')); this.wait.clear(); bad(new Error('closed')); if (!this.closed) { this.closed = true; this.emit('gone'); } });
    });
  }
  send(to, ns, body) { if (this.sock && !this.sock.destroyed) this.sock.write(pack('sender-0', to, ns, body)); }
  ask(to, ns, body, ms = 15000) {
    const requestId = ++this.n;
    return new Promise((ok, bad) => {
      const t = setTimeout(() => { this.wait.delete(requestId); bad(new Error('no answer')); }, ms);
      this.wait.set(requestId, { ok: (x) => { clearTimeout(t); ok(x); }, bad: (e) => { clearTimeout(t); bad(e); } });
      this.send(to, ns, { ...body, requestId });
    });
  }
  got({ from, ns, body }) {
    if (ns === BEAT) { if (body.type === 'PING') this.send(from, BEAT, { type: 'PONG' }); return; }
    if (ns === CONN) { if (body.type === 'CLOSE' && this.app && from === this.app.transportId) this.emit('left'); return; }
    if (ns === RECV && body.type === 'RECEIVER_STATUS' && this.app && !((body.status && body.status.applications) || []).some((a) => a.sessionId === this.app.sessionId)) this.emit('left');
    if (ns === MEDIA && body.type === 'MEDIA_STATUS') for (const s of body.status || []) this.emit('media', s);
    const w = body.requestId && this.wait.get(body.requestId);
    if (w) { this.wait.delete(body.requestId); w.ok(body); }
  }
  async launch() {
    const r = await this.ask('receiver-0', RECV, { type: 'LAUNCH', appId: PLAYER }, 25000);
    const app = ((r.status && r.status.applications) || []).find((a) => a.appId === PLAYER);
    if (!app) throw new Error(r.reason || r.type || 'refused');
    this.app = app;
    this.send(app.transportId, CONN, { type: 'CONNECT' });
  }
  async load(media, paused, tracks) {
    const r = await this.ask(this.app.transportId, MEDIA, { type: 'LOAD', sessionId: this.app.sessionId, media, autoplay: !paused, currentTime: 0, ...(tracks ? { activeTrackIds: [1] } : {}) }, 40000);
    if (r.type !== 'MEDIA_STATUS') return null; // LOAD_FAILED and the like
    return (r.status && r.status[0] && r.status[0].mediaSessionId) || null;
  }
  tell(type, more) { return this.media ? this.ask(this.app.transportId, MEDIA, { type, mediaSessionId: this.media, ...more }) : Promise.resolve(); }
  end() {
    if (this.closed) return;
    this.closed = true;
    if (this.app) this.send('receiver-0', RECV, { type: 'STOP', sessionId: this.app.sessionId, requestId: ++this.n });
    setTimeout(() => this.sock && this.sock.destroy(), 400);
  }
}

// ---- what it fetches ----
let server = null;
let run = null; // { token, sid, at, serve, vtt, asked, failed }
const stamp = (t) => { const ms = Math.round(Math.max(0, t) * 1000); const p = (n, w = 2) => String(Math.floor(n)).padStart(w, '0'); return `${p(ms / 3600000)}:${p(ms / 60000 % 60)}:${p(ms / 1000 % 60)}.${p(ms % 1000, 3)}`; };
const clean = (t) => String(t).replace(/-->/g, '→').replace(/\r?\n\s*\n+/g, '\n');
// Cues for a video that starts `from` seconds in.
const vtt = (cues, from) => 'WEBVTT\n\n' + cues.filter((c) => c.e > from).map((c) => `${stamp(c.s - from)} --> ${stamp(c.e - from)}\n${clean(c.t)}\n`).join('\n');
function serve(req, res) {
  const [, token, what] = req.url.split('?')[0].split('/');
  const r = run;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
  if (!r || token !== r.token) { res.writeHead(404); return res.end(); }
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  if (what === 's.vtt') { res.writeHead(200, { ...cors, 'Content-Type': 'text/vtt; charset=utf-8' }); return res.end(r.vtt); }
  if (what !== 'v.mp4') { res.writeHead(404); return res.end(); }
  r.asked = true;
  return r.serve(req, res);
}
// Listens only on the address the device can see this PC at, and only while casting.
async function listen(address) {
  if (server && server.address() && server.address().address === address) return server.address().port;
  quiet();
  const s = server = http.createServer(serve);
  await new Promise((ok, bad) => { s.once('error', bad); s.listen(0, address, ok); });
  return s.address().port;
}
function quiet() { run = null; if (server) { server.close(); server.closeAllConnections(); server = null; } }

// ---- the app's side ----
let dev = null;
let base = 0; // where in the video what was sent begins
let poll = null;
let turn = 0;
// Devices that take H.265 as it comes. Others get H.264, made here.
const strong = (m) => /shield|ultra|streamer|google tv|chromecast hd|bravia|4k/i.test(m || '');

async function connect(id, on) {
  const d = known.get(id);
  if (!d) throw new Error('That device is no longer there. Look again.');
  if (dev && dev.dev.id === id && !dev.closed) return;
  end();
  const x = dev = new Device(d);
  const gone = (why) => { if (dev === x) { const sid = run && run.sid; end(); on({ sid, state: 'GONE', name: d.name, why }); } };
  x.on('gone', () => gone(`The connection to ${d.name} was lost.`));
  x.on('left', () => gone(`Casting was stopped on ${d.name}.`));
  x.on('media', (s) => {
    if (dev !== x || !run || !x.media || s.mediaSessionId !== x.media) return;
    if (s.playerState === 'IDLE') { if (s.idleReason === 'FINISHED') on({ sid: run.sid, state: 'ENDED' }); else if (s.idleReason === 'ERROR') run.failed(); return; }
    run.at = base + (s.currentTime || 0);
    on({ sid: run.sid, state: s.playerState === 'LOADING' ? 'BUFFERING' : s.playerState, at: run.at });
  });
  try { await x.open(); await x.launch(); }
  catch { const mine = dev === x; if (mine) end(); throw new Error(mine ? `${d.name} didn't answer. Make sure it's on and on the same network, then try again.` : 'superseded'); }
  if (dev !== x) throw new Error('superseded');
}
// q: { sid, at, audio, sub, quality, cues, paused, title, subtitle, image }. forced: send plain H.264 whatever the device.
async function play(q, media, on, forced) {
  const x = dev;
  if (!x) return;
  const my = ++turn;
  x.media = 0; // reports about the last one no longer count
  const plan = await media.castPlan(q.sid, { ...q, can: !forced && strong(x.dev.model), force: forced });
  if (my !== turn || dev !== x) return;
  if (!net.isIPv4(x.address)) throw new Error("This device can only be reached in a way Homestand doesn't support yet.");
  const port = await listen(x.address);
  if (my !== turn || dev !== x) return;
  base = plan.live ? 0 : plan.o.start;
  const token = crypto.randomBytes(16).toString('hex');
  const mine = run = {
    token, sid: q.sid, at: base, asked: false, vtt: vtt(q.cues || [], base), serve: (req, res) => media.castServe(q.sid, plan.o, req, res),
    failed: () => {
      if (run !== mine) return;
      const lost = () => { if (dev === x) { end(); on({ sid: q.sid, state: 'GONE', name: x.dev.name, why: `${x.dev.name} couldn't play this video.` }); } };
      if (plan.copied && !forced) play({ ...q, at: mine.at }, media, on, true).catch(lost); else lost();
    }
  };
  const url = `http://${x.address}:${port}/${token}/`;
  const tracks = (q.cues || []).length > 0;
  const got = await x.load({
    contentId: url + 'v.mp4', contentUrl: url + 'v.mp4', contentType: 'video/mp4', streamType: plan.live ? 'LIVE' : 'BUFFERED', ...(plan.duration > base ? { duration: plan.duration - base } : {}),
    metadata: { metadataType: 0, title: q.title || '', subtitle: q.subtitle || '', images: q.image ? [{ url: q.image }] : [] },
    ...(tracks ? { tracks: [{ trackId: 1, type: 'TEXT', subtype: 'SUBTITLES', trackContentId: url + 's.vtt', trackContentType: 'text/vtt', name: 'Subtitles', language: 'en' }] } : {})
  }, q.paused, tracks).catch(() => null);
  if (my !== turn || dev !== x) return;
  if (!got) {
    const { name } = x.dev;
    if (!mine.asked) { end(); throw new Error(`${name} couldn't reach this PC. If Windows asked about Homestand and your network, choose Allow. Otherwise allow Homestand in Windows Firewall.`); }
    if (plan.copied && !forced) return play(q, media, on, true);
    end();
    throw new Error(`${name} couldn't play this video.`);
  }
  x.media = got;
  x.tell('GET_STATUS').catch(() => {});
  clearInterval(poll);
  poll = setInterval(() => { if (dev === x) x.tell('GET_STATUS').catch(() => {}); }, 4000);
}
const act = async (what) => { if (dev && ['play', 'pause'].includes(what)) await dev.tell(what.toUpperCase()); };
function end() { turn++; clearInterval(poll); const x = dev; dev = null; if (x) x.end(); quiet(); }

module.exports = { look, connect, play, act, end, question, records, devicesIn, pack, unpack, vtt, SERVICE };
