'use strict';
const { app, BrowserWindow, ipcMain, dialog, powerSaveBlocker, screen } = require('electron');
const path = require('path');
const fs = require('fs');
if (process.env.HOMESTAND_DATA) app.setPath('userData', process.env.HOMESTAND_DATA); // isolated profile for tests
else carryOver();

// Homestand was first called Marquee. Bring that setup along once, leaving the original in place.
function carryOver() {
  const to = app.getPath('userData');
  const from = path.join(app.getPath('appData'), 'Marquee');
  if (fs.existsSync(path.join(to, 'settings.json')) || !fs.existsSync(path.join(from, 'settings.json'))) return;
  try {
    fs.mkdirSync(to, { recursive: true });
    // "Local State" holds the key that unlocks the saved logins; settings.json goes last so a half-finished copy is retried.
    const files = fs.readdirSync(from).filter((f) => f === 'Local State' || f === 'state.json' || /\.json\.gz$/.test(f));
    for (const f of [...files, 'settings.json']) fs.copyFileSync(path.join(from, f), path.join(to, f));
  } catch { /* start fresh */ }
}
const store = require('./store');
const catalog = require('./catalog');
const info = require('./info');
const sports = require('./sports');
const media = require('./media');

let win = null;
let blocker = null;
const send = (ch, d) => { if (win && !win.isDestroyed()) win.webContents.send(ch, d); };

function publicSettings() {
  const s = store.load();
  // Passwords stay in this process; the window only learns whether one is set.
  return { ...s, sources: s.sources.map(({ password, ...r }) => ({ ...r, hasPassword: !!password })) };
}
const boot = () => ({
  settings: publicSettings(), status: catalog.status(), counts: catalog.counts(),
  leagues: Object.entries(sports.LEAGUES).map(([id, l]) => ({ id, name: l.name })), ffmpeg: media.check()
});

// Episodes of a show, or null when the provider can't list them right now.
const epsOf = (id) => catalog.episodes(id).catch(() => null);
const epLabel = (e) => `S${e.s} E${e.e}${e.title ? ' · ' + e.title : ''}`;

// What to watch next, newest first: half-watched titles, and the next episode of shows you follow along with.
async function upNext(limit) {
  const st = store.getState();
  const newest = new Map();
  for (const p of Object.values(st.progress)) {
    const id = p.ref.show || p.ref.id;
    if (!newest.has(id) || newest.get(id).ts < p.ts) newest.set(id, p);
  }
  const out = [];
  for (const [id, p] of [...newest].sort((a, b) => b[1].ts - a[1].ts)) {
    if (out.length >= limit) break;
    const it = catalog.get(id);
    if (!it || (st.hidden[id] || 0) >= p.ts) continue;
    const base = { id, kind: it.k, title: it.name, logo: catalog.card(it).logo, year: it.year };
    if (!p.ref.show) { if (!p.done && p.pos > 20) out.push({ ...base, ref: p.ref, sub: it.year || '', pos: p.pos, dur: p.dur }); continue; }
    if (!p.done) { out.push({ ...base, ref: p.ref, sub: p.sub, pos: p.pos > 20 ? p.pos : 0, dur: p.dur }); continue; }
    const eps = await epsOf(id);
    const next = eps && eps[eps.findIndex((e) => e.id === p.ref.id) + 1];
    if (next) out.push({ ...base, ref: { kind: 'episode', id: next.id, show: id }, sub: epLabel(next), pos: 0, dur: 0 });
  }
  return out;
}

async function library() {
  const st = store.getState();
  const next = await upNext(40);
  const label = new Map(next.map((n) => [n.id, n.sub]));
  const fav = [...catalog.byIds('series', st.fav.series), ...catalog.byIds('movie', st.fav.movie)];
  for (const c of fav) {
    if (c.kind === 'series') {
      c.next = label.get(c.id) || '';
      const own = catalog.get(c.id).eps; // only playlists that list episodes up front can be checked without a request
      if (own && st.epCount[c.id]) c.fresh = Math.max(0, own.length - st.epCount[c.id]);
    } else c.watched = !!(st.progress[c.id] && st.progress[c.id].done);
  }
  return { next, fav };
}

