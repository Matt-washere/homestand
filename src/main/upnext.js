'use strict';
// "Continue watching" for a show whose last watched episode is finished: the next one if it's out, how many came out
// since, or, when they're all caught up, when the next one comes.
const DAY = 864e5;

// eps: the show's whole list, { id, s, e, title, at, soon, tba }. id: the episode just finished, and ts: when.
function after({ eps, id, ts, ended, now = Date.now() }) {
  const i = eps.findIndex((e) => e.id === id);
  if (i < 0) return null; // gone from the list, so there's no telling what follows
  const rest = eps.slice(i + 1).filter((e) => e.s > 0 || eps[i].s === 0); // specials are listed last, and aren't what comes next
  const out = rest.filter((e) => !e.soon && !e.tba);
  if (out.length) {
    // New only if they had caught up: the next one wasn't out yet when they finished this one.
    const plus = out[0].at > ts ? out.length : 0;
    return { next: out[0], plus, at: plus ? Math.max(...out.map((e) => e.at)) : 0 };
  }
  const coming = rest.filter((e) => e.soon).sort((a, b) => a.soon - b.soon)[0];
  if (coming) return { wait: true, next: coming, due: coming.soon };
  const tba = rest.find((e) => e.tba);
  // Nothing listed yet, but the show goes on: keep it for a while, not for years.
  if (tba || (!ended && now - ts < 90 * DAY)) return { wait: true, next: tba || null, due: 0 };
  return null;
}

// Someone partway through a show that's still coming out: how many are out after the episode they're on. 0 for a show
// that's over or between seasons, where that would only be how much is left.
function ahead(eps, id, now = Date.now()) {
  const own = eps.filter((e) => e.s > 0);
  const out = own.filter((e) => !e.soon && !e.tba);
  const last = out[out.length - 1];
  if (!last || !(now - last.at < 30 * DAY || own.some((e) => e.s === last.s && e.soon))) return 0;
  const i = out.findIndex((e) => e.id === id);
  return i < 0 ? 0 : out.length - 1 - i;
}

// New episodes come first for two weeks, then the rest by when they were watched, then those with nothing to watch yet, soonest first. A new season about to
// start (season) isn't left at the end with those.
function sort(list, now = Date.now()) {
  const rank = (x) => (x.wait ? (x.season ? 1.5 : 0) : x.plus && now - x.at < 14 * DAY ? 2 : 1);
  return list.sort((a, b) => rank(b) - rank(a) || (a.wait && b.wait ? (a.due || Infinity) - (b.due || Infinity) || b.ts - a.ts : Math.max(b.ts, b.at || 0) - Math.max(a.ts, a.at || 0)));
}
// What goes in "Continue watching", and what waits in "Upcoming shows": anything more than a week off, and a new season
// until the day before it starts. Those with no date yet aren't shown at all.
function split(list, now = Date.now()) {
  const on = list.filter((x) => !x.wait || x.due);
  const far = (x) => x.wait && !x.season && (x.turn || x.due - now > 7 * DAY);
  return { next: on.filter((x) => !far(x)), later: on.filter(far).sort((a, b) => a.due - b.due) };
}

module.exports = { split, after, ahead, sort };
