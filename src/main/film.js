'use strict';
// Movies and shows on a PC, played by mpv: a program of its own, which needs far less memory than a web page does for
// the same film. Three windows lie on top of each other and move as one:
//   Homestand's own window, with everything in it as usual;
//   the stage, a black one that mpv draws in;
//   the layer, a see-through one. While a film fills the window the page moves here, so its controls lie over the picture.
// While the film is small in a corner the page is back in its own window, and the stage lies on the page.
const net = require('net');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { BaseWindow, View, app, screen, desktopCapturer, nativeImage } = require('electron');

const exe = () => [path.join(process.resourcesPath || '', 'mpv', 'mpv.exe'), path.join(__dirname, '..', '..', 'vendor', 'mpv', 'mpv.exe')].find((f) => fs.existsSync(f)) || '';
const WATCH = ['time-pos', 'core-idle', 'demuxer-cache-duration', 'demuxer-cache-idle', 'seeking', 'paused-for-cache', 'sub-text/ass'];

let win = null;
let page = null;
let stage = null;
let layer = null;
let tell = () => {};
let cur = null;      // { proc, pipe, buf, n, asked, tracks }
let spot = null;     // where the picture is: 'full', { x, y, width, height } in the window, or null while it's not to be seen
let over = false;    // whether the page is on the layer

const alive = (w) => !!w && !w.isDestroyed();
function setup(o) {
  ({ win, page, tell } = o);
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, fit);
  win.on('restore', () => { show(); fit(); });
  win.on('minimize', () => { for (const w of [layer, stage]) if (alive(w)) w.hide(); });
  win.on('focus', () => { if (over && alive(layer) && layer.isVisible()) { layer.focus(); page.webContents.focus(); } });
}