async function home() {
  const st = store.getState();
  const votes = catalog.facets('vod').votes;
  const pick = (kind) => catalog.list({ kind, sort: votes ? 'hot' : 'new', limit: 24 }).items;
  return {
    cont: await upNext(20), favLive: catalog.byIds('live', st.fav.live.slice(0, 30)), recent: catalog.byIds('live', st.recent.slice(0, 20)),
    favs: (await library()).fav.slice(0, 30), movies: pick('movie'), series: pick('series'), votes
  };
}

function validateSource(inp) {
  const old = store.load().sources.find((s) => s.id === inp.id);
  const web = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
  const s = { id: old && old.id, type: inp.type, name: (inp.name || '').trim(), epgUrl: (inp.epgUrl || '').trim(), userAgent: (inp.userAgent || '').trim() };
  if (s.epgUrl && !s.epgUrl.split(/[\s,]+/).every(web)) throw new Error('The TV guide link must start with http:// or https://');
  if (inp.type === 'xtream') {
    s.host = (inp.host || '').trim();
    s.username = (inp.username || '').trim();
    s.password = inp.password || (old && old.password) || '';
    if (!s.host || !s.username || !s.password) throw new Error('Enter the server address, username and password.');
    if (!web(/^https?:/i.test(s.host) ? s.host : 'http://' + s.host)) throw new Error("That server address doesn't look right.");
  } else {
    s.type = 'm3u';
    s.urls = (inp.urls || []).map((x) => ({ url: (x.url || '').trim(), kind: x.kind || 'auto' })).filter((x) => x.url);
    if (!s.urls.length) throw new Error('Paste at least one playlist link.');
    if (!s.urls.every((x) => web(x.url))) throw new Error('Playlist links must start with http:// or https://');
  }
  if (!s.name) s.name = 'My playlist';
  return s;
}

