'use strict';
const { app, BrowserWindow, ipcMain, dialog, powerSaveBlocker, screen, shell } = require('electron');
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
const addons = require('./addons');
const vod = require('./vod');
const importer = require('./importer');
const backup = require('./backup');
const trakt = require('./trakt');
const suggest = require('./suggest');

let win = null;
let blocker = null;
const send = (ch, d) => { if (win && !win.isDestroyed()) win.webContents.send(ch, d); };

function publicSettings() {
  const s = store.load();
  // Passwords and add-on links stay in this process; the window only learns whether one is set.
  const { trakt: _t, ...rest } = s; // Trakt's codes stay here too
  return { ...rest, trakt: trakt.status(), addons: addons.publicList(), sources: s.sources.map(({ password, ...r }) => ({ ...r, hasPassword: !!password })) };
}
const boot = () => ({
  settings: publicSettings(), status: catalog.status(), counts: catalog.counts(),
  leagues: Object.entries(sports.LEAGUES).map(([id, l]) => ({ id, name: l.name })), sportsExtras: Object.entries(sports.EXTRAS).map(([id, name]) => ({ id, name })), ffmpeg: media.check(), version: app.getVersion()
});

// Episodes of a show, or null when the provider can't list them right now.
const epsOf = (id) => (vod.mine(id) ? vod : catalog).episodes(id).catch(() => null);
// A movie or show as a card, wherever it came from. Starred and watched titles can be from either side.
function title(id) {
  if (vod.mine(id)) return vod.byIds([id])[0] || null;
  const it = catalog.get(id);
  return it ? { ...catalog.card(it), kind: it.k } : null;
}
const titles = (ids) => ids.map(title).filter(Boolean);
const viaAddons = () => store.load().vodMode === 'addons';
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
  const order = [...newest].sort((a, b) => b[1].ts - a[1].ts);
  // Finished episodes need the show's list to find the next one; ask for those together, not one by one.
  for (const [id, p] of order.slice(0, limit)) if (vod.mine(id) && p.done && p.ref.show) epsOf(id);
  for (const [id, p] of order) {
    if (out.length >= limit) break;
    const it = title(id);
    if (!it || (st.hidden[id] || 0) >= p.ts) continue;
    const base = { id, kind: it.kind, title: it.name, logo: it.logo, year: it.year };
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
  const fav = titles([...st.fav.series, ...st.fav.movie]);
  vod.countEpisodes(st.fav.series);
  for (const c of fav) {
    if (c.kind === 'series') {
      c.next = label.get(c.id) || '';
      // Only what's already loaded can be checked without waiting on a request.
      const own = vod.mine(c.id) ? vod.counts.get(c.id) : (catalog.get(c.id).eps || []).length;
      if (own && st.epCount[c.id]) c.fresh = Math.max(0, own - st.epCount[c.id]);
    } else c.watched = !!(st.progress[c.id] && st.progress[c.id].done);
  }
  const liked = titles(Object.entries(st.rate).sort((a, b) => b[1].ts - a[1].ts).map(([id]) => id));
  return { next, fav, liked };
}

