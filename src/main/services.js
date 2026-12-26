'use strict';
// What each streaming service has: new arrivals, what's popular, and everything by kind. The lists come from JustWatch
// (United States), which names titles by IMDb number, so they open like any other title here.
const vod = require('./vod');

const API = 'https://apis.justwatch.com/graphql';
const PICS = 'https://images.justwatch.com';
const COUNTRY = 'US';
// packs: JustWatch's names for its plans
const LIST = [
  { id: 'netflix', name: 'Netflix', packs: ['nfx'] },
  { id: 'disney', name: 'Disney+', packs: ['dnp'] },
  { id: 'max', name: 'HBO Max', packs: ['mxx'] },
  { id: 'hulu', name: 'Hulu', packs: ['hlu'] },
  { id: 'prime', name: 'Prime Video', packs: ['amp'] },
  { id: 'apple', name: 'Apple TV', packs: ['atp'] },
  { id: 'paramount', name: 'Paramount+', packs: ['ppp', 'ppe'] },
  { id: 'peacock', name: 'Peacock', packs: ['pct', 'pcp'] },
  { id: 'crunchyroll', name: 'Crunchyroll', packs: ['cru'] }
];
const FIELDS = `objectType content(country:"${COUNTRY}",language:"en"){title originalReleaseYear posterUrl(profile:S332,format:JPG) externalIds{imdbId} genres{shortName} scoring{imdbScore tmdbPopularity}}`;
const GENRES = { act: 'Action', cmy: 'Comedy', crm: 'Crime', doc: 'Documentary', rma: 'Romance', war: 'War', ani: 'Animation', drm: 'Drama', fnt: 'Fantasy', hst: 'History', trl: 'Thriller', scf: 'Sci-Fi', spt: 'Sport', hrr: 'Horror', fml: 'Family', wsn: 'Western' };