function windows() {
  if (alive(stage)) return;
  const plain = { show: false, frame: false, resizable: false, thickFrame: false, hasShadow: false, skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false };
  stage = new BaseWindow({ ...plain, ...win.getContentBounds(), parent: win, focusable: false, backgroundColor: '#000000', title: 'Homestand' });
  stage.setIgnoreMouseEvents(true); // presses on the small picture are for the page under it
  layer = new BaseWindow({ ...plain, ...win.getContentBounds(), parent: stage, transparent: true, backgroundColor: '#00000000', title: 'Homestand' });
  layer.on('close', (e) => { if (alive(win)) { e.preventDefault(); win.close(); } });
}
function fit() {
  if (!alive(win) || !alive(stage) || win.isMinimized()) return;
  const b = win.getContentBounds();
  if (spot === 'full') stage.setBounds(b);
  else if (spot) stage.setBounds({ x: b.x + spot.x, y: b.y + spot.y, width: spot.width, height: spot.height });
  if (shape) stack();
  if (over) { layer.setBounds(b); page.setBounds({ x: 0, y: 0, width: b.width, height: b.height }); }
}
function show() {
  if (!alive(stage) || win.isMinimized()) return;
  if (spot) { if (!stage.isVisible()) stage.showInactive(); } else stage.hide();
  if (!over) layer.hide();
  else if (!layer.isVisible()) {
    const mine = win.isFocused();
    layer.showInactive();
    if (mine) { layer.focus(); page.webContents.focus(); }
  }
}
// Windows can only drag or resize the window it sees, which would be the layer by itself. So the page says when its top or an
// edge is held, and Homestand's own window follows the pointer from here. The other two go along (fit).
// edge: '' to move it, or the sides being pulled, like 'n' or 'se'
let held = null;
function grab(edge) {
  drop();
  if (!over || (edge && (win.isFullScreen() || win.isMaximized()))) return;
  held = { edge, from: screen.getCursorScreenPoint(), b: win.getBounds(), c: win.getContentBounds(), moved: false, t: setInterval(follow, 8) };
}
// Windows won't un-maximize anything while a pressed mouse button belongs to one of our windows. Turning the layer
// off and on again lets go of the press; the page still hears the button come up, as the window stays under the pointer.
function loosen() {
  layer.setEnabled(false);
  try { win.unmaximize(); } finally { layer.setEnabled(true); }
  layer.focus();
  page.webContents.focus();
}
// It got smaller: put it where the pointer is at the same part of its top as before.
function under(h) {
  const b = win.getBounds();
  h.b = { ...b, x: Math.round(h.from.x - b.width * (h.from.x - h.b.x) / h.b.width), y: h.b.y };
}
function follow() {
  const h = held;
  if (!h || !alive(win)) { drop(); return; }
  const p = screen.getCursorScreenPoint();
  let dx = p.x - h.from.x;
  let dy = p.y - h.from.y;
  if (!h.moved && Math.abs(dx) + Math.abs(dy) < (win.isFullScreen() ? 16 : 4)) return;
  h.moved = true;
  if (h.leaving) return;
  if (win.isFullScreen()) { // pulled out of full screen: becomes a window under the pointer
    h.leaving = true;
    win.once('leave-full-screen', () => setTimeout(() => { h.leaving = false; if (held === h && !win.isMaximized()) under(h); }, 60));
    win.setFullScreen(false);
    return;
  }
  if (!h.edge) {
    if (win.isMaximized()) {
      if (h.stuck) return;
      loosen();
      if (win.isMaximized()) { h.stuck = true; return; }
      under(h);
    }
    win.setBounds({ x: h.b.x + dx, y: h.b.y + dy, width: h.b.width, height: h.b.height });
    return;
  }
  const [w0, h0] = win.getMinimumSize();
  const fw = h.b.width - h.c.width;
  const fh = h.b.height - h.c.height;
  const west = h.edge.includes('w');
  const north = h.edge.includes('n');
  let w = Math.max(w0 - fw, h.c.width + (west ? -dx : h.edge.includes('e') ? dx : 0));
  let t = Math.max(h0 - fh, h.c.height + (north ? -dy : h.edge.includes('s') ? dy : 0));
  if (shape) { if (h.edge === 'n' || h.edge === 's') w = Math.round(t * shape); t = Math.round(w / shape); }
  win.setBounds({ x: west ? h.b.x + h.c.width - w : h.b.x, y: north ? h.b.y + h.c.height - t : h.b.y, width: w + fw, height: t + fh });
}
// Let go at an edge of the screen: the whole screen, or half of it, as Windows does.
function drop() {
  const h = held;
  held = null;
  if (!h) return;
  clearInterval(h.t);
  if (h.edge || !h.moved || shape || !alive(win)) return;
  const p = screen.getCursorScreenPoint();
  const { bounds: s, workArea: a } = screen.getDisplayNearestPoint(p);
  if (p.y <= s.y + 2) win.maximize();
  else if (p.x <= s.x + 2 || p.x >= s.x + s.width - 3) {
    const b = win.getBounds();
    const c = win.getContentBounds();
    const half = Math.round(a.width / 2);
    win.setBounds({ x: (p.x <= s.x + 2 ? a.x : a.x + a.width - half) - (c.x - b.x), y: a.y - (c.y - b.y), width: half + b.width - c.width, height: a.height + b.height - c.height });
  }
}
let shape = 0; // the small window keeps its shape, and all three lie above other programs in the right order
function keepShape(n) {
  shape = n;
  stack();
}
function stack() {
  for (const w of [stage, layer]) if (alive(w)) { w.setAlwaysOnTop(!!shape, 'screen-saver'); if (shape && w.isVisible()) w.moveTop(); }
}

// The page goes to the layer, or back to the window it came from.
function lift(on) {
  if (on === over || !alive(win) || !alive(layer)) return;
  const mine = layer.isFocused();
  over = on;
  if (on) {
    win.setContentView(new View());
    page.setBackgroundColor('#00000000');
    layer.contentView.addChildView(page);
  } else {
    layer.contentView.removeChildView(page);
    page.setBackgroundColor('#0a0b0d');
    win.setContentView(page);
    if (mine) { win.focus(); page.webContents.focus(); }
  }
}
// where: 'full', a rectangle in the page's own measure, or nothing to hide it
function place(where) {
  if (!cur || !alive(stage)) return;
  const k = page.webContents.getZoomFactor();
  spot = where && where !== 'full' ? Object.fromEntries(['x', 'y', 'width', 'height'].map((n) => [n, Math.round(where[n] * k)])) : where || null;
  lift(spot === 'full');
  fit();
  show();
}

