'use strict';
const { app, BrowserWindow, BaseWindow, WebContentsView, ipcMain, dialog, powerSaveBlocker, screen, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
process.env.HOMESTAND_SLIM ??= '1'; // while add-ons provide the movies and shows, the playlist's own aren't read (catalog.js)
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
const dubs = require('./dubs');
const people = require('./people');
const anime = require('./anime');
const services = require('./services');
const sports = require('./sports');
const media = require('./media');
const addons = require('./addons');
const vod = require('./vod');
const orders = require('./orders');
const profiles = require('./profiles');
const servers = require('./servers');
const importer = require('./importer');
const backup = require('./backup');
const transfer = require('./transfer');
const trakt = require('./trakt');
const suggest = require('./suggest');
const skips = require('./skips');
const schedule = require('./schedule');
const upnext = require('./upnext');
const seen = require('./seen');
const heard = require('./heard');
const ahead = require('./ahead');
const rewind = require('./rewind');
const downloads = require('./downloads');
const cast = require('./cast');
const film = process.platform === 'win32' ? require('./film') : null; // the TV app runs this file too, and has a player of its own

let win = null;
let quitting = false;
let blocker = null;
const send = (ch, d) => { if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed?.()) win.webContents.send(ch, d); };

function publicSettings() {
  const s = store.load();
  // Passwords and add-on links stay in this process; the window only learns whether one is set.
  const { trakt: _t, trakts: _ts, profiles: _p, profile: _w, ...rest } = s; // Trakt's codes stay here too
  return { ...rest, trakt: trakt.status(), servers: servers.publicList(), addons: addons.publicList(), sources: s.sources.map(({ password, ...r }) => ({ ...r, hasPassword: !!password })) };
}
const boot = () => ({
  settings: publicSettings(), profiles: profiles.status(), status: catalog.status(), counts: catalog.counts(),
  leagues: Object.entries(sports.LEAGUES).map(([id, l]) => ({ id, name: l.name })), sportsExtras: Object.entries(sports.EXTRAS).map(([id, name]) => ({ id, name })), ffmpeg: media.check(), version: app.getVersion(), updates: !!handlers['update:news']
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
// A title's trailers, best first. For anime that's a dubbed one, unless that's turned off.
async function trailersOf(id, kind) {
  const { ids, anime } = await (vod.mine(id) ? vod.trailersFor(id) : info.trailers(kind, id)).catch(() => ({ ids: [] }));
  return (anime && store.load().trailerDub !== false ? await dubs.first(ids) : ids).slice(0, 5);
}
// A show as { imdb, anime, eps }, or null when nothing is known about it.
const showOf = (id) => (vod.mine(id) ? vod.show(id) : info.show(id)).catch(() => null);
// Which episodes are filler or a recap: { episode id: 'filler' | 'recap' }. Only for anime.
async function fillers(id) {
  if (store.load().fillers === false) return {};
  const d = await showOf(id);
  if (!d || !d.anime) return {};
  const own = vod.mine(id) ? d.eps : (await epsOf(id) || []).map((e) => ({ ...e, at: (d.eps.find((x) => x.s === e.s && x.e === e.e) || {}).at || 0 }));
  return anime.marks({ imdb: d.imdb, eps: own });
}
// Where an anime episode's opening, ending and recap are, from AniSkip. Never holds the others up for long.
const animeParts = ({ what, ref }, duration) => Promise.race([
  (async () => {
    const [, s, e] = String((what && what.id) || '').split(':');
    const d = what && what.type === 'series' && +s > 0 && +e > 0 && ref.show ? await showOf(ref.show) : null;
    return d && d.anime ? anime.skip({ imdb: d.imdb, s: +s, e: +e, eps: d.eps, duration }) : {};
  })().catch(() => ({})), new Promise((ok) => setTimeout(ok, 6000, {}))]);
// Someone who hasn't chosen where movies come from has now.
const serverAdded = async (added) => { if (!store.load().vodMode) await handlers['vod:mode']('addons'); return { ...boot(), added }; };
const viaAddons = () => store.load().vodMode === 'addons';
// Everything else someone has been in, as cards. From a playlist, only what's in it.
async function worksOf(name, id) {
  const it = vod.mine(id) ? null : catalog.get(id);
  const own = vod.mine(id) ? vod.split(id).id : it && it.imdb;
  const l = await people.works(name, /^tt\d+$/.test(own || '') ? own : '');
  if (viaAddons() || vod.mine(id)) return l.map((r) => vod.card({ id: r.imdb, type: r.kind, name: r.name, releaseInfo: r.year, imdbRating: r.rating, poster: r.poster }, r.kind));
  return info.inPlaylist(l).filter((c) => c.id !== id);
}
const epLabel = (e) => `S${e.s} E${e.e}${e.title ? ' · ' + e.title : ''}`;

// What to watch next: new episodes, then half-watched titles and the next episode of shows you follow along with, then the
// shows you're caught up on that have more to come (wait), which don't count toward the limit.
const nextSeason = (eps, id, n) => { const was = eps.find((e) => e.id === id); return !!(n.next && was && n.next.s > was.s); };
const newSeason = (eps, id, n) => !!(n.plus || (n.due && n.due - Date.now() < seen.SOON)) && nextSeason(eps, id, n);
// How many episodes of a show came out since it was last opened, without those already watched.
async function newSince(id) {
  const st = store.getState();
  // Only what's already loaded can be checked without waiting on a request.
  const own = vod.mine(id) ? vod.counts.get(id) : ((catalog.get(id) || {}).eps || []).length;
  const n = own && st.epCount[id] ? Math.max(0, own - st.epCount[id]) : 0;
  if (!n) return 0;
  // An episode already watched isn't new, even if this device never opened the show since.
  const l = vod.mine(id) ? await vod.listedSoon(id).catch(() => null) : catalog.get(id);
  return l && l.eps ? Math.min(n, seen.unwatched(l.eps)) : n;
}
async function upNext(limit) {
  const st = store.getState();
  const newest = new Map();
  for (const p of Object.values(st.progress)) {
    const id = p.ref.show || p.ref.id;
    if (!newest.has(id) || newest.get(id).ts < p.ts) newest.set(id, p);
  }
  const out = [];
  let waiting = 0;
  // A finished show that came back counts from when its new episodes were found, until it's watched again.
  const back = (id, p) => { const t = st.back[id] || 0; return t > p.ts ? t : 0; };
  const order = [...newest].sort((a, b) => Math.max(b[1].ts, back(...b)) - Math.max(a[1].ts, back(...a)));
  // Finished episodes need the show's list to find the next one; ask for those together, not one by one.
  for (const [id, p] of order.slice(0, limit)) if (vod.mine(id) && p.done && p.ref.show && !((st.hidden[id] || 0) >= Math.max(p.ts, back(id, p)))) vod.listedSoon(id).catch(() => {});
  for (const [id, p] of order) {
    if (out.length - waiting >= limit) break;
    const it = title(id);
    if (!it || (st.hidden[id] || 0) >= Math.max(p.ts, back(id, p))) continue;
    const base = { id, kind: it.kind, title: it.name, logo: it.logo, year: it.year, ts: p.ts };
    if (!p.ref.show) { if (!p.done && p.pos > 20) out.push({ ...base, ref: p.ref, sub: it.year || '', pos: p.pos, dur: p.dur }); continue; }
    if (!p.done) { out.push({ ...base, ref: p.ref, sub: p.sub, pos: p.pos > 20 ? p.pos : 0, dur: p.dur }); continue; }
    const l = vod.mine(id) ? await vod.listedSoon(id).catch(() => null) : { eps: await epsOf(id), ended: true }; // a playlist lists only what's out
    const n = l && l.eps && upnext.after({ ...l, id: p.ref.id, ts: p.ts });
    if (!n || (n.wait && (!n.due || waiting >= 30))) continue;
    if (n.wait) waiting++;
    out.push({ ...base, ref: { kind: 'episode', id: n.next ? n.next.id : p.ref.id, show: id }, sub: n.next ? (n.wait ? `S${n.next.s} E${n.next.e}` : epLabel(n.next)) : '', pos: 0, dur: 0, plus: n.plus || 0, season: newSeason(l.eps, p.ref.id, n), turn: nextSeason(l.eps, p.ref.id, n), at: Math.max(n.at || 0, back(id, p)), wait: !!n.wait, due: n.due || 0 });
  }
  const split = upnext.split(upnext.sort(out));
  // Someone in the middle of a show keeps their place in it. Its card counts up with every episode that comes out,
  // until the show is opened.
  for (const p of out) {
    if (!p.ref.show || p.wait) continue;
    const l = !vod.mine(p.id) ? catalog.get(p.id) : vod.savedLists()[p.id] || vod.counts.has(p.id) ? await vod.listedSoon(p.id).catch(() => null) : null;
    const was = st.epCount[p.id];
    if (!l || !l.eps || !was) continue;
    const more = l.eps.filter((e) => !e.soon && !e.tba).length - was;
    p.plus = Math.max(0, Math.min(more, p.plus || upnext.ahead(l.eps, p.ref.id)));
  }
  return split;
}

// A show's episodes, and whether more are coming. A playlist lists only what's out, and doesn't say.
const showList = async (id) => (vod.mine(id) ? vod.listed(id) : { eps: await epsOf(id) });
const lookSeen = (again) => seen.sweep(showList, (id) => !vod.mine(id), again);
const sweepSeen = () => lookSeen().then(({ n, back }) => { if (n || back.length) send('seen', { n, back: titles(back).map((c) => c.name) }); }).catch(() => {});

async function library() {
  const st = store.getState();
  seen.movies();
  const { next, later } = await upNext(40);
  const coming = new Map(next.filter((n) => n.wait && n.season).map((n) => [n.id, n.due]));
  const label = new Map(next.filter((n) => !n.wait).map((n) => [n.id, n.sub]));
  const fav = titles([...st.fav.series, ...st.fav.movie]);
  vod.countEpisodes([...new Set([...st.fav.series, ...next.filter((n) => n.ref.show && !n.wait).map((n) => n.id)])]);
  const waits = new Map(next.filter((n) => n.ref.show && !n.wait).map((n) => [n.id, n.plus]));
  for (const c of fav) {
    if (c.kind === 'series') {
      c.next = label.get(c.id) || '';
      c.fresh = waits.get(c.id) ?? await newSince(c.id); // the same number as in Continue watching
      c.coming = coming.get(c.id) || 0;
      c.caught = !c.next && !(c.fresh > 0) && seen.caughtUp(c.id);
    }
    c.watched = !!(st.seen[c.id] || (st.progress[c.id] && st.progress[c.id].done));
  }
  const over = titles(Object.entries(st.seen).sort((a, b) => b[1] - a[1]).map(([id]) => id));
  for (const c of over) c.next = label.get(c.id) || ''; // it came back after all
  const liked = titles(Object.entries(st.rate).sort((a, b) => b[1].ts - a[1].ts).map(([id]) => id));
  return { next, later, fav, liked, seen: over, orders: viaAddons() ? await orders.followed() : [] };
}

// The right-now Home: what's in progress, your channels, and saved titles split into new episodes and not started.
async function homeNow() {
  const st = store.getState();
  const begun = new Set(Object.values(st.progress).map((p) => p.ref.show || p.ref.id));
  const { next, later, fav } = await library();
  return {
    cont: [...next.filter((n) => !n.wait || n.season).slice(0, 21), ...next.filter((n) => n.wait && !n.season)], later, chans: catalog.byIds('live', [...new Set([...st.fav.live, ...st.recent])].slice(0, 30)),
    fresh: fav.filter((c) => c.fresh > 0).slice(0, 30), saved: fav.filter((c) => !(c.fresh > 0) && !begun.has(c.id)).slice(0, 30)
  };
}

async function home(q) {
  if (q && q.now) return homeNow();
  const st = store.getState();
  const votes = viaAddons() || catalog.facets('vod').votes;
  // With add-ons, these rows are the first movie and show catalogs; the page asks for them itself.
  const pick = (kind) => (viaAddons() ? [] : catalog.list({ kind, sort: votes ? 'hot' : 'new', limit: 24 }).items);
  const { next, later } = await upNext(20);
  return {
    addons: viaAddons(), later, order: store.homeOrder(),
    cont: next, favLive: catalog.byIds('live', st.fav.live.slice(0, 30)), recent: catalog.byIds('live', st.recent.slice(0, 20)),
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

const starters = () => { if (store.load().vodMode === 'addons') addons.installStarters(true).catch(() => {}); };
let chosen = null; // the backup being looked at before restoring
const BACKUPS = [{ name: 'Homestand backup', extensions: ['json'] }];
function restoreBackup(data, what) {
  const done = backup.restore(data, what);
  starters();
  setTimeout(sweepSeen, 3000);
  if (done.playlists) catalog.refresh(false).then(() => catalog.refresh(true));
  catalog.applyArea();
  applyZoom();
  return done;
}

let openCount = 0;
let playing = null; // what subtitles should be looked up for
// One show from one release: copies of the same release line up the same way every episode.
// For the intro heard: the IMDb number when there is one, else the show itself, and the release.
const heardKey = () => { const p = (playing.target && playing.target.pick) || {}; const id = String((playing.what && playing.what.id) || '').split(':')[0] || (playing.ref && playing.ref.show) || ''; return `${id}|${p.group || 'any'}`; };
const shiftKey = () => { const p = (playing.target && playing.target.pick) || {}; return `${String((playing.what && playing.what.id) || '').split(':')[0]}|${p.group || (p.addon ? p.addon + '|' : '') + 'any'}`; };
// This show's theme isn't known yet: learn it from the episodes after this one. A time from online is only a stand-in,
// as it was measured on someone else's copy. Add-on shows only, as a TV provider counts connections.
function listenAhead(duration) {
  const { ref, target, sid } = playing;
  const s = store.load();
  if (s.light || s.skips === false || s.introListen === false || s.introAhead === false || ref.kind !== 'episode' || !ref.show || !target.addon || target.local || !(duration > 300)) return false;
  if (!media.ffmpegPath() && !media.listen) return false;
  const key = heardKey();
  if (heard.theme(key) || heard.others(key, ref.id).length > 1) return false;
  const first = target.pick && target.pick.addon;
  const { type, id } = vod.split(ref.id);
  ahead.start({
    sid, key, ref, minutes: duration / 60, ffmpeg: media.ffmpegPath(), hear: media.listen,
    addons: addons.able('stream', type, id).map((a) => a.id).sort((a, b) => (b === first) - (a === first)),
    episodes: () => vod.episodes(ref.show), name: async () => (await vod.meta(ref.show)).name, offers: (addon, r) => vod.offers({ addon, ref: r }), link: (r) => vod.resolve(r),
    input: (t) => media.inputArgs({ ...t, info: { hls: false } }, false)
  });
  return true;
}
// A title the way subtitle add-ons name it. Playlist titles qualify when the provider gives an IMDb number.
function subtitleId(ref) {
  if (ref.kind === 'live') return null;
  if (vod.mine(ref.id)) return vod.split(ref.id);
  const it = catalog.get(ref.show || ref.id);
  if (!it || !it.imdb) return null;
  if (ref.kind === 'movie') return { type: 'movie', id: it.imdb };
  return ref.s > 0 && ref.e > 0 ? { type: 'series', id: `${it.imdb}:${ref.s}:${ref.e}` } : null;
}

// mpv keeps an episode's sound to itself, so the start of it is read a second time to recognise the intro (heard.js).
// Only from add-ons and files on this PC: a TV provider would count it as another stream.
let ear = null;
let earT;
function stopEar() { clearTimeout(earT); if (ear) ear.kill('SIGKILL'); ear = null; }
function listenAlong(sid, from) {
  stopEar();
  if (!playing || playing.sid !== sid) return;
  const to = heard.tap(sid, from);
  if (!to) return;
  const { target } = playing;
  const p = ear = require('child_process').spawn(media.ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', ...media.inputArgs({ ...target, info: { hls: false } }, false), '-readrate', '3', '-ss', String(from), '-i', target.url,
    '-map', '0:a:0', '-vn', '-sn', '-dn', '-t', String(to.seconds), '-ac', '1', '-ar', String(heard.RATE), '-f', 's16le', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  p.stdout.on('data', (d) => to.write(d));
  p.stdout.on('end', () => to.end());
  p.on('error', () => {});
  p.on('exit', () => { if (ear === p) ear = null; });
}

const KEPT_SUBS = 1e6; // numbers from here up are subtitles saved with a download
const nowPlaying = (sid) => { if (!playing || playing.sid !== sid) throw new Error('Wait until the video has opened.'); return playing; };
const downloadDir = () => store.load().downloadDir || path.join(process.env.HOMESTAND_DATA ? app.getPath('userData') : app.getPath('videos'), 'Homestand');

// One go at opening something. my: which call of 'open' this is for. o: { used, wait } for vod.resolve.
async function openOne(ref, my, o) {
  // Something downloaded plays from this PC, unless a source was picked by hand.
  const kept = !ref.pick && ref.kind !== 'live' ? downloads.forRef(ref) : null;
  if (!kept || kept.missing) await downloads.giveWay();
  const target = kept && !kept.missing ? kept : vod.mine(ref.id) ? await vod.resolve(ref, null, o) : await catalog.resolve(ref);
  target.wait = o.wait;
  if (my !== openCount) throw new Error('superseded'); // looking up a source can take a while; something else was started
  const r = await media.open(ref, target);
  playing = { sid: r.sid, what: subtitleId(ref), target, ref };
  heard.stop();
  ahead.stop();
  // Listening for the intro: episodes only. On a PC ffmpeg does the listening, on a TV Android's player does.
  if (ref.kind === 'episode' && store.load().skips !== false && store.load().introListen !== false && (media.ffmpegPath() || media.listen)) {
    const sid = r.sid;
    heard.start({ sid, key: heardKey(), id: ref.id, ffmpeg: media.ffmpegPath(), tell: (intro) => send('heard', { sid, intro }) });
  }
  if (target.addon) {
    // Add-ons answer with a short clip ("downloading", "limit reached") when the real video isn't available.
    r.notice = r.duration > 0 && r.duration < 150 && !(ref.runtime > 0 && ref.runtime < 5);
    if (!r.notice) { vod.remember(ref.show || ref.id); vod.setPick(ref, target.pick); }
  }
  r.film = !!(film && ref.kind !== 'live' && store.load().mpv !== false && r.video && film.exe());
  // For deciding on subtitles when the file doesn't say what language it's in.
  r.anime = !!(ref.kind !== 'live' && (title(ref.show || ref.id) || {}).anime);
  r.dub = /\bdub(bed)?\b/i.test((target.video && target.video.file) || '');
  if (ref.kind === 'live') store.addRecent(ref.id);
  if (blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
  return r;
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
    if (d.eps) store.setEpCount(id, d.eps.filter((e) => !e.soon && !e.tba).length); // opening a show clears its "new episodes" badge
    d.rate = (store.getState().rate[id] || {}).v || '';
    if (!d.fav && seen.over(id)) d.fav = 'seen';
    d.dubs = !!store.getState().dubs[id];
    d.progress = Object.fromEntries([id, ...(d.eps || []).map((e) => e.id)].filter((k) => pr[k]).map((k) => [k, pr[k]]));
    return d;
  },
  fillers: (id) => fillers(String(id)).catch(() => ({})),
  // The streaming services, what's on one of them, and all it has of one kind.
  services: () => services.all(),
  service: async (id) => {
    const p = await services.page(String(id));
    // From a playlist, only what's in it.
    return viaAddons() ? p : { ...p, rows: p.rows.map((r) => ({ ...r, more: '', items: info.inPlaylist(r.items.map((c, at) => ({ imdb: vod.split(c.id).id, name: c.name, year: +c.year || 0, kind: c.kind, at }))) })).filter((r) => r.items.length > 2) };
  },
  'service:list': (q) => services.list(q),
  schedule: async ({ id }) => schedule.find(await (vod.mine(id) ? vod.show(id) : info.show(id))),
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
    if (kind !== 'live' && seen.over(id) && !store.getState().fav[kind].includes(id)) return 'seen'; // finished: it's there, under Watched
    const on = store.toggleFav(kind, id);
    if (on && vod.mine(id)) { vod.remember(id); vod.episodes(id).then((e) => store.setEpCount(id, e.length)).catch(() => {}); return on; }
    const it = catalog.get(id);
    if (on && it && it.eps) store.setEpCount(id, it.eps.length);
    return on;
  },
  library,
  // Watch orders. orders: cards for a search, or all of them.
  orders: (q) => orders.cards(q == null ? undefined : String(q)),
  order: (id) => orders.get(String(id)),
  'order:set': (q) => orders.set(q),
  'seen:refresh': async () => { const { n, back } = await lookSeen(true); return { n, back: titles(back).map((c) => c.name) }; },
  used: (kind) => store.used(kind),
  rate: ({ id, v }) => { if (vod.mine(id)) vod.remember(id); store.rate(id, v); },
  facets: (kind) => catalog.facets(kind),
  // items: [{ ref, title, sub, logo }] in viewing order
  // Answers whether that finished the title and moved it from the starred ones to Watched.
  watched: async ({ items, on }) => {
    if (on && items[0]) vod.remember(items[0].ref.show || items[0].ref.id);
    for (const x of items) if (on) store.setProgress({ key: x.ref.id, ...x, pos: 1, dur: 1 }); else store.removeProgress(x.ref.id);
    trakt.marked(items.map((x) => x.ref), on, subtitleId);
    const { id, show } = (items[0] || { ref: {} }).ref;
    if (!id) return { moved: false };
    if (!on) { seen.forget(show || id); return { moved: false }; }
    const p = store.getState().progress[id];
    const moved = show ? (await seen.check(show, showList)) === true : seen.mark(id, 'movie', p.ts);
    return { moved, over: seen.over(show || id) };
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
    store.watchedFor(e);
    const P = store.getState().progress;
    const was = !!(P[e.key] && P[e.key].done);
    store.setProgress(e);
    if (P[e.key].done && !was && e.ref.kind !== 'live') {
      const id = e.ref.show || e.ref.id;
      Promise.resolve(e.ref.show ? seen.check(id, showList) : seen.mark(id, 'movie', P[e.key].ts)).then((moved) => { if (moved === true) send('seen', { name: (title(id) || {}).name || e.title }); }).catch(() => {});
    }
  },
  hide: (id) => store.hide(id),
  // An add-on's copy that won't open, or is only a short notice, is followed by up to two others. only: just this one.
  open: async ({ only, ...ref }) => {
    const my = ++openCount;
    const go = !only && vod.mine(ref.id) && store.load().tryNext !== false;
    const tried = [];
    let why = null; // the first thing that went wrong, which is what the viewer hears if nothing works
    for (let q = ref; ; ) {
      const used = {};
      let r = null;
      let e = null;
      try { r = await openOne(q, my, { used, wait: go && tried.length < 2 ? 25000 : 60000 }); } catch (x) { e = x; }
      if (e && (e.message === 'superseded' || my !== openCount)) throw new Error('superseded');
      if (r && !(r.notice && go)) return tried.length ? { ...r, instead: q.copy } : r;
      if (e && (!go || !used.n)) throw why || e;
      why = why || e;
      tried.push(used.n);
      const next = tried.length < 3 ? await vod.another(ref, tried) : null;
      if (my !== openCount) throw new Error('superseded');
      if (!next && !r && tried.length === 1) return openOne({ ...ref, pick: used.n }, my, { wait: 60000 }); // the only one there is: give it all the time it needs
      if (!next) { if (r) return r; throw why || e; }
      send('opening', { copy: { tier: next.tier, bytes: next.bytes } });
      q = { ...ref, pick: next.n, copy: { tier: next.tier, bytes: next.bytes } };
    }
  },

  subtitle: (q) => media.subtitle(q),
  peekAt: (q) => (media.peek ? media.peek(q) : null),
  // ---- movies and shows on a PC, played by mpv (film.js) ----
  'film:open': async ({ sid, ...o }) => {
    const { target, ref } = nowPlaying(sid);
    const web = /^https?:/i.test(target.url);
    const n = await film.open({ ...o, url: target.url, userAgent: target.userAgent, headers: target.headers, web, hdr: store.load().hdr && hdrInUse(), room: store.load().light ? 75 : 150 });
    clearTimeout(earT);
    if (ref.kind === 'episode' && (target.addon || target.local) && !store.load().light) earT = setTimeout(() => listenAlong(sid, o.start || 0), 5000);
    return n;
  },
  'film:do': (what) => film.act(what),
  'film:place': (where) => film.place(where),
  'film:close': () => { stopEar(); film.close(); },
  'window:do': ([what, edge]) => film.buttons(what, edge),

  'subs:find': async (sid) => {
    if (!playing || playing.sid !== sid) return { list: [] };
    if (!playing.target.local) return vod.findSubs(playing.what, playing.target);
    // The ones saved with a download come first, and are all there is without a connection.
    const own = downloads.subsOf(playing.target.id).map((s) => ({ n: KEPT_SUBS + s.n, lang: s.lang, title: s.title, from: 'Downloaded' }));
    const online = await Promise.race([vod.findSubs(playing.what, playing.target).catch(() => ({ list: [] })), new Promise((ok) => setTimeout(ok, own.length ? 1500 : 6000, { list: [] }))]);
    return { more: online.more, list: [...own, ...online.list] };
  },
  'subs:load': (n) => (n >= KEPT_SUBS ? downloads.loadSub(playing && playing.target.id, n - KEPT_SUBS) : vod.loadSubs(n)),
  // { sid, chapters, duration } -> { intro, recap, outro }, each { s, e } in seconds when known
  skips: async ({ sid, chapters, duration, quiet }) => {
    if (!playing || playing.sid !== sid) return {};
    const outro = skips.fromChapters(chapters, duration).outro;
    if (store.load().skips === false) return outro ? { outro } : {}; // still used for when to offer the next episode
    const online = store.load().skipLookup !== false;
    const [found, ani] = await Promise.all([skips.find({ what: playing.what, chapters, duration, online }), online ? animeParts(playing, duration) : {}]);
    if (!playing || playing.sid !== sid) return {};
    const parts = skips.merged(skips.fromChapters(chapters, duration), found, ani);
    if (chapters && chapters.length && parts.intro && skips.fromChapters(chapters, duration).intro) return parts; // the file's own chapters are already right for it
    const by = (store.getState().introShift || {})[shiftKey()] || 0;
    const ear = heard.known(sid); // recognised by its sound: right for this very file
    return { ...skips.shifted(parts, by), shift: by, ...(ear ? { intro: ear, heard: true } : {}), ...(!ear && !quiet && listenAhead(duration) ? { ahead: true } : {}) };
  },
  // ok: whether the player has enough in hand to share the connection
  'skips:ahead': ({ sid, ok }) => ahead.go(sid, !!ok),
  // The viewer pressed Skip intro this many seconds before it was due: their copy runs that much earlier. Kept for the show and release.
  'skips:learn': ({ sid, shift }) => {
    if (!playing || playing.sid !== sid || !(Math.abs(shift) <= 120) || !/^tt\d+/.test(shiftKey())) return;
    const st = store.getState();
    st.introShift = { ...(st.introShift || {}), [shiftKey()]: Math.round(shift * 10) / 10 };
    store.saveState();
  },
  close: async () => {
    if (film) { stopEar(); film.close(); }
    heard.stop();
    ahead.stop();
    openCount++;
    trakt.stopped();
    playing = null;
    if (blocker !== null && !media.tileCount()) { powerSaveBlocker.stop(blocker); blocker = null; }
    await media.close();
  },
  // ---- the stream's link, and downloads ----
  'stream:copy': (sid) => {
    const { target } = nowPlaying(sid);
    if (target.local) throw new Error('This is playing from your PC, so it has no link.');
    if (target.pick && servers.all().some((s) => s.id === target.pick.addon)) throw new Error('This is from your own server, and its link only works signed in.');
    clipboard.writeText(target.url);
  },
  downloads: () => { const seen = store.getState().progress; return downloads.all().map((x) => ({ ...x, seen: seen[x.ref.id] && { pos: seen[x.ref.id].pos, dur: seen[x.ref.id].dur, done: !!seen[x.ref.id].done } })); },
  'download:add': async ({ sid, ref, meta, subs }) => {
    const { target } = nowPlaying(sid);
    if (ref.kind === 'live') throw new Error("Live channels can't be downloaded.");
    if (target.local) throw new Error('This is already downloaded.');
    const s = media.castable(sid);
    const menu = s && s.menu;
    // A menu of qualities: the best ordinary picture up to 1080p, with its sound.
    let from = target;
    if (menu) { const v = menu.variants.find((x) => !x.hdr && x.w < 2200) || menu.variants[0]; from = { ...target, parts: [v.url, menu.audio[0] && menu.audio[0].url].filter(Boolean) }; }
    const listed = vod.offeredNow();
    const cues = (await Promise.all(subs.filter((n) => n < KEPT_SUBS).map((n) => vod.loadSubs(n).then((c) => ({ ...listed[n], cues: c }), () => null)))).filter(Boolean);
    return downloads.add(ref, meta, from, { hls: !!menu || !!(s && s.info.hls), cues, duration: s ? s.info.duration : 0 });
  },
  'download:do': ({ id, what }) => downloads.act(String(id), what),
  'download:folder': async ({ id, choose } = {}) => {
    if (id) { const p = downloads.pathOf(String(id)); if (p && fs.existsSync(p)) shell.showItemInFolder(p); return downloadDir(); }
    if (choose) {
      const r = await dialog.showOpenDialog(win, { title: 'Folder for downloads', defaultPath: downloadDir(), properties: ['openDirectory', 'createDirectory'] });
      if (!r.canceled) store.save({ downloadDir: r.filePaths[0] });
    }
    return downloadDir();
  },
  // ---- playing on another device ----
  'cast:look': () => cast.look((list, looking) => send('cast', { list, looking })),
  'cast:connect': (id) => cast.connect(String(id), (s) => send('cast', s)),
  'cast:play': (q) => { nowPlaying(q.sid); return cast.play(q, media, (s) => send('cast', s)); },
  'cast:do': (q) => cast.act(q.do),
  'cast:end': () => cast.end(),
  'window:small': (o) => smallWindow(o),
  // Multiview: each tile is its own stream. The single player is closed while it's on.
  'multi:open': async (ref) => {
    const target = vod.mine(ref.id) ? await vod.resolve(ref) : await catalog.resolve(ref);
    if (target.pick) vod.setPick(ref, target.pick); // remembered, so it can be found again after the app restarts
    openCount++;
    if (playing) { trakt.stopped(); playing = null; }
    const r = await media.openTile(ref, target);
    if (blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
    return r;
  },
  'multi:close': (sid) => media.closeTile(String(sid)),
  // Picture in picture: one tile beside the main player, which carries on.
  'pip:open': async (ref) => {
    const target = vod.mine(ref.id) ? await vod.resolve(ref) : await catalog.resolve(ref);
    if (target.pick) vod.setPick(ref, target.pick);
    const r = await media.openTile(ref, target, true);
    if (blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
    return r;
  },
  'pip:close': async (sid) => {
    await media.closeTile(String(sid));
    if (blocker !== null && !playing && !media.tileCount()) { powerSaveBlocker.stop(blocker); blocker = null; }
  },
  'multi:end': async () => {
    await media.closeTiles();
    if (blocker !== null && !playing) { powerSaveBlocker.stop(blocker); blocker = null; }
  },
  // How many streams the provider allows at once, when its server says (the smallest, with several playlists).
  'multi:limit': () => {
    const max = Object.values(catalog.status().accounts || {}).map((a) => a.account && a.account.max).filter((n) => n > 0);
    return max.length ? Math.min(...max) : null;
  },
  sports: async (ymd) => sports.day(ymd, store.load().leagues),
  // Looks for game channels added since the list was last loaded. Says whether there's anything new.
  'sports:fresh': async () => { const changed = catalog.liveAge() > catalog.LIVE_STALE && await Promise.race([catalog.freshen(), new Promise((ok) => setTimeout(ok, 45e3, false))]); return { changed, at: catalog.liveAt() }; },
  'sports:networks': () => { const s = store.load(); return sports.networks([...s.leagues, ...s.sportsExtra]); },
  'sports:channels': (g) => sports.channelsFor(g),
  'sports:teams': (id) => sports.teams(String(id)),
  'settings:save': (p) => {
    const { sources, addons: _a, vodMode, trakt: _t, trakts: _ts, profiles: _p, profile: _w, servers: _s, ...rest } = p; // these have their own calls below
    store.save(rest);
    if (rest.zoom) applyZoom();
    if (rest.fetchInfo) catalog.refreshFacts();
    if (rest.guideBackup) catalog.refreshGuide(false); else if (rest.guideBackup === false) catalog.dropBackup();
    return boot();
  },
  // Profiles. use: true when someone else's turn began, and the page should start afresh.
  'profile:add': (name) => { profiles.add(name); return boot(); },
  'profile:rename': (q) => { profiles.rename(q); return boot(); },
  'profile:remove': (id) => { profiles.remove(String(id)); return boot(); },
  'profile:use': async (id) => { if (id !== store.who()) { cast.end(); await handlers.close(); } const other = await profiles.use(String(id)); if (other) setTimeout(sweepSeen, 5000); return other; },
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
    if (process.env.HOMESTAND_SLIM) catalog.refresh(false).then(() => catalog.refresh(false)); // read or drop the playlist's own movies
    else if (mode === 'playlist') catalog.refreshFacts();
    return { ...boot(), note };
  },
  'vod:catalogs': () => vod.catalogs(),
  'vod:browse': (q) => vod.browse(q),
  'vod:search': (q) => vod.search(String(q)),
  people: ({ name, id }) => worksOf(String(name).slice(0, 100), String(id)),
  'vod:suggest': (q) => (viaAddons() ? suggest.suggest(String(q)) : []),
  dubs: ({ id, on }) => { const st = store.getState(); if (on) st.dubs[id] = Date.now(); else delete st.dubs[id]; store.saveState(); return !!on; }, // dub markers, chosen for each anime
  dubbed: ({ ref, at }) => require('./dubbed').look(vod, ref, at),
  'vod:streamers': (ref) => vod.streamers(ref),
  'vod:streams': (q) => vod.ranked(q),
  'vod:lighter': ({ sid, down }) => (playing && playing.sid === sid && playing.target.addon ? vod.lighter(playing.ref, playing.target, down) : null),
  'vod:because': () => (viaAddons() ? vod.because() : null),
  'vod:trailer': async (id) => (await trailersOf(id)).map((v) => media.trailer(v)),
  // For trailers that start by themselves: the ids to try, and the page that plays the first.
  'vod:trailer:auto': async ({ kind, id }) => {
    const ids = await trailersOf(id, kind);
    return { ids, zoom: await dubs.zooms(ids), url: ids.length ? media.trailer(ids[0], true) : '' };
  },
  'vod:trailer:web': async (id) => { const [v] = await trailersOf(id); if (v) shell.openExternal(`https://www.youtube.com/watch?v=${v}`); },
  'vod:web': (n) => { const u = vod.webLink(n); if (u) shell.openExternal(u); },
  // Their own Jellyfin or Plex server.
  'server:start': (q) => servers.start(q),
  'server:wait': async () => serverAdded(await servers.wait()),
  'server:password': async (q) => serverAdded(await servers.password(q)),
  'server:cancel': () => servers.cancel(),
  'server:remove': (id) => { servers.remove(String(id)); return boot(); },
  'addon:add': async (link) => { const name = await addons.install(link); return { ...boot(), name }; },
  'addon:remove': (id) => { addons.remove(id); return boot(); },
  'addon:move': ({ id, by }) => { addons.move(id, by); return boot(); },
  'addon:configure': (id) => { const u = addons.configureUrl(id); if (u) shell.openExternal(u); },
  'import:start': () => importer.start(),
  'import:open': () => { if (importer.signInLink()) shell.openExternal(importer.signInLink()); },
  'import:wait': (code) => importer.wait(code),
  'import:run': async (what) => { const r = await importer.run(what, (p) => send('import', p)); setTimeout(sweepSeen, 1000); return { ...boot(), done: r }; },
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
  // Straight from one device to another, with a code (transfer.js).
  'transfer:wait': () => transfer.start({ restore: restoreBackup, tell: (m) => send('transfer', m) }),
  'transfer:stop': () => transfer.stop(),
  'transfer:send': (what) => transfer.send(what || {}),
  refresh: () => { catalog.refresh(true); },
  fullscreen: (on) => { win.setFullScreen(on === undefined ? !win.isFullScreen() : !!on); },
  pickFfmpeg: async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Folder containing ffmpeg.exe', properties: ['openDirectory'] });
    if (!r.canceled) store.save({ ffmpegDir: r.filePaths[0] });
    return boot();
  }
};
// An extra that's only in builds for my own PC.
try { handlers.pick = require('./mine').pick; } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
// Installed copies of the public Windows app update themselves. My own build has extras a public one would take away.
if (process.platform === 'win32' && app.isPackaged && !handlers.pick) {
  const update = require('./update');
  handlers['update:news'] = (again) => update.news(again);
  handlers['update:get'] = () => update.get();
  handlers['update:install'] = () => update.install(() => app.quit());
  app.whenReady().then(() => update.start({ version: app.getVersion(), dir: store.file('update'), tell: (d) => send('update', d), test: require('../../package.json').updateFrom }));
}

const applyZoom = () => { if (win && !win.isDestroyed()) win.webContents.setZoomFactor(small ? 1 : Math.min(2, Math.max(0.5, +store.load().zoom || 1))); };

// The whole window shrinks into a corner and stays above every other program, so all the player does carries on in it.
let small = null; // how the window was before
async function smallWindow(o) {
  if (!win || !!o === !!small) return;
  if (o) {
    const was = small = { full: win.isFullScreen(), max: win.isMaximized() };
    if (was.full) await new Promise((ok) => { win.once('leave-full-screen', () => setTimeout(ok, 60)); setTimeout(ok, 1500); win.setFullScreen(false); });
    if (win.isMaximized()) { was.max = true; win.unmaximize(); }
    if (small !== was) return;
    was.bounds = win.getBounds();
    const shape = Math.min(2.6, Math.max(0.6, +o.w || 16 / 9));
    win.setMinimumSize(256, 144);
    win.setMaximizable(false);
    win.setFullScreenable(false);
    const kept = store.load().smallBox;
    const area = screen.getDisplayMatching(kept || was.bounds).workArea;
    const width = Math.min(area.width, kept ? kept.width : 480);
    const height = Math.round(width / shape);
    const x = kept ? kept.x : area.x + area.width - width - 24;
    const y = kept ? kept.y + kept.height - height : area.y + area.height - height - 24;
    win.setBounds({ width, height, x: Math.max(area.x, Math.min(x, area.x + area.width - width)), y: Math.max(area.y, Math.min(y, area.y + area.height - height)) });
    was.width = width;
    win.setAspectRatio(shape);
    win.setAlwaysOnTop(true, 'screen-saver'); // above full-screen programs too
    film?.keepShape(shape);
    applyZoom();
    return;
  }
  const was = small;
  const box = win.getBounds();
  if (Math.abs(box.width - was.width) < 9) box.width = was.width; // keeping the shape shaves off a pixel or two, which would add up
  store.save({ smallBox: box });
  small = null;
  win.setAlwaysOnTop(false);
  win.setAspectRatio(0);
  film?.keepShape(0);
  win.setMaximizable(true);
  win.setFullScreenable(true);
  if (was.bounds) win.setBounds(was.bounds);
  win.setMinimumSize(900, 600);
  applyZoom();
  if (was.max) win.maximize();
  if (was.full) win.setFullScreen(true);
}

// Minimize, maximize and close only show while the pointer is along the top of the window.
const buttons = (shown) => ({ color: '#00000000', symbolColor: shown ? '#d7dae0' : '#00000000', height: 40 });
function createWindow() {
  const web = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false };
  // On a PC the page is a part of its own that can move to another window: over a film, see film.js.
  win = new (film ? BaseWindow : BrowserWindow)({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: '#0a0b0d', title: 'Homestand',
    ...(process.env.HOMESTAND_HIDDEN ? { show: false, x: -5000, y: 0 } : {}), // off-screen for tests
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden', titleBarOverlay: buttons(false),
    ...(film ? {} : { webPreferences: web })
  });
  if (film) {
    const page = new WebContentsView({ webPreferences: web });
    page.setBackgroundColor('#0a0b0d');
    win.setContentView(page);
    win.webContents = page.webContents;
    film.setup({ win, page, tell: (d) => { if (d.end === 'blind') store.save({ mpv: false }); send('film', d); } });
    // The page gets to save where a film was before it goes.
    let gone = false;
    win.on('close', (e) => {
      if (gone || (small && !quitting)) return;
      e.preventDefault();
      gone = true;
      const end = () => { if (win && !win.isDestroyed()) win.destroy(); };
      page.webContents.once('destroyed', end);
      setTimeout(end, 1500);
      page.webContents.close({ waitForBeforeUnload: true });
    });
  }
  if (process.env.HOMESTAND_HIDDEN) { win.setPosition(-5000, 0); win.showInactive(); }
  if (!film) win.setMenuBarVisibility(false);
  win.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (url !== win.webContents.getURL()) e.preventDefault(); }); // reloading itself is fine
  win.webContents.on('did-finish-load', applyZoom);
  // Closing the small window pauses and brings the full one back, rather than ending the app.
  win.on('close', (e) => { if (small && !quitting) { e.preventDefault(); send('window:small', { close: true }); } });
  win.on('focus', () => { trakt.look(); });
  win.on('minimize', () => send('minimized', true));
  win.on('enter-full-screen', () => send('fullscreen', true));
  win.on('leave-full-screen', () => send('fullscreen', false));
  win.on('closed', () => { win = null; if (film) { stopEar(); film.close(); } media.stopNow(); });
}

// In full screen, Windows can show the video directly and drop the page on top of it, so the controls
// vanish while still being clickable. Without video overlays that can't happen.
app.commandLine.appendSwitch('disable-direct-composition-video-overlays');
// With screens of different speeds (say 240 Hz beside 60 Hz), Windows at times takes only about 85 pictures a second from the
// window, unevenly: films lose one picture in ten and 60 fps one in four. Without direct composition all of them arrive.
// HDR output needs it, so a screen in HDR keeps it. The screens can't be asked before the app is ready, so what they were is kept in a file.
const screensFile = () => path.join(app.getPath('userData'), 'screens.json');
const wasMixed = () => { try { return !!JSON.parse(fs.readFileSync(screensFile(), 'utf8')).mixed; } catch { return false; } };
const mixedAtStart = wasMixed();
if (mixedAtStart) app.commandLine.appendSwitch('disable-direct-composition');
// Whether HDR output is on and Windows has a screen in HDR. If that can't be told, yes.
function hdrInUse() {
  if (!store.load().hdr) return false;
  try {
    const out = require('child_process').execFileSync('reg.exe', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers\\MonitorDataStore', '/s', '/v', 'HDREnabled'], { windowsHide: true, timeout: 3000, encoding: 'utf8' });
    return !/HDREnabled/.test(out) || /HDREnabled\s+REG_DWORD\s+0x0*[1-9a-f]/i.test(out);
  } catch { return true; }
}
// True if the app has to start again for this, which it does before there's a window.
function screensChanged() {
  if (process.platform !== 'win32') return false; // the TV app runs this file too
  const hz = screen.getAllDisplays().map((d) => d.displayFrequency).filter((n) => n > 1);
  const mixed = hz.length > 1 && Math.max(...hz) - Math.min(...hz) > 5 && !hdrInUse();
  if (mixed === mixedAtStart) return false;
  try { fs.writeFileSync(screensFile(), JSON.stringify({ mixed })); } catch { return false; }
  return wasMixed() === mixed;
}
// Room to keep more of a film around the current moment, so skipping back and forth needs no new connection.
app.commandLine.appendSwitch('mse-video-buffer-size-limit-mb', String(media.ROOM || 300));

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
    const near = inside && p.y - b.y < (film && film.over ? 84 : 44) && (!win.isFullScreen() || !!(film && film.over));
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
    if (screensChanged()) { app.relaunch(); app.exit(0); return; }
    if (process.platform === 'win32') { // the TV app runs this file too
      media.setAcross(() => { const d = win && !win.isDestroyed() && screen.getDisplayMatching(win.getBounds()); return d ? Math.round(Math.max(d.size.width, d.size.height) * d.scaleFactor) : 0; });
    }
    // First, so what was watched elsewhere is there by the time the window is. Finished titles are looked for a little later.
    const began = Date.now();
    trakt.begin((d) => { send('trakt', d); if (d.synced && Date.now() - began > 20000) sweepSeen(); });
    let newsT;
    vod.quietly(media.calm);
    vod.onPick(trakt.picked);
    orders.onSet(trakt.picked);
    orders.onNews(() => send('trakt', { lists: true }));
    vod.onNews(() => { clearTimeout(newsT); newsT = setTimeout(() => send('trakt', { lists: true }), 1500); }); // a show's episodes changed since last time
    await media.start();
    media.setSubs((d) => send('subs', d));
    heard.setFile(store.file('heard.json'));
    if (media.setRewind) { rewind.setFolder(store.file('live')); media.setRewind((d) => send('rewind', d)); }
    if (media.setTap) media.setTap((sid, from) => heard.tap(sid, from));
    for (const [name, fn] of Object.entries(handlers)) {
      ipcMain.handle(name, async (_e, arg) => {
        try { return await fn(arg); } catch (e) { return { __error: e.message || String(e) }; }
      });
    }
    vod.tidy();
    if (media.castPlan) downloads.start({ // not on the TV, which has a player of its own in place of media.js
      file: store.file('downloads.json'), subs: store.file('downloads'), dir: downloadDir, ffmpeg: media.ffmpegPath, redact: (t) => require('./playlist').redact(t),
      again: (it) => (vod.mine(it.ref.id) ? vod.resolve(it.ref, it.pick) : catalog.resolve(it.ref)),
      busy: () => !!(playing && !playing.target.addon && !playing.target.local) || media.tileCount() > 0,
      tell: (l) => send('downloads', l)
    });
    createWindow();
    watchCursor();
    catalog.init(() => send('status', { status: catalog.status(), counts: catalog.counts() }), media.calm);
    setInterval(() => { if (store.load().sources.length) catalog.refresh(false); backup.autoSave(); }, 30 * 60e3);
    setTimeout(backup.autoSave, 20e3);
    setTimeout(starters, 8000).unref?.();
    setTimeout(sweepSeen, 20000); // once the playlist has loaded
    setInterval(sweepSeen, 3600e3).unref?.();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { quitting = true; downloads.stop(); cast.end(); trakt.stopped(); media.stopNow(); if (media.setRewind) rewind.clear(); store.saveState(true); backup.autoSave(); });
}
module.exports = { restoreBackup }; // the TV build brings its own way of choosing a file
