'use strict';
// Saves what can't be downloaded again (Library, history, likes, settings, and optionally logins) to one
// file, and reads it back. Restoring adds to what's here: the newest record of each title wins, so it's
// safe to repeat and safe on a device that's already in use.
const { app } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('./store');
const addons = require('./addons');
const profiles = require('./profiles');
const sports = require('./sports');
const { isWeb, str, list } = addons;

const KEEP = 14; // automatic copies kept per computer
// Logins have their own choice; the rest only makes sense on the device it was set on.
const NOT_PREFS = ['view', 'sources', 'addons', 'starters', 'trakt', 'trakts', 'profiles', 'profile', 'servers', 'ffmpegDir', 'hdr', 'backupDir', 'backupLinks', 'guideBackup', 'downloadDir', 'smallBox'];
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const pairs = (v) => Object.entries(obj(v)).filter(([k]) => k !== '__proto__');
const num = (v) => (Number.isFinite(+v) ? +v : 0);
const when = (v) => Math.min(num(v), Date.now());

// Titles are named after the playlist they came from, and that name is random for each setup. A mark lets
// the same playlist or add-on be recognised on another device without writing its link in the file.
const mark = (...parts) => crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 24);
const sourceMark = (s) => (s.type === 'xtream' ? mark(s.host, s.username, s.password) : mark(...list(s.urls).map((u) => u.url)));
const marks = () => Object.fromEntries([...store.load().sources.map((s) => [s.id, sourceMark(s)]), ...store.load().addons.map((a) => [a.id, mark(a.url)])]);

function count(st) {
  const done = Object.values(obj(st.progress)).filter((p) => p && p.done).length;
  return { saved: list(obj(st.fav).movie).length + list(obj(st.fav).series).length, channels: list(obj(st.fav).live).length, watched: done, started: Object.keys(obj(st.progress)).length - done, liked: Object.keys(obj(st.rate)).length };
}

// "state" is the first profile's, which is all that versions without profiles know of. The others follow.
function make(links) {
  const s = store.load();
  const more = profiles.all().length > 1 ? { profiles: profiles.all().map((p) => ({ ...p, ...(p.id === 'main' ? {} : { state: store.stateOf(p.id) }) })) } : {};
  const prefs = Object.fromEntries(Object.keys(store.DEFAULTS).filter((k) => !NOT_PREFS.includes(k)).map((k) => [k, s[k]]));
  return { app: 'homestand', backup: 1, made: new Date().toISOString(), device: process.platform, marks: marks(), state: store.stateOf('main'), ...more, prefs, ...(links ? { links: { sources: s.sources, addons: s.addons } } : {}) };
}
const day = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fileName = () => `Homestand backup ${day()}.json`;
function write(file, text) {
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
}
const save = (file) => write(file, JSON.stringify(make(store.load().backupLinks)));

// ---- reading one back ----
function parse(text) {
  let d;
  try { d = JSON.parse(String(text).replace(/^﻿/, '')); } catch { throw new Error("That file isn't a Homestand backup, or it's damaged."); }
  if (!d || d.app !== 'homestand' || !d.state) throw new Error("That file isn't a Homestand backup.");
  if (!(d.backup <= 1)) throw new Error('That backup was made by a newer version. Update Homestand first.');
  return d;
}
const states = (d) => [d.state, ...list(d.profiles).filter((p) => p && p.id !== 'main' && p.state).map((p) => p.state)];
const total = (l) => l.map(count).reduce((a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] + b[k]])));
const here = () => total(profiles.all().map((p) => store.stateOf(p.id)));
const about = (d) => ({ made: Date.parse(d.made) || 0, ...total(states(d)), playlists: list(obj(d.links).sources).length, addons: list(obj(d.links).addons).length });

function cleanSource(s) {
  if (!s || !/^[\w-]{4,20}$/.test(s.id)) return null;
  const out = { id: s.id, type: s.type === 'xtream' ? 'xtream' : 'm3u', name: str(s.name, 100) || 'My playlist', epgUrl: str(s.epgUrl, 4000), userAgent: str(s.userAgent, 500) };
  if (out.epgUrl && !out.epgUrl.split(/[\s,]+/).every(isWeb)) out.epgUrl = '';
  if (out.type === 'xtream') {
    Object.assign(out, { host: str(s.host, 500), username: str(s.username, 500), password: str(s.password, 500) });
    return out.host && out.username && isWeb(/^https?:/i.test(out.host) ? out.host : 'http://' + out.host) ? out : null;
  }
  out.urls = list(s.urls).filter((u) => u && isWeb(u.url)).map((u) => ({ url: u.url, kind: str(u.kind, 20) || 'auto' }));
  return out.urls.length ? out : null;
}