// ---- mpv itself ----
function ask(c, ...command) {
  return new Promise((ok) => {
    if (!c.pipe || c.pipe.destroyed) { ok(null); return; }
    const id = ++c.n;
    c.asked.set(id, ok);
    c.pipe.write(JSON.stringify({ command, request_id: id }) + '\n');
  });
}
function hear(c, m) {
  if (m.request_id && !m.event) { const ok = c.asked.get(m.request_id); c.asked.delete(m.request_id); if (ok) ok(m.error === 'success' ? m.data ?? true : null); return; }
  if (c !== cur) return;
  if (m.event === 'property-change') {
    c.now[m.name] = m.data;
    // The position changes with every picture; a few times a second is plenty, as the page counts on by itself.
    const often = m.name === 'time-pos' || m.name === 'demuxer-cache-duration';
    if (!often) report(c); else if (!c.t) c.t = setTimeout(() => report(c), 250);
  } else if (m.event === 'file-loaded') loaded(c);
  else if (m.event === 'playback-restart') { c.now['time-pos'] = undefined; ask(c, 'get_property', 'time-pos').then((t) => { if (c !== cur) return; if (typeof t === 'number') c.now['time-pos'] = t; tell({ n: c.id, started: true }); report(c); c.eye?.(); }); }
  else if (m.event === 'end-file' && (m.reason === 'eof' || m.reason === 'error')) tell({ n: c.id, end: m.reason });
}
function report(c) {
  clearTimeout(c.t);
  c.t = null;
  if (c !== cur) return;
  const v = c.now;
  tell({ n: c.id, at: v['time-pos'], going: v['core-idle'] === false, ahead: v['demuxer-cache-duration'] || 0, full: !!v['demuxer-cache-idle'], waiting: !!(v.seeking || v['paused-for-cache']), text: v['sub-text/ass'] || '' });
}
async function loaded(c) {
  c.tracks = (await ask(c, 'get_property', 'track-list')) || [];
  for (const [kind, w] of Object.entries(c.want)) track(c, kind, w);
}
// w: { index: the stream's number in the file, n: which of its kind it is }, or null for none
function track(c, kind, w) {
  c.want[kind] = w;
  if (!c.tracks) return;
  const all = c.tracks.filter((t) => t.type === kind && !t.external);
  const t = w && (all.find((x) => x['ff-index'] === w.index) || all[w.n]);
  ask(c, 'set_property', kind === 'audio' ? 'aid' : 'sid', t ? t.id : 'no');
}
// Another track while it plays. What's loaded doesn't have it, and mpv would load all of that again before going on: many
// seconds of a big film. Letting go of it and starting afresh from this moment takes about one.
async function swap(c, kind, w) {
  const at = c.tracks && await ask(c, 'get_property', 'time-pos');
  if (typeof at === 'number') ask(c, 'drop-buffers');
  track(c, kind, w);
  if (typeof at === 'number') ask(c, 'seek', at, 'absolute+exact');
}
const link = (name, c) => new Promise((ok, bad) => {
  let tries = 0;
  const go = () => {
    if (c !== cur) { bad(new Error('superseded')); return; }
    const p = net.connect(name);
    p.once('connect', () => ok(p));
    p.once('error', () => { p.destroy(); if (++tries > 100) bad(new Error('mpv did not start')); else setTimeout(go, 50); });
  };
  go();
});

