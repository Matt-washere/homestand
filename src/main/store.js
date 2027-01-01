'use strict';
// Settings + watch state. Playlist logins and add-on links are encrypted with Windows DPAPI (safeStorage).
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULTS = {
  sources: [],
  addons: [],            // [{ id, url, manifest }]
  starters: false,       // whether Cinemeta and OpenSubtitles were put in (addons.js)
  servers: [],           // their own Jellyfin and Plex servers (servers.js)
  vodMode: '',           // where movies and shows come from: 'playlist' or 'addons'; empty until chosen
  fetchInfo: true,       // look up descriptions/artwork when the playlist has none
  surround: false,       // keep 5.1 instead of mixing to stereo
  autoNext: true,
  moveSeen: true,        // a finished movie or show leaves the starred ones for Watched (seen.js)
  hdr: false,            // send real HDR to a monitor that's in HDR mode
  subLang: '',
  subLang2: '',          // used when the first language isn't available
  subOnly: false,        // list only those two languages
  subWhen: '',           // when they come on by themselves: always (empty), 'foreign' for sound in another language, or 'off'
  subSize: 100, subLine: -3, subColor: '#ffffff', subBack: '#000000a6', subOutline: '', subBold: true,
  zoom: 1,
  light: false,          // PC: 'Lower usage', for modest computers: less video kept in memory, and artwork that stays still
  blurNew: false,        // blur pictures of episodes not watched yet
  pauseMin: false,       // pause when the window is minimized
  autoTrailer: '',       // play trailers while browsing: off (empty), 'muted' or 'sound'
  trailerDub: true,      // anime: a dubbed trailer first, when there is one
  trailerVol: 30,        // how loud those are, in percent
  matchRate: true,       // TV: switch the screen's refresh rate to suit a film
  homeRows: { sports: 'auto', live: 'auto', vod: 'auto' }, // auto, show or hide
  ffmpegDir: '',
  downloadDir: '',       // empty is the Homestand folder in Videos
  smallBox: null,        // where the small always-on-top window was last
  backupDir: '',         // folder for automatic daily backups; empty is off
  backupLinks: true,     // put playlist logins and add-on links in backups
  guideBackup: true,     // fill holes in the provider's TV guide from a free US one
  skips: true,           // the Skip intro, recap and ending buttons
  skipLookup: true,      // ask IntroDB where an episode's intro and recap are
  fillers: true,         // anime: say which episodes are filler or a recap (anime.js)
  mpv: true,             // PC: movies and shows are played by mpv (film.js), not by the page
  night: false,          // night sound: quiet parts louder, loud parts quieter
  updates: true,         // look for new versions by itself, and offer them
  liveRewind: true,      // PC: keep the last half hour of a live channel on disk, to pause and rewind it (rewind.js)
  sourceOrder: 'best',   // how an add-on's sources are listed: 'best' picture first, 'easy' to play first (rank.js), or 'addon', its own order
  srcSetup: {},          // which of an add-on's sources are listed and how they look (renderer/looks.js); empty: as the add-on sends them
  sharePicks: null,      // keep the source last played for each title on a private Trakt list: true, false, or null: only if there is one
  peeks: true,           // PC: small pictures over the position bar
  tryNext: true,         // an add-on's source that won't open: go on to another one by itself
  profiles: [],          // the people who watch here, once there's more than one: [{ id, name, color }] (profiles.js)
  profile: 'main',       // whose turn it is
  askWho: true,          // ask that as the app opens
  smooth: true,          // TV: carry on with a lighter copy when the one playing stutters
  introListen: true,     // recognise intros by their sound (heard.js)
  introAhead: true,      // learn a new show's intro from its next episodes, in the background (ahead.js)
  area: { show: 'all', place: '' }, // which channels to list: everything, US only, or a cable lineup
  nav: ['home', 'sports', 'guide', 'vod', 'search'], // sidebar order
  navHidden: [],
  view: {},              // TV: how the channels are listed: { gsort, guide } (order and group)
  opens: '',             // TV: the page it opens on: 'guide', 'vod', 'sports' or 'mylist'; empty is Movies & TV once that's set up, else Live TV
  teams: [],             // favorite teams: [{ key, name, logo }]
  leagues: ['nfl', 'ncaaf', 'nba', 'ncaam', 'mlb', 'nhl', 'epl', 'mls', 'ucl', 'ufc', 'f1'],
  sportsExtra: ['redzone', 'golf', 'tennis'] // channels on the Sports page that don't follow from a league
};
const SECRET = ['sources', 'addons', 'trakt', 'trakts', 'servers']; // settings that can hold logins or account keys
const file = (n) => path.join(app.getPath('userData'), n);
let settings = null;
let state = null;
let stateTimer = null;
let lastTs = 0;

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}
// Write to a temp file first so a crash mid-write can't corrupt what was there.
function writeJson(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p + '.tmp', JSON.stringify(data));
  fs.renameSync(p + '.tmp', p);
}

