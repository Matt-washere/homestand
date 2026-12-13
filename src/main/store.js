'use strict';
// Settings + watch state. Playlist logins are encrypted with Windows DPAPI (safeStorage).
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULTS = {
  sources: [],
  fetchInfo: true,       // look up descriptions/artwork when the playlist has none
  surround: false,       // keep 5.1 instead of mixing to stereo
  autoNext: true,
  hdr: false,            // send real HDR to a monitor that's in HDR mode
  subLang: '',
  ffmpegDir: '',
  area: { show: 'all', place: '' }, // which channels to list: everything, US only, or a cable lineup
  nav: ['home', 'sports', 'guide', 'vod', 'search'], // sidebar order
  navHidden: [],
  leagues: ['nfl', 'ncaaf', 'nba', 'ncaam', 'mlb', 'nhl', 'epl', 'mls', 'ucl', 'ufc', 'f1']
};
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
  if (typeof raw.sources === 'string') {
    try { settings.sources = JSON.parse(safeStorage.decryptString(Buffer.from(raw.sources, 'base64'))); }
    catch { settings.sources = []; }
  }
  return settings;
}

function save(patch) {
  settings = { ...load(), ...patch };
  for (const s of settings.sources) if (!s.id) s.id = crypto.randomBytes(4).toString('hex');
  const out = { ...settings };
  if (safeStorage.isEncryptionAvailable()) {
    out.sources = safeStorage.encryptString(JSON.stringify(settings.sources)).toString('base64');
  }
  writeJson(file('settings.json'), out);
  return settings;
}

function getState() {
  if (!state) state = { fav: { live: [], movie: [], series: [] }, progress: {}, recent: [], hidden: {}, epCount: {}, ...(readJson(file('state.json')) || {}) };
  return state;
}
function saveState(now) {
  clearTimeout(stateTimer);
  if (now) { if (state) writeJson(file('state.json'), state); return; }
  stateTimer = setTimeout(() => writeJson(file('state.json'), state), 800);
}

function toggleFav(kind, id) {
  const list = getState().fav[kind];
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1); else list.unshift(id);
  saveState();
  return i < 0;
}

// entry: { key, ref, title, sub, logo, pos, dur }
function setProgress(entry) {
  const p = getState().progress;
  lastTs = Math.max(Date.now(), lastTs + 1); // keeps a whole season marked at once in order
  p[entry.key] = { ...entry, ts: lastTs, done: entry.dur > 0 && entry.pos / entry.dur > 0.94 };
  const keys = Object.keys(p);
  if (keys.length > 2000) {
    keys.sort((a, b) => p[a].ts - p[b].ts).slice(0, keys.length - 2000).forEach((k) => delete p[k]);
  }
  saveState();
}
function removeProgress(key) { delete getState().progress[key]; saveState(); }
// Take a title off "Continue watching" without forgetting what was watched. It returns once played again.
function hide(id) { getState().hidden[id] = Date.now(); saveState(); }
function setEpCount(id, n) { if (getState().epCount[id] !== n) { getState().epCount[id] = n; saveState(); } }

function addRecent(id) {
  const s = getState();
  s.recent = [id, ...s.recent.filter((x) => x !== id)].slice(0, 30);
  saveState();
}

module.exports = { load, save, getState, saveState, toggleFav, setProgress, removeProgress, hide, setEpCount, addRecent, file };