// ---- is there a picture? ----
// On some PCs mpv plays the sound and nothing shows: its output doesn't start, or Windows doesn't put the windows together
// right. So, until a picture has been seen once, a small copy of the screen is looked at, here and nowhere else. If the
// middle of the film is black there while the film itself isn't, twice, the page's own player takes over.
let seen = false;
const PART = { x: 0.1, y: 0.25, w: 0.8, h: 0.45 }; // away from the controls and subtitles
// The share of points brighter than this, in the middle of a picture (or in all of it)
function bright(img, over, part = PART) {
  const { width: w, height: h } = img.getSize();
  if (!w || !h) return -1;
  const b = img.toBitmap();
  let n = 0;
  let all = 0;
  for (let y = Math.floor(h * part.y); y < h * (part.y + part.h); y++) for (let x = Math.floor(w * part.x); x < w * (part.x + part.w); x++) {
    const i = (y * w + x) * 4;
    all++;
    if (Math.max(b[i], b[i + 1], b[i + 2]) > over) n++;
  }
  return all ? n / all : -1;
}
async function shot() {
  const d = screen.getDisplayMatching(win.getBounds());
  const l = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 480, height: Math.round(480 * d.size.height / d.size.width) } });
  const s = l.find((q) => q.display_id === String(d.id)) || (l.length === 1 ? l[0] : null);
  return s && !s.thumbnail.isEmpty() ? { img: s.thumbnail, d } : null;
}
// The film on the screen: true when something shows, false when it's black, null when there's no telling.
async function shows() {
  const s = await shot();
  if (!s || !alive(stage) || !stage.isVisible()) return null;
  const b = stage.getBounds();
  const k = s.img.getSize().width / s.d.bounds.width;
  const r = { x: Math.round((b.x - s.d.bounds.x) * k), y: Math.round((b.y - s.d.bounds.y) * k), width: Math.round(b.width * k), height: Math.round(b.height * k) };
  const { width, height } = s.img.getSize();
  if (r.x < -2 || r.y < -2 || r.x + r.width > width + 2 || r.y + r.height > height + 2 || r.width < 40) return null; // partly off this screen
  const x = Math.max(0, r.x);
  const y = Math.max(0, r.y);
  return bright(s.img.crop({ x, y, width: Math.min(r.width, width - x), height: Math.min(r.height, height - y) }), 24) > 0.002;
}
// The same moment as mpv has it.
async function inFilm(c) {
  const f = path.join(app.getPath('temp'), `homestand-${crypto.randomBytes(6).toString('hex')}.jpg`);
  try {
    if (await ask(c, 'screenshot-to-file', f, 'video') === null) return false;
    const img = nativeImage.createFromPath(f);
    return !img.isEmpty() && bright(img.resize({ width: 320 }), 48) > 0.08;
  } finally { fs.rm(f, { force: true }, () => {}); }
}
async function look(c, can) {
  let bad = 0;
  for (const wait of [2500, 1500, 2000, 4000, 6000, 10000, 20000, 40000, 60000]) {
    await new Promise((ok) => setTimeout(ok, bad ? 1200 : wait));
    if (c !== cur || seen) return;
    if (c.now['core-idle'] !== false || !spot || !alive(win) || win.isMinimized() || !(process.env.HOMESTAND_HIDDEN || win.isFocused() || layer.isFocused())) continue; // paused, loading, hidden, or maybe under another program
    try {
      const made = await ask(c, 'get_property', 'vo-configured');
      const vid = (c.tracks || []).some((t) => t.type === 'video' && !t.image);
      let no = vid && made === false;
      if (!no && can) {
        const s = await shows();
        if (s) { seen = true; return; }
        no = s === false && await inFilm(c) && await shows() === false;
      }
      if (c !== cur) return;
      bad = no ? bad + 1 : 0;
      if (bad >= 2) { tell({ n: c.id, end: 'blind' }); return; }
    } catch { return; }
  }
}