// Adds playlists and add-ons that aren't here yet.
function addLinks(links) {
  const cfg = store.load();
  const sources = [...cfg.sources];
  const mine = [...cfg.addons];
  const n = { playlists: 0, addons: 0 };
  for (const raw of list(links.sources)) {
    const s = cleanSource(raw);
    if (!s || sources.some((x) => x.id === s.id || sourceMark(x) === sourceMark(s))) continue;
    sources.push(s);
    n.playlists++;
  }
  for (const a of list(links.addons)) {
    try {
      const url = addons.manifestUrl(a.url);
      if (mine.some((x) => x.url === url)) continue;
      const id = /^[\w-]{4,20}$/.test(a.id) && !mine.some((x) => x.id === a.id) ? a.id : crypto.randomBytes(4).toString('hex');
      mine.push({ id, url, manifest: addons.checkManifest(a.manifest) });
      n.addons++;
    } catch { /* not a usable add-on */ }
  }
  store.save({ sources, addons: mine });
  return n;
}

// A backup with profiles goes back to each of them, found by name or added. One without goes to whoever is watching now.
function addAll(d) {
  const theirs = list(d.profiles).filter((p) => p && typeof p.name === 'string' && profiles.clean(p.name)).slice(0, profiles.MOST);
  if (!theirs.length) { addHistory(d, d.state, store.who()); return; }
  addHistory(d, d.state, 'main');
  for (const p of theirs) {
    if (p.id === 'main' || !p.state) continue;
    const name = profiles.clean(p.name).toLowerCase();
    let to = profiles.all().find((x) => x.id !== 'main' && (x.id === p.id || x.name.toLowerCase() === name));
    if (!to) try { to = profiles.add(p.name); } catch { continue; } // no room for more, or the first one has that name
    addHistory(d, p.state, to.id);
  }
}
function addHistory(d, state, who) {
  const st = store.stateOf(who);
  const from = obj(state);
  const here = marks();
  const same = new Map(); // the backup's id for a playlist or add-on -> the id it has here
  for (const [old, m] of pairs(d.marks)) for (const [id, w] of Object.entries(here)) if (m === w && id !== old) same.set(old, id);
  const idOf = (id) => { if (typeof id !== 'string') return ''; for (const [a, b] of same) if (id.startsWith(a)) return b + id.slice(a.length); return id; };
  const joined = (a, b) => [...new Set([...a, ...list(b).map(idOf).filter(Boolean)])];

  for (const k of ['live', 'movie', 'series']) st.fav[k] = joined(st.fav[k], obj(from.fav)[k]);
  st.recent = joined(st.recent, from.recent).slice(0, 30);
  for (const [, p] of pairs(from.progress)) {
    if (!p || !p.ref) continue;
    const id = idOf(p.ref.id);
    const ts = when(p.ts);
    if (!id || !['movie', 'episode'].includes(p.ref.kind) || (st.progress[id] && st.progress[id].ts >= ts)) continue;
    const ref = { kind: p.ref.kind, id };
    if (p.ref.show) ref.show = idOf(p.ref.show);
    for (const k of ['s', 'e', 'runtime']) if (Number.isFinite(p.ref[k])) ref[k] = p.ref[k];
    st.progress[id] = { key: id, ref, ...(p.title && { title: str(p.title) }), ...(p.sub && { sub: str(p.sub) }), ...(isWeb(p.logo) && { logo: p.logo }), pos: num(p.pos), dur: num(p.dur), ts, done: !!p.done };
  }
  for (const [k, v] of pairs(from.hidden)) st.hidden[idOf(k)] = Math.max(st.hidden[idOf(k)] || 0, when(v));
  for (const key of ['seen', 'kept']) for (const [k, v] of pairs(from[key])) if (when(v)) st[key][idOf(k)] = Math.max(st[key][idOf(k)] || 0, when(v));
  for (const [k, v] of pairs(from.epCount)) if (!st.epCount[idOf(k)]) st.epCount[idOf(k)] = num(v);
  for (const [k, r] of pairs(from.rate)) if (r && ['like', 'love'].includes(r.v) && !((st.rate[idOf(k)] || {}).ts >= when(r.ts))) st.rate[idOf(k)] = { v: r.v, ts: when(r.ts) };
  for (const [k, c] of pairs(from.titles)) {
    if (st.titles[k] || !c || c.id !== k || !['movie', 'series'].includes(c.kind)) continue;
    st.titles[k] = { id: k, kind: c.kind, name: str(c.name, 200), logo: isWeb(c.logo) ? c.logo : '', year: str(c.year, 10), rating: num(c.rating), genres: list(c.genres).filter((g) => typeof g === 'string'), anime: !!c.anime };
  }
  for (const [k, p] of pairs(from.picks)) if (p && !st.picks[idOf(k)]) st.picks[idOf(k)] = { addon: idOf(p.addon), video: idOf(p.video), file: str(p.file, 500), group: str(p.group, 500) };
  if (!st.use.count) for (const [k, u] of pairs(from.use)) st.use[k] = k === 'count' ? num(u) : { n: num(obj(u).n), ts: when(obj(u).ts) };
  for (const [k, o] of pairs(from.orders)) if (/^[\w-]{1,30}$/.test(k) && o && !(((st.orders || {})[k] || {}).at >= when(o.at))) (st.orders = st.orders || {})[k] = { on: !!o.on, by: o.by === 'made' ? 'made' : 'story', skip: Object.fromEntries(pairs(o.skip).filter(([x]) => /^tt\d+(:\d+)?$/.test(x)).map(([x]) => [x, 1])), at: when(o.at) };
  store.putState(who, st);
}

