'use strict';
// Copies a whole setup from one Homestand to another on the same network. The new device shows a code; the one that's
// already set up is given that code and sends. Nothing passes through the internet.
//
// The code is nine digits: the last part of the new device's address, so it can be found, and a six-digit secret. The secret
// itself is never sent. Both sides work out a key from it (SPEKE: Diffie-Hellman whose base comes from the secret), so
// listening in gives nothing to try codes against, and each guess costs a try. After a few wrong ones the code is dead.
const http = require('http');
const dgram = require('dgram');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const backup = require('./backup');

const PORTS = [8766, 8767, 8768];
const MOST = 64 * 1024 * 1024;
const TRIES = 8;
const LASTS = 15 * 60e3;
const V = 1;
const HEAD = { 'X-Homestand': String(V) }; // a web page can't send this without being asked about first, which is refused

// ---- the key ----
const PRIME = crypto.getDiffieHellman('modp14').getPrime();
const P = BigInt('0x' + PRIME.toString('hex'));
const full = (b) => Buffer.concat([Buffer.alloc(Math.max(0, PRIME.length - b.length)), b]);
function side(secret) {
  const n = BigInt('0x' + crypto.scryptSync(secret, 'homestand transfer 1', PRIME.length).toString('hex')) % P;
  const dh = crypto.createDiffieHellman(PRIME, full(Buffer.from(((n * n) % P).toString(16).padStart(PRIME.length * 2, '0'), 'hex')));
  dh.generateKeys();
  return { dh, pub: full(dh.getPublicKey()) };
}
function agree(me, theirs, a, b) {
  const t = BigInt('0x' + (theirs.toString('hex') || '0'));
  if (theirs.length !== PRIME.length || t < 2n || t > P - 2n) throw new Error('bad key');
  const keys = Buffer.from(crypto.hkdfSync('sha256', full(me.dh.computeSecret(theirs)), crypto.createHash('sha256').update(a).update(b).digest(), 'homestand transfer keys', 96));
  return { proof: keys.subarray(0, 32), there: keys.subarray(32, 64), back: keys.subarray(64) };
}
const proofOf = (key, name) => crypto.createHmac('sha256', key).update('new device\n' + name).digest();
function lock(key, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const out = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), out]);
}
function unlock(key, b) {
  if (b.length < 28) throw new Error('too short');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

// ---- finding each other ----
const num = (ip) => ip.split('.').reduce((a, x) => a * 256 + +x, 0);
const nets = () => { try { return Object.entries(os.networkInterfaces()).flatMap(([name, l]) => l.filter((i) => i.family === 'IPv4' && !i.internal).map((i) => ({ name, ip: i.address, mask: i.netmask }))); } catch { return []; } };
// Choosing a route reveals this device's own address; nothing is sent.
const routed = () => new Promise((ok) => {
  const s = dgram.createSocket('udp4');
  const end = (a) => { try { s.close(); } catch { /* already closed */ } ok(a); };
  s.on('error', () => end(''));
  try { s.connect(53, '8.8.8.8', () => end(s.address().address)); } catch { end(''); }
});
const VIRTUAL = /vpn|tun|tap|wg|wireguard|vethernet|virtual|vmware|docker|nord|proton|tailscale|zerotier/i;
async function address() {
  const all = nets();
  const out = await routed();
  const at = all.find((n) => n.ip === out);
  if (out && (!at || (!VIRTUAL.test(at.name) && at.mask !== '255.255.255.255'))) return out;
  const real = all.filter((n) => !VIRTUAL.test(n.name) && n.mask !== '255.255.255.255' && !n.ip.startsWith('169.254.'));
  return (real[0] || {}).ip || out;
}
// Where a device whose address ends in this could be, on every network this one is on.
function places(last, l) {
  const out = new Set();
  for (const { ip, mask } of l) {
    const [a, b, c] = ip.split('.').map(Number);
    const more = Math.min(16, 256 - +(mask || '255.255.255.0').split('.')[2] || 1); // some home networks are wider than one block
    const from = c - (c % more);
    for (let i = 0; i < more; i++) out.add(`${a}.${b}.${from + i}.${last}`);
  }
  return [...out].sort((x, y) => num(x) - num(y));
}

// Every address right around this device, on its real networks.
const around = (l) => [...new Set(l.filter((n) => !VIRTUAL.test(n.name || '') && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(n.ip)).slice(0, 2).flatMap(({ ip }) => Array.from({ length: 254 }, (_, i) => `${ip.split('.').slice(0, 3).join('.')}.${i + 1}`).filter((x) => x !== ip)))];

function ask(ip, port, path, body, ms, sock) {
  return new Promise((ok, no) => {
    const r = http.request({ host: ip, port, path, method: body ? 'POST' : 'GET', headers: { ...HEAD, ...(body ? { 'Content-Length': body.length } : {}) }, agent: false }, (res) => {
      const parts = [];
      let size = 0;
      res.on('data', (d) => { size += d.length; if (size > 1e6) r.destroy(new Error('too much')); else parts.push(d); });
      res.on('end', () => { clearTimeout(t); ok({ status: res.statusCode, body: Buffer.concat(parts) }); });
      res.on('error', (e) => { clearTimeout(t); no(e); });
    });
    const t = setTimeout(() => r.destroy(new Error('timeout')), ms);
    r.on('error', (e) => { clearTimeout(t); no(e); });
    if (sock) sock(r);
    r.end(body);
  });
}

// ---- the new device: shows a code and waits ----
let server = null;
let timer = null;
function stop() {
  clearTimeout(timer);
  if (server) { server.close(); server.closeAllConnections?.(); }
  server = null;
}
const label = () => (process.platform === 'android' ? 'your TV' : os.hostname());

// restore(data, what) adds what came; tell({ done, from } or { over }) says how it went.
async function start({ restore, tell, ip }) {
  stop();
  const at = ip || await address();
  if (!at) throw new Error("This device isn't connected to a network.");
  const secret = String(crypto.randomInt(1e6)).padStart(6, '0');
  const code = at.split('.')[3].padStart(3, '0') + secret;
  const met = new Map(); // one entry for each device that said hello: id -> its keys
  let tries = 0;
  let busy = false;
  const my = http.createServer((req, res) => {
    const say = (status, body = '') => { res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'application/octet-stream' }); res.end(body); };
    if (req.headers['x-homestand'] === undefined) { say(404); return; }
    if (req.method === 'GET' && req.url === '/transfer') { say(200, JSON.stringify({ homestand: V })); return; }
    const hello = req.url === '/transfer/hello';
    const id = (/^\/transfer\/setup\/([0-9a-f]{32})$/.exec(req.url) || [])[1];
    if (req.method !== 'POST' || (!hello && !met.has(id))) { say(404); return; }
    const parts = [];
    let size = 0;
    const most = hello ? 1000 : MOST;
    req.on('data', (d) => { size += d.length; if (size > most) req.destroy(); else parts.push(d); });
    req.on('error', () => {});
    req.on('end', () => {
      if (server !== my) return;
      const body = Buffer.concat(parts);
      if (hello) {
        if (tries >= TRIES) { say(410); return; }
        tries++;
        if (tries === TRIES) setTimeout(() => { if (server === my && !busy) { stop(); tell({ over: 'tries' }); } }, 20e3); // time for the last one to be right
        try {
          const me = side(secret);
          const keys = agree(me, body, body, me.pub);
          const k = crypto.randomBytes(16).toString('hex');
          met.set(k, keys);
          const name = label();
          say(200, JSON.stringify({ id: k, pub: me.pub.toString('base64'), name, proof: proofOf(keys.proof, name).toString('base64') }));
        } catch { say(400); }
        return;
      }
      const keys = met.get(id);
      met.delete(id); // good for one delivery
      let got;
      try { got = JSON.parse(zlib.gunzipSync(unlock(keys.there, body), { maxOutputLength: MOST * 4 }).toString()); } catch { say(403); return; }
      if (busy) { say(409); return; }
      busy = true;
      let out;
      try {
        const w = got.what || {};
        out = { done: restore(backup.parse(JSON.stringify(got.data)), { history: !!w.history, prefs: !!w.prefs, links: !!w.links }) };
      } catch (e) { out = { error: e.message }; }
      busy = false;
      res.on('close', () => { if (out.done && server === my) stop(); });
      say(200, lock(keys.back, Buffer.from(JSON.stringify(out))));
      if (out.done) tell({ done: out.done, from: String(got.from || '').slice(0, 60) });
    });
  });
  let open = false;
  for (const port of PORTS) {
    try { await new Promise((ok, no) => { my.once('error', no); my.listen(port, '0.0.0.0', () => { my.off('error', no); ok(); }); }); open = true; break; } catch { /* in use: the next one */ }
  }
  if (!open) throw new Error("Homestand couldn't open a connection for this. Restart it and try again.");
  my.on('error', () => {});
  server = my;
  timer = setTimeout(() => { if (server === my) { stop(); tell({ over: 'time' }); } }, LASTS);
  return { code: code.replace(/(...)(?=.)/g, '$1 '), at };
}

