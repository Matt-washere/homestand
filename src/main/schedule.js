'use strict';
// When a show's next episodes come out. The show's own details list most dates. TVmaze (free, no key) adds air times and
// weeks further ahead, and AniList (the same, for anime) helps when neither has a date. Asked only when the schedule is opened.
const KEEP = 60 * 60e3;
const cache = new Map(); // show -> { at, p }

async function getJson(url, opts) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

// A placeholder isn't a title.
const named = (t) => (/^(tba|tbd|episode\s*#?[\d.]+)$/i.test(String(t || '').trim()) ? '' : String(t || '').trim().slice(0, 200));
const after = (a, b) => a.s - b.s || a.e - b.e;

// eps: the show's own list, { s, e, title, at (0 when there's no date) }. extra: what a second source lists, in the same
// shape plus timed (at is the real air time) and date (only the day is known). now: for tests.
function merge(eps, extra = [], now = Date.now()) {
  const own = new Map();
  for (const e of eps) if (e.s > 0 || e.at > now) own.set(e.s + 'x' + e.e, { s: e.s, e: e.e, title: named(e.title), at: e.at || 0 });
  const seasons = [...own.values()].map((e) => e.s);
  const top = Math.max(0, ...seasons);
  const out = [...own.values()].filter((e) => !e.at && !extra.some((x) => x.s === e.s && x.e === e.e && x.at) || e.at > now);
  for (const x of extra) {
    if (x.at && x.at <= now) {
      // Already shown somewhere: don't call it upcoming because the other list is a few hours off.
      const i = out.findIndex((e) => e.s === x.s && e.e === x.e && Math.abs(e.at - x.at) < 36 * 3600e3);
      if (i >= 0) out.splice(i, 1);
      continue;
    }
    const mine = own.get(x.s + 'x' + x.e);
    if (mine) {
      if (mine.at && mine.at <= now) continue; // out already
      const had = out.includes(mine);
      if (x.at) Object.assign(mine, { at: x.at, timed: x.timed, date: x.date });
      mine.title = mine.title || named(x.title);
      if (!had) out.push(mine);
      continue;
    }
    if (!x.at) continue;
    // Long-running shows are often numbered differently (by year, or one long season), so go by the day instead.
    const fits = !seasons.length || seasons.includes(x.s) || x.s === top + 1;
    if (!fits && out.some((e) => e.at && Math.abs(e.at - x.at) < 36 * 3600e3)) continue;
    out.push({ s: fits ? x.s : 0, e: fits ? x.e : 0, title: named(x.title) || (fits ? '' : String(x.title || '')), at: x.at, timed: x.timed, date: x.date });
  }
  const aired = [...own.values()].filter((e) => e.at && e.at <= now);
  const last = aired.reduce((a, e) => (!a || e.at > a.at || (e.at === a.at && after(e, a) > 0) ? e : a), null);
  return {
    next: out.filter((e) => e.at > now).sort((a, b) => a.at - b.at || after(a, b)).slice(0, 60),
    // Undated ones count only when they follow what's out; an old special without a date isn't coming.
    later: out.filter((e) => !e.at && e.s > 0 && (!last || after(e, last) > 0)).sort(after).slice(0, 60),
    last
  };
}

async function tvmaze(imdb) {
  const show = await getJson(`https://api.tvmaze.com/lookup/shows?imdb=${imdb}`);
  if (!show) return { eps: [] };
  const list = (await getJson(`https://api.tvmaze.com/shows/${show.id}/episodes`)) || [];
  return { status: show.status || '', eps: list.filter((e) => e.number).map((e) => ({ s: e.season, e: e.number, title: e.name, at: Date.parse(e.airstamp || '') || 0, timed: !!e.airtime, date: e.airtime ? undefined : e.airdate || undefined })) };
}

const norm = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
const base = (s) => norm(String(s || '').replace(/[\s:-]*(\d+(st|nd|rd|th)\s+season|season\s+\d+|part\s+\d+|cour\s+\d+).*$/i, ''));
async function anilist(name) {
  const query = 'query($q:String){Page(perPage:12){media(search:$q,type:ANIME,format_in:[TV,TV_SHORT,ONA],status:RELEASING){title{romaji english} airingSchedule(notYetAired:true,perPage:25){nodes{episode airingAt}}}}}';
  const r = await getJson('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query, variables: { q: name } }) });
  // The names have to match: another show's dates are worse than none.
  const hit = ((r && r.data && r.data.Page.media) || []).find((m) => [m.title.english, m.title.romaji].some((t) => t && base(t) === base(name)));
  // Its episode numbers start again for each part of a show, so they're a name here, not a season and number.
  return hit ? hit.airingSchedule.nodes.map((n) => ({ s: -1, e: n.episode, title: `Episode ${n.episode}`, at: n.airingAt * 1000, timed: true })) : [];
}

// show: { key, name, imdb, anime, status, eps }
function find(show) {
  const hit = cache.get(show.key);
  if (hit && Date.now() - hit.at < KEEP) return hit.p;
  const p = (async () => {
    let missed = false; // a source didn't answer: ask again next time
    let status = show.status || '';
    const maze = /^tt\d{6,}$/.test(show.imdb || '') ? await tvmaze(show.imdb).catch(() => { missed = true; return { eps: [] }; }) : { eps: [] };
    status = status || maze.status || '';
    let r = merge(show.eps, maze.eps);
    if (!r.next.length && show.anime && show.name) {
      const more = await anilist(show.name).catch(() => { missed = true; return []; });
      if (more.length) r = merge(show.eps, [...maze.eps, ...more]);
    }
    if (missed) cache.delete(show.key);
    return { ...r, ended: ended(status) && !r.next.length };
  })();
  cache.set(show.key, { at: Date.now(), p });
  p.catch(() => cache.delete(show.key));
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  return p;
}
const ended = (status) => /^(ended|cancell?ed)$/i.test(status || '');

module.exports = { find, merge, ended };