const handlers = {
  boot,
  list: (q) => catalog.list(q),
  cats: (k) => catalog.categories(k),
  search: (q) => catalog.search(String(q)),
  byIds: ({ kind, ids }) => catalog.byIds(kind, ids),
  guide: (q) => catalog.guide(q),
  details: async ({ kind, id }) => {
    const d = await info.details(kind, id);
    const pr = store.getState().progress;
    if (d.eps) store.setEpCount(id, d.eps.length); // opening a show clears its "new episodes" badge
    d.progress = Object.fromEntries([id, ...(d.eps || []).map((e) => e.id)].filter((k) => pr[k]).map((k) => [k, pr[k]]));
    return d;
  },
  home,
  // Artwork and blurb for the banner. Unlike opening a title, this doesn't count as having seen it.
  peek: async ({ kind, id }) => { const { eps, ...d } = await info.details(kind, id); return d; },
  places: () => catalog.places(),
  area: (a) => {
    store.save({ area: { show: ['all', 'us', 'cable'].includes(a.show) ? a.show : 'all', place: String(a.place || '') } });
    catalog.applyArea();
    return boot();
  },
  restart: () => { store.saveState(true); app.relaunch(); app.quit(); },
  fav: async ({ kind, id }) => {
    const on = store.toggleFav(kind, id);
    const it = catalog.get(id);
    if (on && it && it.eps) store.setEpCount(id, it.eps.length);
    return on;
  },
  library,
  facets: (kind) => catalog.facets(kind),
  // items: [{ ref, title, sub, logo }] in viewing order
  watched: ({ items, on }) => {
    for (const x of items) if (on) store.setProgress({ key: x.ref.id, ...x, pos: 1, dur: 1 }); else store.removeProgress(x.ref.id);
  },
  progress: (e) => store.setProgress(e),
  hide: (id) => store.hide(id),
  open: async (ref) => {
    const target = await catalog.resolve(ref);
    const r = await media.open(ref, target);
    if (ref.kind === 'live') store.addRecent(ref.id);
    if (blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
    return r;
  },
  subtitle: (q) => media.subtitle(q),
  close: async () => {
    if (blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
    await media.close();
  },
  sports: async (ymd) => sports.day(ymd, store.load().leagues),
  'sports:networks': () => sports.networks(),
  'sports:channels': (g) => sports.channelsFor(g),
  'settings:save': (p) => {
    const { sources, ...rest } = p; // playlists only change through source:save
    store.save(rest);
    if (rest.fetchInfo) catalog.refreshFacts();
    return boot();
  },
  'source:save': (inp) => {
    const s = validateSource(inp);
    const cfg = store.load();
    const i = cfg.sources.findIndex((x) => x.id === s.id);
    const sources = [...cfg.sources];
    if (i >= 0) sources[i] = s; else sources.push(s);
    store.save({ sources });
    catalog.refresh(false).then(() => catalog.refresh(true)); // after any load already in flight
    return boot();
  },
  'source:remove': (id) => {
    store.save({ sources: store.load().sources.filter((x) => x.id !== id) });
    catalog.refresh(false).then(() => catalog.refresh(false));
    return boot();
  },
  refresh: () => { catalog.refresh(true); },
  fullscreen: (on) => { win.setFullScreen(on === undefined ? !win.isFullScreen() : !!on); },
  pickFfmpeg: async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Folder containing ffmpeg.exe', properties: ['openDirectory'] });
    if (!r.canceled) store.save({ ffmpegDir: r.filePaths[0] });
    return boot();
  }
};

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: '#0a0b0d', title: 'Homestand', 
    ...(process.env.HOMESTAND_HIDDEN ? { show: false, x: -5000, y: 0 } : {}), // off-screen for tests
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#d7dae0', height: 40 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  if (process.env.HOMESTAND_HIDDEN) { win.setPosition(-5000, 0); win.showInactive(); }
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('enter-full-screen', () => send('fullscreen', true));
  win.on('leave-full-screen', () => send('fullscreen', false));
  win.on('closed', () => { win = null; media.stopNow(); });
}

// In full screen, Windows can show the video directly and drop the page on top of it, so the controls
// vanish while still being clickable. Plain composition avoids that, but real HDR needs the direct path,
// so it stays available as a setting. This must be decided before the app is ready.
function hdrWanted() {
  try { return !!JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')).hdr; } catch { return false; }
}
if (!hdrWanted()) app.commandLine.appendSwitch('disable-direct-composition');
app.commandLine.appendSwitch('disable-direct-composition-video-overlays');

// Pages get no mouse events over areas that drag the window, so watch the pointer from here: it lights
// up the drag strip and keeps the player's controls awake.
function watchCursor() {
  let last = '';
  let wasNear = false;
  setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getContentBounds();
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    const near = inside && p.y - b.y < 44 && !win.isFullScreen();
    const key = p.x + ',' + p.y;
    const moved = key !== last;
    last = key;
    if ((inside && moved) || near !== wasNear) send('cursor', { near, moved: inside && moved });
    wasNear = near;
  }, 120);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    await media.start();
    media.setSubs((d) => send('subs', d));
    for (const [name, fn] of Object.entries(handlers)) {
      ipcMain.handle(name, async (_e, arg) => {
        try { return await fn(arg); } catch (e) { return { __error: e.message || String(e) }; }
      });
    }
    createWindow();
    watchCursor();
    catalog.init(() => send('status', { status: catalog.status(), counts: catalog.counts() }));
    setInterval(() => { if (store.load().sources.length) catalog.refresh(false); }, 30 * 60e3);
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { media.stopNow(); store.saveState(true); });
}
