'use strict';
// Watch orders: a set of films and shows that belong together, as the story goes or as they were made (orders.json, written
// by tools/orders.mjs). What's checked off is simply what's been watched, wherever that was. Following one keeps it in the
// Library, on a tab of its own: state.orders[id] = { on, by, skip: { "tt1": 1 }, at }.
const store = require('./store');
const vod = require('./vod');
const LIST = require('./orders.json');

const uid = (it) => `a|${it.k}|${it.id}`;
const keyOf = (it) => it.id + (it.s ? ':' + it.s[0] : ''); // a show can be in there twice, for different seasons
const today = () => new Date().toISOString().slice(0, 10);
const mine = () => { const st = store.getState(); return st.orders || (st.orders = {}); };
const byId = (id) => LIST.find((o) => o.id === id);
const words = (t) => ` ${String(t).toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const pics = (o) => [...o.items].filter((i) => i.d <= today()).sort((a, b) => (a.k === 'series') - (b.k === 'series') || (a.d < b.d ? -1 : 1)).slice(0, 3).map((i) => `https://images.metahub.space/poster/small/${i.id}/img`);

// Orders a search is about: "star w" and "watch star wars in order" both find Star Wars.
function find(q) {
  const t = words(q);
  if (t.trim().length < 3) return [];
  const hit = (w) => t.includes(words(w)) || (t.trim().length >= 4 && words(w).startsWith(t.trimEnd()));
  return LIST.map((o) => ({ o, n: words(o.name) === t ? 3 : hit(o.name) ? 2 : o.words.some(hit) ? 1 : 0 })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3).map((x) => x.o);
}

const isDone = (st, id) => !!(st.progress[id] && st.progress[id].done) || !!st.seen[id];
// How far along one title is. Shows need their list of episodes: soon: only if that's at hand.
async function where(it, soon) {
  const st = store.getState();
  const id = uid(it);
  if (it.k === 'movie') { const p = st.progress[id]; return { done: isDone(st, id), pos: p && !p.done && p.pos > 20 ? p.pos : 0, dur: (p && p.dur) || 0, ts: (p && p.ts) || 0 }; }
  const own = Object.values(st.progress).filter((p) => p.ref.show === id && (!it.s || (p.ref.s >= it.s[0] && p.ref.s <= it.s[1])));
  const ts = Math.max(0, ...own.map((p) => p.ts));
  if (soon || it.d > today()) return { done: !!st.seen[id] && !it.s, ts, some: own.some((p) => p.done) };
  const l = await Promise.race([vod.listedSoon(id).catch(() => null), new Promise((ok) => setTimeout(ok, 8000, null))]);
  const eps = ((l && l.eps) || []).filter((e) => e.s > 0 && !e.soon && !e.tba && (!it.s || (e.s >= it.s[0] && e.s <= it.s[1])));
  const left = eps.filter((e) => !(st.progress[e.id] && st.progress[e.id].done));
  // Watched on from the furthest one seen, so an old episode missed on the way doesn't hold everything up.
  let last = -1;
  eps.forEach((e, i) => { if (!left.includes(e)) last = i; });
  const next = eps[last + 1] || null;
  return { done: eps.length ? (!next && left.length <= eps.length * 0.2) || (!!st.seen[id] && !it.s) : !!st.seen[id], eps: eps.length, seen: eps.length - left.length, next: next && { id: next.id, s: next.s, e: next.e, title: next.title }, ts };
}
const sorted = (o, by) => (by === 'made' ? o.items.map((it, i) => ({ it, i })).sort((a, b) => (a.it.d < b.it.d ? -1 : a.it.d > b.it.d ? 1 : a.i - b.i)).map((x) => x.it) : o.items);

