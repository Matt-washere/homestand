'use strict';
// Profiles: several people on one device. Each has a Library, history, likes and Trakt sign-in of their own; playlists,
// add-ons and settings are shared. Until a second one is added there's only the first, 'main', and nothing shows of all this.
const crypto = require('crypto');
const fs = require('fs');
const store = require('./store');
const trakt = require('./trakt');

const COLORS = ['#2f6fe8', '#e8503a', '#1f9d61', '#a855f7', '#e0930b', '#db2777', '#0e98a8', '#6b7280'];
const MOST = 8;
const clean = (n) => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 24);
const all = () => { const l = store.load().profiles; return Array.isArray(l) && l.length ? l : [{ id: 'main', name: 'Main', color: COLORS[0] }]; };
let chosen = false; // someone was picked since the app started
const status = () => ({ list: all(), now: store.who(), ask: !chosen && all().length > 1 && store.load().askWho !== false });
const named = (name, but) => {
  const n = clean(name);
  if (!n) throw new Error('Type a name first.');
  if (all().some((p) => p.id !== but && p.name.toLowerCase() === n.toLowerCase())) throw new Error(`There’s already a profile called ${n}.`);
  return n;
};
function add(name) {
  const l = all();
  if (l.length >= MOST) throw new Error(`That’s the most there can be: ${MOST} profiles.`);
  const p = { id: crypto.randomBytes(4).toString('hex'), name: named(name), color: COLORS.find((c) => !l.some((x) => x.color === c)) || COLORS[0] };
  store.save({ profiles: [...l, p] });
  return p;
}
function rename({ id, name }) { const n = named(name, id); store.save({ profiles: all().map((p) => (p.id === id ? { ...p, name: n } : p)) }); }
function remove(id) {
  if (id === 'main') throw new Error('The first profile can’t be removed.');
  if (id === store.who()) throw new Error('Switch to another profile first.');
  if (!all().some((p) => p.id === id)) return;
  const trakts = { ...store.load().trakts };
  delete trakts[id];
  store.save({ profiles: all().filter((p) => p.id !== id), trakts });
  fs.rmSync(store.stateFile(id), { force: true });
}
// One at a time. What was playing has been closed by now. True when it's someone else's turn, and the page has to start afresh.
let turn = Promise.resolve();
function use(id) {
  const next = turn.catch(() => {}).then(async () => {
    if (!all().some((p) => p.id === id)) throw new Error('That profile isn’t here any more.');
    chosen = true;
    if (id === store.who()) return false;
    await trakt.leave();
    store.switchTo(id);
    trakt.arrive();
    return true;
  });
  turn = next;
  return next;
}
module.exports = { status, all, add, rename, remove, use, clean, COLORS, MOST };