const COLOR = /^(#[0-9a-f]{3,8}|transparent|)$/i;
function addPrefs(d) {
  const patch = {};
  for (const [k, was] of Object.entries(store.DEFAULTS)) {
    const v = obj(d.prefs)[k];
    if (NOT_PREFS.includes(k) || v == null || typeof v !== typeof was || Array.isArray(v) !== Array.isArray(was)) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    if (['subColor', 'subBack', 'subOutline'].includes(k) && !COLOR.test(v)) continue;
    patch[k] = v;
  }
  if (d.device !== process.platform) delete patch.zoom; // a TV and a PC want different sizes
  if (patch.sportsExtra) patch.sportsExtra = patch.sportsExtra.filter((l) => Object.hasOwn(sports.EXTRAS, l));
  if (patch.leagues) patch.leagues = patch.leagues.filter((l) => Object.hasOwn(sports.LEAGUES, l));
  for (const k of ['nav', 'navHidden']) if (patch[k]) patch[k] = patch[k].filter((x) => typeof x === 'string');
  if (patch.vodMode === 'addons' ? !store.load().addons.length : patch.vodMode !== 'playlist') delete patch.vodMode;
  store.save(patch);
}

function restore(d, { history, prefs, links }) {
  const before = here();
  const n = links ? addLinks(obj(d.links)) : { playlists: 0, addons: 0 };
  if (prefs) addPrefs(d);
  if (history) addAll(d);
  const after = here();
  return { ...n, saved: after.saved - before.saved, watched: after.watched - before.watched, liked: after.liked - before.liked, ...(links && !store.load().vodMode && store.load().addons.length ? (store.save({ vodMode: 'addons' }), {}) : {}) };
}

// ---- automatic copies ----
const auto = { at: 0, error: '' };
let sig = '';
function autoSave() {
  const { backupDir: dir, backupLinks } = store.load();
  if (!dir) return;
  if (!Object.values(here()).some(Boolean)) return; // an empty setup must not push out good copies
  try {
    const data = make(backupLinks);
    const now = day() + mark(JSON.stringify({ ...data, made: '' }));
    if (now === sig) return;
    const who = `Homestand auto backup ${os.hostname().replace(/[^\w-]/g, '')} `;
    write(path.join(dir, `${who}${day()}.json`), JSON.stringify(data));
    sig = now;
    Object.assign(auto, { at: Date.now(), error: '' });
    const old = fs.readdirSync(dir).filter((f) => f.startsWith(who) && /^\d{4}-\d\d-\d\d\.json$/.test(f.slice(who.length))).sort().reverse().slice(KEEP);
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  } catch { auto.error = "The last automatic backup didn't work. Check that the folder is still there."; }
}
function setFolder(dir) {
  store.save({ backupDir: dir });
  sig = '';
  Object.assign(auto, { at: 0, error: '' });
  autoSave();
}

// For the settings page: what's kept, and how much room it takes.
function info() {
  const size = (f) => { try { return fs.statSync(store.file(f)).size; } catch { return 0; } };
  let lists = 0;
  try { lists = fs.readdirSync(app.getPath('userData')).filter((f) => /\.json\.gz$/.test(f)).reduce((n, f) => n + size(f), 0); } catch { /* nothing saved yet */ }
  return { ...count(store.getState()), own: size('state.json') + size('settings.json'), lists, auto: { ...auto } };
}

module.exports = { make, save, parse, about, restore, autoSave, setFolder, info, fileName };
