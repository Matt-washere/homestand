'use strict';
// Titles that have been finished: a movie watched to the end, or a show whose latest season has been
// seen to its end. They're listed under Watched in the Library, and lose their star so what's left there is still to watch. A show that
// comes back with new episodes returns to the starred ones.
const store = require('./store');
const DAY = 864e5;
const SOON = DAY; // a new season this close brings a show back

// l: { eps, ended, status } as the show's list has it. done(id): was that episode watched to the end?
// 'yes', 'up' (caught up, but this season isn't over or the next is about to start) or ''.
function finished(l, done, now = Date.now()) {
  const own = l.eps.filter((e) => e.s > 0);
  const all = own.length ? own : l.eps;
  const out = all.filter((e) => !e.soon && !e.tba);
  const last = out[out.length - 1];
  if (!last || !done(last.id)) return '';
  // Earlier seasons may have been watched somewhere else, but seeing only the finale isn't seeing the show.
  const season = out.filter((e) => e.s === last.s);
  if (season.filter((e) => !done(e.id)).length > season.length * 0.2) return '';
  if (all.some((e) => e.soon && (e.s === last.s || e.soon - now < SOON))) return 'up';
  if (l.ended) return 'yes';
  // Between seasons counts as finished: it comes back with the next one. A list can be slow to add next week's episode.
  if (all.some((e) => e.tba && e.s === last.s)) return 'up';
  return last.at && now - last.at < 30 * DAY ? 'up' : 'yes';
}

// The episodes that came out after a finished show was last watched, or are about to: [] unless there's something new at its end.
function since(l, done, ts, now = Date.now()) {
  const own = l.eps.filter((e) => e.s > 0 && !e.tba && !(e.soon - now >= SOON));
  let i = own.length - 1;
  while (i >= 0 && !done(own[i].id)) i--;
  return i < 0 ? [] : own.slice(i + 1).filter((e) => !e.at || e.at > ts);
}

const newest = (id) => { let ts = 0; for (const p of Object.values(store.getState().progress)) if (p.done && (p.ref.show || p.ref.id) === id && p.ts > ts) ts = p.ts; return ts; };
// Puts a finished title under Watched. True when that took its star off.
function mark(id, kind, ts) {
  const st = store.getState();
  if (st.kept[id] && ts <= st.kept[id]) return false; // marked unwatched since
  if (!(st.seen[id] >= ts)) { st.seen[id] = ts; store.saveState(); }
  const i = st.fav[kind].indexOf(id);
  if (i < 0 || store.load().moveSeen === false) return false;
  st.fav[kind].splice(i, 1);
  store.saveState();
  return true;
}
// Finished titles are in the Library already, under Watched. That's where adding one leaves it.
const over = (id) => !!store.getState().seen[id] && store.load().moveSeen !== false;
// Marked unwatched by hand.
function forget(id) { const st = store.getState(); delete st.seen[id]; delete st.looked[id]; st.kept[id] = Date.now(); store.saveState(); }

// episodes(id) -> { eps, ended, status }
async function check(id, episodes, ts = newest(id)) {
  if (!ts) return false;
  const st = store.getState();
  const l = await episodes(id).catch(() => null);
  if (!l || !l.eps || !l.eps.length || store.getState() !== st) return false; // or someone else is watching by now
  const done = (e) => !!(st.progress[e] && st.progress[e].done);
  const more = st.seen[id] ? since(l, done, ts) : [];
  if (more.length) { comeback(id, l, more); return 'back'; }
  const is = finished(l, done);
  st.looked[id] = { ts, at: Date.now(), up: is === 'up', due: Math.min(...l.eps.filter((e) => e.s > 0 && e.soon).map((e) => e.soon), Infinity) };
  if (st.looked[id].due === Infinity) st.looked[id].due = 0;
  store.saveState();
  return is === 'yes' && mark(id, 'series', ts);
}

function comeback(id, l, more) {
  const st = store.getState();
  delete st.seen[id];
  st.back[id] = Date.now(); // brings it to Home, even if it had been taken off there
  st.looked[id] = { ts: newest(id), at: Date.now(), up: false };
  st.epCount[id] = l.eps.filter((e) => !e.soon && !e.tba).length - more.filter((e) => !e.soon).length; // so its "new" badge shows
  if (store.load().moveSeen !== false && !st.fav.series.includes(id)) st.fav.series.unshift(id);
  store.saveState();
}

function movies() {
  let n = 0;
  const { fav } = store.getState();
  for (const k of ['movie', 'series']) { const l = fav[k].filter((id) => !over(id)); if (l.length < fav[k].length) { n += fav[k].length - l.length; fav[k] = l; store.saveState(); } }
  for (const p of Object.values(store.getState().progress)) if (p.done && p.ref.kind === 'movie' && mark(p.ref.id, 'movie', p.ts)) n++;
  return n;
}
// Everything already watched, including what came from Trakt or a backup. A show is looked at again after something new was
// watched, or later on: it may have ended since, or come back. Gives { n: how many moved, back: [ids] }. own(id): from a playlist, whose provider is asked only about a few.
let going = null;
// again: look at every show now, however lately it was looked at.
async function sweep(episodes, own, again) {
  if (again && going) await going.catch(() => {});
  going = going || run(episodes, own, again).finally(() => { going = null; });
  return going;
}
async function run(episodes, own, again) {
  const st = store.getState();
  let n = movies();
  const back = [];
  const last = new Map();
  for (const p of Object.values(st.progress)) if (p.done && p.ref.show && !(last.get(p.ref.show) >= p.ts)) last.set(p.ref.show, p.ts);
  const starred = new Set(st.fav.series);
  const due = [...last].filter(([id, ts]) => {
    if (st.kept[id] && ts <= st.kept[id]) return false;
    const k = st.looked[id];
    if (again || !k || k.ts !== ts || Date.now() - k.at > (own(id) ? 7 : 1) * DAY) return true;
    return k.due > 0 && Date.now() >= k.due - SOON && k.at < k.due - SOON; // its next episode's date was known, and that's a day away now
  }).sort((a, b) => starred.has(b[0]) - starred.has(a[0]) || (st.looked[a[0]] || { at: 0 }).at - (st.looked[b[0]] || { at: 0 }).at || b[1] - a[1]);
  const theirs = due.filter(([id]) => own(id)).slice(0, 20);
  const list = [...due.filter(([id]) => !own(id)).slice(0, 200), ...theirs];
  for (let i = 0; i < list.length && store.getState() === st; i += 4) {
    const some = list.slice(i, i + 4);
    (await Promise.all(some.map(([id, ts]) => check(id, episodes, ts)))).forEach((r, j) => { if (r === 'back') back.push(some[j][0]); else if (r) n++; });
  }
  return { n, back };
}
// How many episodes are out after the last one watched, here or on another device.
function unwatched(eps) {
  const { progress } = store.getState();
  const out = eps.filter((e) => e.s > 0 && !e.soon && !e.tba);
  let n = 0;
  while (n < out.length && !(progress[out[out.length - 1 - n].id] || {}).done) n++;
  return n;
}
const caughtUp = (id) => !!(store.getState().looked[id] || {}).up;
module.exports = { over, SOON, finished, since, mark, forget, check, movies, sweep, unwatched, caughtUp };