async function ask(query) {
  let r;
  try { r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Homestand/1.0 (media player)' }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(12000) }); }
  catch { throw new Error('Couldn’t reach JustWatch, where these lists come from. Check your internet connection and try again.'); }
  const j = r.ok ? await r.json().catch(() => null) : null;
  if (!j || !j.data) throw new Error('JustWatch, where these lists come from, isn’t answering right now. Try again later.');
  return j.data;
}
const find = (id) => { const s = LIST.find((x) => x.id === id); if (!s) throw new Error('That service isn’t listed.'); return s; };
const popular = (s, filter, n, offset = 0) => `popularTitles(country:"${COUNTRY}",first:${n},offset:${offset},sortBy:POPULAR,filter:{packages:${JSON.stringify(s.packs)}${filter ? ',' + filter : ''}}){totalCount edges{node{${FIELDS}}}}`;

// Titles as cards. One without an IMDb number couldn't be opened, so it's left out.
function cards(nodes) {
  const have = new Set(); // by number, and by name and year: a few are listed twice under different numbers
  const out = [];
  for (const n of nodes) {
    const c = n && n.content;
    const id = c && c.externalIds && c.externalIds.imdbId;
    if (!/^tt\d+$/.test(id || '') || have.has(id)) continue;
    const kind = n.objectType === 'MOVIE' ? 'movie' : 'series';
    const same = `${kind}|${String(c.title).toLowerCase()}|${c.originalReleaseYear}`;
    if (have.has(same)) continue;
    have.add(id).add(same);
    out.push(vod.card({ id, type: kind, name: c.title, year: c.originalReleaseYear, imdbRating: c.scoring && c.scoring.imdbScore, poster: c.posterUrl ? PICS + c.posterUrl : '', genres: (c.genres || []).map((g) => GENRES[g.shortName]).filter(Boolean) }, kind));
  }
  return out;
}
const nodesOf = (x) => ((x && x.edges) || []).map((e) => e.node);

// Everything added in the last three weeks, best known first. This year's titles and last year's lead, as there are always
// plenty of old ones coming back.
const DAYS = 21;
function newest(data, now = Date.now()) {
  const year = new Date(now).getFullYear();
  const seen = new Map();
  for (let d = 0; d < DAYS; d++) for (const n of nodesOf(data['d' + d])) {
    const t = n.show || n;
    const id = t.content && t.content.externalIds && t.content.externalIds.imdbId;
    if (!id) continue;
    if (seen.has(id)) { seen.get(id).days++; continue; }
    const c = t.content;
    seen.set(id, { t, days: 1, score: ((c.scoring && c.scoring.tmdbPopularity) || 0) * (c.originalReleaseYear >= year - 1 ? 5 : 1) });
  }
  const worth = (x) => (x.days > 5 ? x.score / 20 : x.score); // talk shows and the like, with something new every day
  return [...seen.values()].sort((a, b) => worth(b) - worth(a)).map((x) => x.t);
}
const day = (n) => new Date(Date.now() - n * 86400e3).toISOString().slice(0, 10);
const arrivals = (s) => Array.from({ length: DAYS }, (_, d) => `d${d}:newTitles(country:"${COUNTRY}",first:25,date:"${day(d)}",filter:{packages:${JSON.stringify(s.packs)}}){edges{node{... on Movie{${FIELDS}} ... on Season{show{${FIELDS}}}}}}`).join(' ');

const cache = new Map();
const HOURS = 3;
// The last answer is used again if a newer one can't be had.
async function kept(key, make) {
  const was = cache.get(key);
  if (was && Date.now() - was.at < HOURS * 3600e3) return was.p;
  const p = make();
  cache.set(key, { at: Date.now(), p });
  if (cache.size > 80) cache.delete(cache.keys().next().value);
  try { return await p; } catch (e) { if (was) { cache.set(key, was); return was.p; } cache.delete(key); throw e; }
}
const fav = (l) => l.map((c) => vod.byIds([c.id])[0] || c); // saved to the Library since?

const added = (s) => kept('new|' + s.id, async () => cards(newest(await ask(`{${arrivals(s)}}`))));

// The rows of a service's own page.
const ROWS = [
  ['Popular movies', 'objectTypes:[MOVIE]'], ['Popular TV shows', 'objectTypes:[SHOW]'], ['Highly rated', 'imdbScore:{min:8},imdbVotes:{min:20000}'],
  ['Comedy', 'genres:["cmy"],excludeGenres:["ani","fml"]'], ['Action and adventure', 'genres:["act"],excludeGenres:["ani"]'], ['Crime and thrillers', 'genres:["crm","trl"]'],
  ['Sci-fi and fantasy', 'genres:["scf","fnt"],excludeGenres:["ani"]'], ['Kids and family', 'genres:["fml"]'], ['Documentaries', 'genres:["doc"]']
];
const ANIME = [['Popular movies', 'objectTypes:[MOVIE]'], ['Popular shows', 'objectTypes:[SHOW]'], ['Highly rated', 'imdbScore:{min:8},imdbVotes:{min:5000}'], ['Action', 'genres:["act"]'], ['Comedy', 'genres:["cmy"]'], ['Romance', 'genres:["rma"]'], ['Fantasy', 'genres:["fnt"]']];
// Each title is shown once on a page, in the first row it belongs to.
function once(rows, most = 30) {
  const shown = new Set();
  return rows.map((r) => { const items = r.items.filter((c) => !shown.has(c.id)).slice(0, most); for (const c of items) shown.add(c.id); return { ...r, items }; });
}
async function page(id) {
  const s = find(id);
  const plan = id === 'crunchyroll' ? ANIME : ROWS;
  const [fresh, rows] = await Promise.all([
    added(s).catch(() => []),
    kept('rows|' + id, async () => { const d = await ask(`{${plan.map(([, f], i) => `r${i}:${popular(s, f, 60)}`).join(' ')}}`); return plan.map(([title], i) => ({ title, items: cards(nodesOf(d['r' + i])) })); })
  ]);
  const all = [{ title: `New on ${s.name}`, items: fresh, more: 'new' }, ...rows.map((r, i) => ({ ...r, more: i === 0 ? 'movie' : i === 1 ? 'series' : '' }))];
  return { id, name: s.name, rows: once(all).filter((r) => r.items.length > 5).map((r) => ({ ...r, items: fav(r.items) })) };
}

// Everything of one kind, a page at a time. kind: 'new', 'movie' or 'series'
const PAGE = 60;
const MOST = 1900; // JustWatch goes no further
const lists = new Map(); // kind|service -> what's been fetched so far, in order. Titles that can't be opened are left out as it grows.
async function grow(l, s, what, need) {
  while (!l.done && l.items.length < need) {
    const from = l.asked;
    const some = Array.from({ length: Math.min(4, Math.ceil((need - l.items.length) / PAGE)) }, (_, i) => from + i * PAGE).filter((o) => o < MOST);
    const got = await Promise.all(some.map((o) => ask(`{l:${popular(s, `objectTypes:[${what}]`, PAGE, o)}}`)));
    for (const { l: d } of got) {
      const nodes = nodesOf(d);
      l.total = Math.min(MOST, d.totalCount);
      l.asked += PAGE;
      if (nodes.length < PAGE || l.asked >= l.total) l.done = true;
      for (const c of cards(nodes)) if (!l.ids.has(c.id)) { l.ids.add(c.id); l.items.push(c); }
      l.lost = Math.min(l.asked, l.total) - l.items.length;
    }
    if (!got.length) l.done = true;
  }
}
async function list({ id, kind, offset = 0, limit = PAGE }) {
  const s = find(id);
  if (kind === 'new') { const l = await added(s); return { total: l.length, items: fav(l.slice(offset, offset + limit)) }; }
  const key = `${kind}|${id}`;
  let l = lists.get(key);
  if (!l || Date.now() - l.at > HOURS * 3600e3) lists.set(key, l = { at: Date.now(), items: [], ids: new Set(), asked: 0, total: 0, lost: 0, done: false, turn: Promise.resolve() });
  // One at a time, so parts asked for together don't fetch the same thing.
  const mine = l.turn.then(() => grow(l, s, kind === 'movie' ? 'MOVIE' : 'SHOW', offset + limit));
  l.turn = mine.catch(() => {});
  await mine;
  return { total: l.done ? l.items.length : l.total - l.lost, items: fav(l.items.slice(offset, offset + limit)) };
}

module.exports = { LIST, all: () => LIST.map(({ id, name }) => ({ id, name })), page, list, newest, cards, once };