let count = 0;
// o: { url, userAgent, headers, web, start, audio, sub, paused, hdr, room (MB), set: properties to begin with }
async function open(o) {
  close();
  // A copy of the screen has to work before one that's black can mean anything.
  const can = seen ? null : shot().then((s) => !!s && bright(s.img, 24, { x: 0, y: 0, w: 1, h: 1 }) > 0.005, () => false);
  windows();
  const c = cur = { id: ++count, n: 0, asked: new Map(), now: {}, tracks: null, url: o.url, want: { audio: o.audio, sub: o.sub }, buf: '' };
  const name = `\\\\.\\pipe\\homestand-${crypto.randomBytes(8).toString('hex')}`;
  const quiet = app.commandLine.hasSwitch('mute-audio');
  const p = c.proc = spawn(exe(), ['--no-config', '--idle=yes', '--no-terminal', '--force-window=yes', `--wid=${stage.getNativeWindowHandle().readBigUInt64LE()}`, `--input-ipc-server=${name}`,
    '--vo=gpu-next', '--gpu-api=d3d11', '--hwdec=d3d11va', `--target-colorspace-hint=${o.hdr ? 'yes' : 'no'}`,
    '--osc=no', '--load-scripts=no', '--ytdl=no', '--input-default-bindings=no', '--input-builtin-bindings=no', '--input-vo-keyboard=no', '--input-cursor=no', '--cursor-autohide=no', '--osd-level=0',
    '--sub-auto=no', '--audio-file-auto=no', '--sub-visibility=no', '--audio-client-name=Homestand', '--volume-max=200', ...(quiet ? ['--ao=null'] : []),
    '--cache=yes', `--demuxer-max-bytes=${o.room}MiB`, `--demuxer-max-back-bytes=${Math.round(o.room / 3)}MiB`], { windowsHide: true, stdio: 'ignore' });
  const gone = () => { if (c === cur) tell({ n: c.id, end: 'gone' }); };
  p.on('error', gone);
  p.on('exit', gone);
  const pipe = c.pipe = await link(name, c);
  pipe.setEncoding('utf8');
  pipe.on('error', () => {});
  pipe.on('data', (d) => {
    c.buf += d;
    for (let i; (i = c.buf.indexOf('\n')) >= 0;) { const l = c.buf.slice(0, i); c.buf = c.buf.slice(i + 1); try { hear(c, JSON.parse(l)); } catch { /* not for us */ } }
  });
  WATCH.forEach((w, i) => ask(c, 'observe_property', i + 1, w));
  // Over the pipe, not as arguments: anyone on the PC can read those, and links can hold a login.
  if (o.web) {
    ask(c, 'set_property', 'user-agent', o.userAgent || '');
    ask(c, 'set_property', 'http-header-fields', Object.entries(o.headers || {}).map(([k, v]) => `${k}: ${v}`));
    ask(c, 'set_property', 'stream-lavf-o', { reconnect: '1', reconnect_streamed: '1', reconnect_delay_max: '4' });
  }
  for (const [k, v] of Object.entries(o.set || {})) ask(c, 'set_property', k, v);
  ask(c, 'set_property', 'pause', !!o.paused);
  ask(c, 'set_property', 'start', String(o.start || 0));
  ask(c, 'loadfile', o.url);
  if (can) c.eye = async () => { c.eye = null; look(c, await can); };
  return c.id;
}
// what a boost above 100% goes through; changing its number doesn't interrupt anything
const SETS = new Set(['pause', 'speed', 'volume', 'mute', 'af', 'panscan', 'keepaspect', 'video-crop', 'sub-visibility']);
// what: ['seek', seconds] | ['track', 'audio' | 'sub', which] | ['set', name, value]
function act([what, a, b]) {
  const c = cur;
  if (!c) return;
  if (what === 'seek') ask(c, 'seek', +a, 'absolute+exact');
  else if (what === 'track') swap(c, a === 'audio' ? 'audio' : 'sub', b);
  else if (what === 'again') { c.tracks = null; ask(c, 'set_property', 'start', String(+a || 0)); ask(c, 'loadfile', c.url); }
  else if (what === 'gain') ask(c, 'af-command', 'gain', 'volume', String(+a || 1));
  else if (what === 'set' && SETS.has(a)) ask(c, 'set_property', a, b);
}
function close() {
  const c = cur;
  cur = null;
  drop();
  spot = null;
  if (alive(win)) { lift(false); show(); }
  if (alive(layer)) layer.destroy();
  if (alive(stage)) stage.destroy();
  stage = layer = null;
  if (!c) return;
  clearTimeout(c.t);
  if (c.pipe) c.pipe.destroy();
  c.proc.kill();
}
const buttons = (what, edge) => { if (what === 'grab') grab(/^[nsew]{0,2}$/.test(edge) ? edge : ''); else if (what === 'drop') drop(); else if (what === 'min') win.minimize(); else if (what === 'max') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); } else if (what === 'close') win.close(); };
module.exports = { exe, setup, open, place, act, close, buttons, keepShape, get on() { return !!cur; }, get over() { return over; } };