function load() {
  if (settings) return settings;
  const raw = readJson(file('settings.json')) || {};
  settings = { ...DEFAULTS, ...raw };
  for (const k of SECRET) if (typeof raw[k] === 'string') {
    try { settings[k] = JSON.parse(safeStorage.decryptString(Buffer.from(raw[k], 'base64'))); }
    catch { settings[k] = /^trakt/.test(k) ? {} : []; } // these two aren't lists, and the window can't open if they are
  }
  // Subtitles used to be large and bold on a shaded box. Anything the viewer changed stays as it was.
  if (!settings.subLook && process.platform !== 'android') {
    for (const [k, was, is] of [['subSize', 100, 75], ['subBack', '#000000a6', 'transparent'], ['subOutline', '', '#000000'], ['subBold', true, false]]) if (settings[k] === was) settings[k] = is;
    settings.subLook = 2;
  }
  return settings;
}

function save(patch) {
  settings = { ...load(), ...patch };
  for (const s of settings.sources) if (!s.id) s.id = crypto.randomBytes(4).toString('hex');
  const out = { ...settings };
  if (safeStorage.isEncryptionAvailable()) {
    for (const k of SECRET) out[k] = safeStorage.encryptString(JSON.stringify(settings[k] ?? null)).toString('base64');
  }
  writeJson(file('settings.json'), out);
  return settings;
}

// The first profile's file has the name it always had.
const who = () => load().profile || 'main';
const stateFile = (id) => file(id === 'main' ? 'state.json' : `state-${id}.json`);
const readState = (id) => ({ fav: { live: [], movie: [], series: [] }, progress: {}, recent: [], hidden: {}, epCount: {}, titles: {}, picks: {}, use: {}, rate: {}, seen: {}, kept: {}, looked: {}, back: {}, dubs: {}, ...(readJson(stateFile(id)) || {}) });
// After waiting for anything, compare with what this gave before: it's another object once someone else is watching.
function getState() {
  if (!state) state = readState(who());
  return state;
}
const stateOf = (id) => (id === who() ? getState() : readState(id));
const putState = (id, st) => { if (id === who()) saveState(true); else writeJson(stateFile(id), st); };
// Someone else's turn. Their Trakt sign-in comes along; one who has none keeps the Trakt app's codes, to connect with.
function switchTo(id) {
  saveState(true);
  const s = load();
  const trakts = { ...s.trakts, [who()]: { trakt: s.trakt, sharePicks: s.sharePicks } };
  const t = trakts[id] || {};
  delete trakts[id];
  const { id: app, secret } = s.trakt || {};
  save({ profile: id, trakts, trakt: t.trakt || (app ? { id: app, secret } : {}), sharePicks: t.sharePicks ?? null });
  state = null;
  lastPart = null;
}
function saveState(now) {
  clearTimeout(stateTimer);
  if (now) { if (state) writeJson(stateFile(who()), state); return; }
  stateTimer = setTimeout(() => { if (state) writeJson(stateFile(who()), state); }, 800);
}

function toggleFav(kind, id) {
  const list = getState().fav[kind];
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1); else list.unshift(id);
  saveState();
  return i < 0;
}