// The whole thing, for its page.
async function get(id) {
  const o = byId(id);
  if (!o) throw new Error('That watch order isn’t here any more.');
  const me = mine()[id] || {};
  const by = me.by || 'story';
  const now = today();
  const at = await Promise.all(sorted(o, by).map((it) => where(it)));
  const items = sorted(o, by).map((it, i) => ({ id: uid(it), key: keyOf(it), kind: it.k, name: it.n, year: it.y, s: it.s, logo: `https://images.metahub.space/poster/medium/${it.id}/img`, soon: it.d > now ? it.d : '', skip: !!(me.skip || {})[keyOf(it)], ...at[i] }));
  const next = items.find((x) => !x.done && !x.skip && !x.soon) || null;
  const count = items.filter((x) => !x.skip);
  const r = { id, name: o.name, note: o.note || '', by, on: !!me.on, same: o.items.every((it, i) => sorted(o, 'made')[i] === it), items, next, n: count.filter((x) => x.done).length, of: count.length, ts: Math.max(me.on ? me.at || 0 : 0, ...items.map((x) => x.ts)) };
  if (me.on) { me.was = short(r); store.saveState(); }
  return r;
}
const label = (x) => (x.kind === 'series' && x.next ? `${x.name} S${x.next.s} E${x.next.e}` : x.name);
const short = (r) => ({ n: r.n, of: r.of, ts: r.ts, next: r.next && label(r.next), nid: r.next && r.next.id });
const card = (o, r) => ({ order: true, id: 'order|' + o.id, oid: o.id, title: o.name, pics: pics(o), total: o.items.length, on: !!(mine()[o.id] || {}).on, ...r });
// Cards for a search, or for all of them (no q). Only what's known here already, so it's quick.
async function cards(q) {
  const list = q === undefined ? LIST : find(q);
  const out = await Promise.all(list.map(async (o) => { const at = await Promise.all(o.items.map((it) => where(it, true))); return { ...card(o, { n: at.filter((x) => x.done).length, of: o.items.length }), begun: at.some((x) => x.ts || x.done) }; }));
  return q === undefined ? out.map((c, i) => ({ c, i })).sort((a, b) => b.c.on - a.c.on || b.c.begun - a.c.begun || a.i - b.i).map((x) => x.c) : out;
}
// The ones being followed, newest first. Their episodes may have to be looked up the first time; that's done quietly, and what
// was known last is given meanwhile. news(): there's something newer to show.
let news = () => {};
const asking = new Set();
async function followed() {
  const out = [];
  for (const [id, me] of Object.entries(mine())) {
    if (!me.on || !byId(id)) continue;
    let was = me.was;
    const fresh = get(id).then(short).catch(() => null);
    const quick = await Promise.race([fresh, new Promise((ok) => setTimeout(ok, was ? 120 : 1500, null))]);
    if (!quick && !asking.has(id)) { asking.add(id); fresh.then((r) => { asking.delete(id); if (r && JSON.stringify(r) !== JSON.stringify(was)) news(); }); }
    was = quick || was || { n: 0, of: byId(id).items.length, ts: me.at || 0, next: '' };
    out.push(card(byId(id), was));
  }
  return out.sort((a, b) => b.ts - a.ts);
}
function set({ id, on, by, skip }) {
  if (!byId(id)) throw new Error('That watch order isn’t here any more.');
  const me = mine()[id] || (mine()[id] = { on: false, by: 'story', skip: {}, at: 0 });
  if (on !== undefined) { me.on = !!on; }
  if (by === 'story' || by === 'made') me.by = by;
  if (skip && byId(id).items.some((it) => keyOf(it) === skip.key)) { me.skip = me.skip || {}; if (skip.on) me.skip[skip.key] = 1; else delete me.skip[skip.key]; }
  me.at = Date.now();
  store.saveState();
  told();
  return get(id);
}
let told = () => {};

// ---- for the viewer's other devices, among the sources kept in their Trakt account (trakt.js) ----
const PRE = 'a|order|';
const out = () => Object.entries(mine()).filter(([, m]) => m.at).map(([id, m]) => [PRE + id, { at: m.at, addon: m.on ? 'on' : 'off', video: PRE + id, file: m.by || 'story', group: Object.keys(m.skip || {}).join(',') }]);
function take(key, p) {
  const id = key.slice(PRE.length);
  if (!byId(id)) return false;
  mine()[id] = { ...(mine()[id] || {}), on: p.addon === 'on', by: p.file === 'made' ? 'made' : 'story', skip: Object.fromEntries(p.group.split(',').filter((k) => byId(id).items.some((it) => keyOf(it) === k)).map((k) => [k, 1])), at: p.at, was: undefined };
  store.saveState();
  return true;
}
module.exports = { find, get, cards, followed, set, out, take, PRE, where, onNews: (f) => { news = f; }, onSet: (f) => { told = f; } };