async function home() {
  const st = store.getState();
  const votes = viaAddons() || catalog.facets('vod').votes;
  // With add-ons, these rows are the first movie and show catalogs; the page asks for them itself.
  const pick = (kind) => (viaAddons() ? [] : catalog.list({ kind, sort: votes ? 'hot' : 'new', limit: 24 }).items);
  return {
    addons: viaAddons(), order: store.homeOrder(),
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

let chosen = null; // the backup being looked at before restoring
const BACKUPS = [{ name: 'Homestand backup', extensions: ['json'] }];
function restoreBackup(data, what) {
  const done = backup.restore(data, what);
  if (done.playlists) catalog.refresh(false).then(() => catalog.refresh(true));
  catalog.applyArea();
  applyZoom();
  return done;
}

let openCount = 0;
let playing = null; // what subtitles should be looked up for
// A title the way subtitle add-ons name it. Playlist titles qualify when the provider gives an IMDb number.
function subtitleId(ref) {
  if (ref.kind === 'live') return null;
  if (vod.mine(ref.id)) return vod.split(ref.id);
  const it = catalog.get(ref.show || ref.id);
  if (!it || !it.imdb) return null;
  if (ref.kind === 'movie') return { type: 'movie', id: it.imdb };
  return ref.s > 0 && ref.e > 0 ? { type: 'series', id: `${it.imdb}:${ref.s}:${ref.e}` } : null;
}

const handlers = {
  boot,
  list: (q) => catalog.list(q),
  cats: (k) => catalog.categories(k),
  search: (q) => catalog.search(String(q)),
  byIds: ({ kind, ids }) => catalog.byIds(kind, ids),
  guide: (q) => catalog.guide(q),
  details: async ({ kind, id }) => {
    const d = await (vod.mine(id) ? vod.details(id) : info.details(kind, id));
    const pr = store.getState().progress;
    if (d.eps) store.setEpCount(id, d.eps.filter((e) => !e.soon).length); // opening a show clears its "new episodes" badge
    d.rate = (store.getState().rate[id] || {}).v || '';
    d.progress = Object.fromEntries([id, ...(d.eps || []).map((e) => e.id)].filter((k) => pr[k]).map((k) => [k, pr[k]]));
    return d;
  },
  home,
  // Artwork and blurb for the banner. Unlike opening a title, this doesn't count as having seen it.
  peek: async ({ kind, id }) => { const { eps, ...d } = await (vod.mine(id) ? vod.details(id) : info.details(kind, id)); return d; },
  places: () => catalog.places(),
  area: (a) => {
    store.save({ area: { show: ['all', 'us', 'cable'].includes(a.show) ? a.show : 'all', place: String(a.place || '') } });
    catalog.applyArea();
    catalog.refreshGuide(false); // another city has other stations
    return boot();
  },
  restart: () => { store.saveState(true); app.relaunch(); app.quit(); },
  fav: async ({ kind, id }) => {
    const on = store.toggleFav(kind, id);
    if (on && vod.mine(id)) { vod.remember(id); vod.episodes(id).then((e) => store.setEpCount(id, e.length)).catch(() => {}); return on; }
    const it = catalog.get(id);
    if (on && it && it.eps) store.setEpCount(id, it.eps.length);
    return on;
  },
  library,
  used: (kind) => store.used(kind),
  rate: ({ id, v }) => { if (vod.mine(id)) vod.remember(id); store.rate(id, v); },
  facets: (kind) => catalog.facets(kind),
  // items: [{ ref, title, sub, logo }] in viewing order
  watched: ({ items, on }) => {
    if (on && items[0]) vod.remember(items[0].ref.show || items[0].ref.id);
    for (const x of items) if (on) store.setProgress({ key: x.ref.id, ...x, pos: 1, dur: 1 }); else store.removeProgress(x.ref.id);
    trakt.marked(items.map((x) => x.ref), on, subtitleId);
  },
  // Trakt: the user's own app codes, then a code typed in at trakt.tv/activate.
  'trakt:keys': ({ id, secret }) => {
    const ok = (v) => typeof v === 'string' && /^[A-Za-z0-9._~-]{20,200}$/.test(v.trim()); // older apps: 64 hex; newer ones: shorter, mixed case
    const sec = typeof secret === 'string' ? secret.trim() : ''; // newer Trakt apps have none
    if (!ok(id) || (sec && !ok(sec))) throw new Error('That doesn’t look like a Trakt Client ID. Copy it again from your Trakt app’s page, without spaces.');
    store.save({ trakt: { ...(store.load().trakt || {}), id: id.trim(), secret: sec, token: null, user: '' } });
    return boot();
  },
  'trakt:start': () => trakt.start(),
  'trakt:wait': async () => { await trakt.wait(); return boot(); },
  'trakt:cancel': () => trakt.cancel(),
  'trakt:off': async () => { await trakt.disconnect(); return boot(); },
  'trakt:sync': async () => { await trakt.sync(true); return boot(); },
  'trakt:site': () => shell.openExternal('https://trakt.tv/oauth/applications/new'),
  progress: (e) => {
    delete e.ref.pick; // a number that only means something until the app closes
    trakt.progress(e, subtitleId);
    vod.remember(e.ref.show || e.ref.id);
    store.setProgress(e);
  },
  hide: (id) => store.hide(id),
  open: async (ref) => {
    const my = ++openCount;
    const target = vod.mine(ref.id) ? await vod.resolve(ref) : await catalog.resolve(ref);
    if (my !== openCount) throw new Error('superseded'); // looking up a source can take a while; something else was started
    const r = await media.open(ref, target);
    playing = { sid: r.sid, what: subtitleId(ref), target };
    if (target.addon) {
      // Add-ons answer with a short clip ("downloading", "limit reached") when the real video isn't available.
      r.notice = r.duration > 0 && r.duration < 150 && !(ref.runtime > 0 && ref.runtime < 5);
      if (!r.notice) { vod.remember(ref.show || ref.id); vod.setPick(ref, target.pick); }
    }
    if (ref.kind === 'live') store.addRecent(ref.id);
    if (blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
    return r;
  },
  subtitle: (q) => media.subtitle(q),
  'subs:find': async (sid) => (playing && playing.sid === sid ? vod.findSubs(playing.what, playing.target) : { list: [] }),
  'subs:load': (n) => vod.loadSubs(n),
  close: async () => {
    openCount++;
    trakt.stopped();
    playing = null;
    if (blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; }
    await media.close();
  },
  sports: async (ymd) => sports.day(ymd, store.load().leagues),
  // Looks for game channels added since the list was last loaded. Says whether there's anything new.
  'sports:fresh': async () => { const changed = catalog.liveAge() > catalog.LIVE_STALE && await catalog.freshen(); return { changed, at: catalog.liveAt() }; },
  'sports:networks': () => { const s = store.load(); return sports.networks([...s.leagues, ...s.sportsExtra]); },
  'sports:channels': (g) => sports.channelsFor(g),
  'settings:save': (p) => {
    const { sources, addons: _a, vodMode, trakt: _t, ...rest } = p; // these have their own calls below
    store.save(rest);
    if (rest.zoom) applyZoom();
    if (rest.fetchInfo) catalog.refreshFacts();
    if (rest.guideBackup) catalog.refreshGuide(false); else if (rest.guideBackup === false) catalog.dropBackup();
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
  'vod:mode': async (mode) => {
    if (!['playlist', 'addons'].includes(mode)) throw new Error('Unknown choice.');
    let note = '';
    if (mode === 'addons') await addons.installStarters().catch((e) => { note = e.message; });
    store.save({ vodMode: mode });
    if (mode === 'playlist') catalog.refreshFacts();
    return { ...boot(), note };
  },
  'vod:catalogs': () => vod.catalogs(),
  'vod:browse': (q) => vod.browse(q),
  'vod:search': (q) => vod.search(String(q)),
  'vod:suggest': (q) => (viaAddons() ? suggest.suggest(String(q)) : []),
  'vod:streamers': (ref) => vod.streamers(ref),
  'vod:streams': (q) => vod.streams(q),
  'vod:because': () => (viaAddons() ? vod.because() : null),
  'vod:trailer': (id) => vod.trailerIds(id).map((v) => media.trailer(v)),
  'vod:trailer:web': (id) => { const [v] = vod.trailerIds(id); if (v) shell.openExternal(`https://www.youtube.com/watch?v=${v}`); },
  'vod:web': (n) => { const u = vod.webLink(n); if (u) shell.openExternal(u); },
  'addon:add': async (link) => { const name = await addons.install(link); return { ...boot(), name }; },
  'addon:remove': (id) => { addons.remove(id); return boot(); },
  'addon:move': ({ id, by }) => { addons.move(id, by); return boot(); },
  'addon:configure': (id) => { const u = addons.configureUrl(id); if (u) shell.openExternal(u); },
  'import:start': () => importer.start(),
  'import:open': () => { if (importer.signInLink()) shell.openExternal(importer.signInLink()); },
  'import:wait': (code) => importer.wait(code),
  'import:run': async (what) => { const r = await importer.run(what, (p) => send('import', p)); return { ...boot(), done: r }; },
  'import:cancel': () => importer.cancel(),
  'backup:info': () => backup.info(),
  'backup:save': async () => {
    const r = await dialog.showSaveDialog(win, { title: 'Save a backup', defaultPath: path.join(app.getPath('documents'), backup.fileName()), filters: BACKUPS });
    if (r.canceled) return false;
    try { backup.save(r.filePath); } catch { throw new Error("The backup couldn't be saved there. Try another folder."); }
    return true;
  },
  'backup:folder': async (on) => {
    if (!on) { backup.setFolder(''); return boot(); }
    const r = await dialog.showOpenDialog(win, { title: 'Folder for automatic backups', properties: ['openDirectory', 'createDirectory'] });
    if (!r.canceled) backup.setFolder(r.filePaths[0]);
    return boot();
  },
  'backup:open': async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a backup', filters: BACKUPS, properties: ['openFile'] });
    if (r.canceled) return null;
    chosen = backup.parse(await fs.promises.readFile(r.filePaths[0], 'utf8'));
    return backup.about(chosen);
  },
  'backup:restore': (what) => {
    if (!chosen) throw new Error('Choose the backup again.');
    const d = chosen;
    chosen = null;
    return restoreBackup(d, what);
  },
  refresh: () => { catalog.refresh(true); },
  fullscreen: (on) => { win.setFullScreen(on === undefined ? !win.isFullScreen() : !!on); },
  pickFfmpeg: async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Folder containing ffmpeg.exe', properties: ['openDirectory'] });
    if (!r.canceled) store.save({ ffmpegDir: r.filePaths[0] });
    return boot();
  }
};

const applyZoom = () => { if (win && !win.isDestroyed()) win.webContents.setZoomFactor(Math.min(2, Math.max(0.5, +store.load().zoom || 1))); };

// Minimize, maximize and close only show while the pointer is along the top of the window.
const buttons = (shown) => ({ color: '#00000000', symbolColor: shown ? '#d7dae0' : '#00000000', height: 40 });
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: '#0a0b0d', title: 'Homestand', 
    ...(process.env.HOMESTAND_HIDDEN ? { show: false, x: -5000, y: 0 } : {}), // off-screen for tests
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: buttons(false),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  if (process.env.HOMESTAND_HIDDEN) { win.setPosition(-5000, 0); win.showInactive(); }
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (url !== win.webContents.getURL()) e.preventDefault(); }); // reloading itself is fine
  win.webContents.on('did-finish-load', applyZoom);
  win.on('minimize', () => send('minimized', true));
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
  let wasInside = false;
  setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getContentBounds();
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    const near = inside && p.y - b.y < 44 && !win.isFullScreen();
    const key = p.x + ',' + p.y;
    const moved = key !== last;
    last = key;
    if ((inside && moved) || near !== wasNear || inside !== wasInside) send('cursor', { near, moved: inside && moved, left: wasInside && !inside });
    if (near !== wasNear && win.setTitleBarOverlay) win.setTitleBarOverlay(buttons(near));
    wasNear = near;
    wasInside = inside;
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
    vod.tidy();
    createWindow();
    watchCursor();
    catalog.init(() => send('status', { status: catalog.status(), counts: catalog.counts() }));
    setInterval(() => { if (store.load().sources.length) catalog.refresh(false); backup.autoSave(); }, 30 * 60e3);
    setTimeout(backup.autoSave, 20e3);
    trakt.begin((d) => send('trakt', d));
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { trakt.stopped(); media.stopNow(); store.saveState(true); backup.autoSave(); });
}
module.exports = { restoreBackup }; // the TV build brings its own way of choosing a file