const MOST = 15000; // remembered titles and episodes; room for an imported history
// entry: { key, ref, title, sub, logo, pos, dur }
function setProgress(entry) {
  const p = getState().progress;
  lastTs = Math.max(Date.now(), lastTs + 1); // keeps a whole season marked at once in order
  p[entry.key] = { ...entry, ts: lastTs, done: entry.dur > 0 && entry.pos / entry.dur > 0.94 };
  const keys = Object.keys(p);
  if (keys.length > MOST) {
    keys.sort((a, b) => p[a].ts - p[b].ts).slice(0, keys.length - MOST).forEach((k) => delete p[k]);
  }
  saveState();
}
// How long each title was really watched, by month: a few hundred bytes a month. For looking back on the year.
let lastPart = null; // { key, pos, at }
function watchedFor({ key, ref, pos }) {
  const now = Date.now();
  const was = lastPart;
  lastPart = { key, pos, at: now };
  if (!was || was.key !== key || ref.kind === 'live') return;
  const s = Math.min(pos - was.pos, (now - was.at) / 1000 * 2); // a skip forward isn't watching; twice the time allows for a faster speed
  if (!(s > 0) || pos - was.pos > (now - was.at) / 1000 * 2 + 5) return;
  const t = getState().time || (getState().time = {});
  const m = new Date(now).toISOString().slice(0, 7);
  const id = ref.show || ref.id;
  (t[m] || (t[m] = {}))[id] = Math.round((t[m][id] || 0) + s);
}
// Adds imported titles. Anything watched here more recently is left as it is.
function merge(entries, { library, likes }) {
  const st = getState();
  const n = { saved: 0, watched: 0, liked: 0 };
  for (const e of entries) {
    const kind = e.card.kind;
    let used = false;
    if (library) {
      if (e.saved && !st.fav[kind].includes(e.id)) { st.fav[kind].unshift(e.id); n.saved++; }
      used = e.saved;
      for (const p of e.progress) {
        const old = st.progress[p.ref.id];
        if (old && old.ts >= p.ts) continue;
        st.progress[p.ref.id] = { key: p.ref.id, ...p };
        n.watched++;
        used = true;
      }
      if (e.hide && e.progress.length) st.hidden[e.id] = Math.max(st.hidden[e.id] || 0, e.at);
      if (e.eps) st.epCount[e.id] = e.eps;
    }
    if (likes && e.rate && !st.rate[e.id]) { st.rate[e.id] = { v: e.rate, ts: e.at }; n.liked++; used = true; }
    if (used) { const { fav, ...card } = e.card; st.titles[e.id] = card; }
  }
  saveState(true);
  return n;
}
function removeProgress(key) { delete getState().progress[key]; saveState(); }
// Take a title off "Continue watching" without forgetting what was watched. It returns once played again.
function hide(id) { getState().hidden[id] = Date.now(); saveState(); }
function setEpCount(id, n) { if (getState().epCount[id] !== n) { getState().epCount[id] = n; saveState(); } }

// What the viewer spends time on, so Home can lead with it. Each use counts for half as much two weeks later.
const KINDS_USED = ['vod', 'live', 'sports'];
const HALF_LIFE = 14 * 86400e3;
function level(k) { const u = getState().use[k]; return u ? u.n * Math.pow(0.5, (Date.now() - u.ts) / HALF_LIFE) : 0; }
function used(k) {
  if (!KINDS_USED.includes(k)) return;
  const u = getState().use;
  u[k] = { n: level(k) + 1, ts: Date.now() };
  u.count = (u.count || 0) + 1;
  saveState();
}
// Sections for Home, favourites first. Until there's enough to go on everything shows; after that,
// sections that never get used drop out. The viewer's own choice in Settings always wins.
function homeOrder() {
  const { use } = getState();
  const learning = (use.count || 0) < 10;
  const want = load().homeRows || {};
  return KINDS_USED.map((k) => ({ k, n: level(k) })).sort((a, b) => b.n - a.n)
    .filter(({ k, n }) => want[k] === 'show' || (want[k] !== 'hide' && (learning || n > 0.3))).map(({ k }) => k);
}
// v: 'like', 'love' or '' to clear
function rate(id, v) {
  const r = getState().rate;
  if (v === 'like' || v === 'love') r[id] = { v, ts: Date.now() }; else delete r[id];
  saveState();
}

function addRecent(id) {
  const s = getState();
  s.recent = [id, ...s.recent.filter((x) => x !== id)].slice(0, 30);
  saveState();
}

module.exports = { DEFAULTS, load, save, who, stateFile, stateOf, putState, switchTo, getState, saveState, toggleFav, setProgress, watchedFor, removeProgress, hide, setEpCount, addRecent, used, homeOrder, rate, merge, file };