// ---- the one that's set up: takes the code and sends ----
const LOST = 'The connection was lost. Check that the other device still shows its code, and try again.';
async function send({ code, history, prefs, links }, near) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 9 || +c.slice(0, 3) > 255) throw new Error('The code has nine digits. Check it and try again.');
  if (!history && !prefs && !links) throw new Error('Choose at least one thing to send.');
  const here = near || nets();
  if (!near) { const r = await routed(); if (r && !here.some((n) => n.ip === r)) here.push({ ip: r, mask: '255.255.255.0' }); }
  if (!here.length) throw new Error("This device isn't connected to a network.");
  const at = places(+c.slice(0, 3), here);
  const knock = async (ips, ports, ms) => (await Promise.all(ips.flatMap((ip) => ports.map(async (port) => {
    try { const r = await ask(ip, port, '/transfer', null, ms); const v = r.status === 200 && JSON.parse(r.body.toString()).homestand; return v ? { ip, port, v } : null; } catch { return null; }
  })))).filter(Boolean);
  let open = await knock(at, PORTS, 4000);
  // A device with a VPN on can take the VPN's address for its own. So then: who else here is showing a code?
  if (!open.length) {
    const all = around(here);
    for (let i = 0; i < all.length && !open.length; i += 64) open = await knock(all.slice(i, i + 64), PORTS.slice(0, 1), 1500);
  }
  if (!open.length) {
    const real = here.filter((n) => !VIRTUAL.test(n.name || ''));
    const where = places(+c.slice(0, 3), real.length ? real.slice(0, 1) : here.slice(0, 1))[0];
    throw new Error(`Nothing answered at ${where}. Compare that with the address under the code on the other device. If they differ, the two are on different networks. If they match, something is blocking it: turn off any VPN on both, and check that the Wi-Fi isn't a guest network. If the other device is a PC, allow Homestand when Windows asks.`);
  }
  if (open.every((o) => o.v !== V)) throw new Error('The other device has a different version of Homestand. Update both and try again.');
  let gone = false;
  for (const o of open.filter((q) => q.v === V)) {
    const me = side(c.slice(3));
    let r;
    let keys;
    try {
      const a = await ask(o.ip, o.port, '/transfer/hello', me.pub, 30e3);
      if (a.status === 410) { gone = true; continue; }
      r = JSON.parse(a.body.toString());
      const pub = Buffer.from(String(r.pub), 'base64');
      keys = agree(me, pub, me.pub, pub);
      const theirs = Buffer.from(String(r.proof), 'base64');
      const right = proofOf(keys.proof, String(r.name));
      if (theirs.length !== right.length || !crypto.timingSafeEqual(theirs, right) || !/^[0-9a-f]{32}$/.test(r.id)) continue; // another code is on that one
    } catch { continue; }
    const body = lock(keys.there, zlib.gzipSync(JSON.stringify({ from: label(), what: { history, prefs, links }, data: backup.make(!!links) })));
    if (body.length > MOST) throw new Error('This setup is too big to send.');
    let out;
    try {
      const a = await ask(o.ip, o.port, `/transfer/setup/${r.id}`, body, 120e3);
      if (a.status !== 200) throw new Error('refused');
      out = JSON.parse(unlock(keys.back, a.body).toString());
    } catch { throw new Error(LOST); }
    if (out.error) throw new Error(out.error);
    return { name: String(r.name).slice(0, 60), done: out.done };
  }
  throw new Error(gone ? 'That code was tried too many times. Get a new one on the other device.' : "That code isn't right. Check the one on the other device.");
}

module.exports = { start, stop, send, places, around };
