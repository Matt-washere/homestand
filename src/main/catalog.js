'use strict';
// Holds everything from every playlist in memory and answers the UI's paged queries.
const fs = require('fs');
const zlib = require('zlib');
const { promisify } = require('util');
const store = require('./store');
const pl = require('./playlist');
const epg = require('./epg');
const imdb = require('./imdb');
const area = require('./area');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const KINDS = ['live', 'movie', 'series'];
const STALE = 12 * 3600e3;
// With no channels at all to show, a failed download is tried again this soon; after that every half hour, like any other.
const RETRY = [15e3, 45e3, 120e3, 300e3];
const EPG_STALE = 5 * 3600e3;
const EPG_PART = 3600e3; // after a guide that came with channels missing

let facts = { at: 0, map: {} }; // IMDb id -> { g: genres, r: rating, v: votes, y: year }
let factsRunning = null;
let data = { live: [], movie: [], series: [], vod: [] };
let index = new Map();
let cats = { live: [], movie: [], series: [] };
const bySource = new Map(); // source id -> loaded catalog (+ at)
const status = { loading: false, text: '', errors: {}, guideAt: 0, guideError: '' };
let notify = () => {};
let running = null;
let retryT = null;
let retried = 0;
// For finding out later what went wrong: the TV app keeps a short list of these (Settings, About).
const trouble = (what) => process.emit('homestand:trouble', what);
let lastQuery = { key: '', list: [] };
let guideRunning = null;

const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const catFile = (id) => store.file(`catalog-${id}.json.gz`);
const sourceOf = (id) => store.load().sources.find((s) => id.startsWith(s.id));
const set = (patch) => { Object.assign(status, patch); notify(); };

async function writeGz(p, obj) {
  const z = await gzip(JSON.stringify(obj), { level: 3 });
  await fs.promises.writeFile(p + '.tmp', z);
  await fs.promises.rename(p + '.tmp', p);
}
async function readGz(p) {
  try { return JSON.parse((await gunzip(await fs.promises.readFile(p))).toString()); } catch { return null; }
}

// A playlist's own movies and shows are left out while add-ons provide those: they can be a hundred thousand
// titles that nothing shows, and take most of the memory and starting time. Ones already saved or watched are kept.
const slim = () => !!process.env.HOMESTAND_SLIM && store.load().vodMode === 'addons';
function trim(c) {
  if (c.slim || !slim()) return false;
  const { fav, progress } = store.getState();
  const used = new Set([...fav.movie, ...fav.series, ...Object.values(progress).map((p) => p.ref.show || p.ref.id)]);
  for (const k of ['movie', 'series']) c[k] = c[k].filter((x) => used.has(x.id));
  c.slim = true;
  return true;
}
const whole = (c) => !c.slim || slim(); // false: movies and shows were left out, but are wanted now
const keep = (id, c) => writeGz(catFile(id), { ...c, live: strip(c.live), movie: strip(c.movie), series: strip(c.series) });

function rebuild() {
  data = { live: [], movie: [], series: [], vod: [] };
  index = new Map();
  for (const src of store.load().sources) {
    const c = bySource.get(src.id);
    if (c) for (const k of KINDS) for (const it of c[k]) { data[k].push(it); index.set(it.id, it); }
  }
  for (const k of KINDS) {
    const m = new Map();
    for (const it of data[k]) { derive(it, k); for (const c of [it.cat, ...(it.more || [])]) m.set(c, (m.get(c) || 0) + 1); }
    cats[k] = [...m].map(([name, count]) => ({ name, count }));
  }
  data.vod = data.movie.concat(data.series);
  applyArea();
}

// The channels to list, after the viewer's area filter. Sports matching still looks at every channel.
let shown = { list: [], groups: null, cats: [], at: new Map(), labels: new Map() };
function applyArea() {
  const got = area.pick(data.live, store.load().area);
  if (!got) shown = { list: data.live, groups: null, cats: cats.live };
  else {
    const groups = new Map(got.map((x) => [x.item.id, x.group]));
    const count = new Map();
    for (const { item, group } of got) for (const g of group ? [group] : [item.cat, ...(item.more || [])]) count.set(g, (count.get(g) || 0) + 1);
    shown = { list: got.map((x) => x.item), groups, cats: [...count].map(([name, n]) => ({ name, count: n })) };
  }
  shown.labels = new Map((got || []).filter((x) => x.label).map((x) => [x.item.id, x.label]));
  shown.at = new Map(shown.list.map((x, i) => [x.id, i + 1]));
  lastQuery = { key: '', list: [] };
}
const inCat = (x, cat) => { const g = shown.groups && shown.groups.get(x.id); return g ? g === cat : x.cat === cat || (x.more && x.more.includes(cat)); };
// Working fields, rebuilt on every load and never written to disk.
const DERIVED = ['f', 'k', 'g', 'r', 'v', 'hot', 'yr'];
function derive(it, k) {
  const x = (it.imdb && facts.map[it.imdb]) || null;
  it.f = fold(it.name);
  it.k = k;
  it.g = x ? x.g : it.genre ? it.genre.split(/[,/&]/).map((s) => s.trim()).filter(Boolean) : [];
  it.r = (x && x.r) || it.rating || 0;
  it.v = x ? x.v : 0;
  it.yr = +it.year || (x && +x.y) || 0;
  // Votes pile up for decades, so weigh them by age to get what people are watching lately.
  it.hot = it.v / Math.pow(Math.max(1, new Date().getFullYear() - it.yr + 1), 1.6);
}

const FACTS_STALE = 14 * 86400e3;
function refreshFacts() {
  if (!factsRunning) factsRunning = doFacts().finally(() => { factsRunning = null; });
  return factsRunning;
}
async function doFacts() {
  if (!store.load().fetchInfo || store.load().vodMode === 'addons') return; // add-ons bring their own
  const ids = [...new Set(data.vod.map((x) => x.imdb).filter(Boolean))];
  if (!ids.length) return;
  const age = Date.now() - facts.at;
  const unknown = ids.filter((i) => !facts.map[i]).length;
  if (age < 2 * 86400e3 || (age < FACTS_STALE && unknown < 100)) return;
  set({ text: 'Getting genres and ratings…' });
  try {
    facts = { at: Date.now(), map: await imdb.fetchFor(ids) };
    rebuild();
    writeGz(store.file('imdb.json.gz'), facts).catch(() => {});
  } catch { /* filters simply have less to offer; tried again on the next refresh */ }
  set({ text: '', factsAt: facts.at });
}

// calm: on a TV, settles once the home screen is up. The guide is the biggest file there is, and nothing on that screen needs it.
let guideRead = null; // until then nobody knows how old the guide is, so none is downloaded
async function init(cb, calm) {
  notify = cb;
  let read;
  guideRead = new Promise((ok) => { read = ok; });
  try { await load(calm); } finally { read(); }
  notify();
  refresh(false);
}
async function load(calm) {
  for (const src of store.load().sources) {
    const c = await readGz(catFile(src.id));
    if (!c) { trouble(`The saved channel list ${fs.existsSync(catFile(src.id)) ? 'couldn’t be read' : 'was missing'}, so it’s downloaded again`); continue; }
    bySource.set(src.id, c);
    if (trim(c)) keep(src.id, c).catch(() => {}); // the next start reads the smaller one
  }
  if (!slim()) facts = (await readGz(store.file('imdb.json.gz'))) || facts;
  status.factsAt = facts.at;
  rebuild();
  if (process.env.HOMESTAND_SLIM) notify(); // the channels show while the guide, a much bigger file, is read
  if (calm) await calm;
  const g = await readGz(store.file('guide.json.gz'));
  if (g) { epg.use(epg.merge([new Map(g.list)])); Object.assign(status, { guideAt: g.at || 0, guidePart: g.part, backupAt: g.backupAt, localAt: g.localAt, localFor: g.localFor }); }
}

function refresh(force) {
  if (!running) running = doRefresh(force).finally(() => { running = null; });
  return running;
}

async function doRefresh(force) {
  const { sources } = store.load();
  const ids = new Set(sources.map((s) => s.id));
  for (const id of [...bySource.keys()]) {
    if (!ids.has(id)) { bySource.delete(id); fs.promises.rm(catFile(id), { force: true }).catch(() => {}); }
  }
  let changed = false;
  for (const src of sources) {
    const have = bySource.get(src.id);
    if (!force && have && whole(have) && Date.now() - have.at < STALE) { if (trim(have)) await keep(src.id, have); continue; }
    set({ loading: true, text: `Loading ${src.name}…` });
    try {
      let last = 0;
      const few = slim();
      const c = await pl.loadSource(src, (n) => {
        if (Date.now() - last > 250) { last = Date.now(); set({ text: `Loading ${src.name}: ${n.toLocaleString()} ${few ? 'channels' : 'titles'}` }); }
      }, few);
      if (few) { // what was saved or watched from this playlist stays
        c.slim = true;
        if (have) { trim(have); c.movie = have.movie; c.series = have.series; }
      }
      if (!few && !c.live.length && !c.movie.length && !c.series.length) throw new Error('The playlist loaded but was empty.');
      c.at = Date.now();
      bySource.set(src.id, c);
      if (c.warning) status.errors[src.id] = c.warning; else delete status.errors[src.id];
      changed = true;
      rebuild();
      await keep(src.id, c).catch((e) => { trouble(`The channel list couldn’t be saved (${e.code || e.message})`); throw e; });
    } catch (e) {
      status.errors[src.id] = e.message; // any earlier copy stays usable
      if (!bySource.has(src.id) && !retried) trouble(`The channels didn’t load: ${e.message}`);
    }
  }
  rebuild();
  set({ loading: false, text: '' });
  clearTimeout(retryT);
  if (!sources.some((s) => !bySource.has(s.id))) retried = 0;
  else if (retried < RETRY.length) { retryT = setTimeout(() => refresh(false), RETRY[retried++]); retryT.unref?.(); }
  refreshGuide(force || changed).then(refreshFacts);
}
// Providers add channels for single games shortly before they start, so Sports asks for a newer list than
// the rest of the app needs. With a separate link for live channels only that one is fetched again.
const LIVE_STALE = 15 * 60e3;
let freshening = null;
const liveAge = () => Math.max(0, ...store.load().sources.map((s) => { const c = bySource.get(s.id); return c ? Date.now() - Math.max(c.at, c.liveAt || 0) : Infinity; }));
const liveAt = () => Date.now() - liveAge();
function freshen() {
  if (!freshening) freshening = doFreshen().finally(() => { freshening = null; });
  return freshening;
}
async function doFreshen() {
  if (running) await running;
  let changed = false;
  for (const src of store.load().sources) {
    const c = bySource.get(src.id);
    if (!c || Date.now() - Math.max(c.at, c.liveAt || 0, c.triedAt || 0) < LIVE_STALE) continue;
    c.triedAt = Date.now(); // a provider that's down isn't asked again at once
    const urls = (src.urls || []).filter((u) => u.kind === 'live');
    try {
      const got = await pl.loadSource(src.type === 'm3u' && urls.length ? { ...src, urls } : src, () => {}, slim());
      if (!got.live.length || bySource.get(src.id) !== c) continue;
      c.live = got.live;
      c.liveAt = Date.now();
      changed = true;
      await keep(src.id, c);
    } catch { /* the list already here stays */ }
  }
  if (changed) { rebuild(); notify(); }
  return changed;
}
const strip = (l) => l.map((x) => { const r = { ...x }; for (const k of DERIVED) delete r[k]; return r; });

function refreshGuide(force) {
  if (guideRunning) wanted = true;
  else guideRunning = doGuide(force).finally(() => { guideRunning = null; if (wanted) { wanted = false; refreshGuide(false); } });
  return guideRunning;
}
// A free US guide, used only to fill holes. The one for local stations is large, so it's fetched once a day.
const BACKUP = 'https://epgshare01.online/epgshare01/epg_ripper_US2.xml.gz';
const BACKUP_LOCAL = 'https://epgshare01.online/epgshare01/epg_ripper_US_LOCALS1.xml.gz';
const tries = {}; // a guide that's down isn't asked again at once
let wanted = false; // asked for again while already running, such as a new city
async function doGuide(force) {
  await guideRead;
  if (!data.live.length) return;
  const { sources, guideBackup, area: where } = store.load();
  const now = Date.now();
  const due = (name, at, every) => (force && name === 'own') || (now - (at || 0) > every && now - (tries[name] || 0) > Math.min(every, 1800e3));
  const own = due('own', status.guideAt, status.guidePart ? EPG_PART : EPG_STALE);
  const us = guideBackup && due('us', status.backupAt, 12 * 3600e3);
  const place = guideBackup && where && where.show !== 'all' ? where.place : '';
  const local = place && (place !== status.localFor || due('local', status.localAt, 20 * 3600e3));
  if (!own && !us && !local) return;
  let err = '';
  const put = (layers) => { epg.use(epg.merge(layers)); notify(); };
  const only = (b) => new Map([...epg.all()].map(([k, l]) => [k, l.filter((p) => !!p.b === b)]));
  set({ text: 'Updating TV guide…' });
  if (own) {
    tries.own = now;
    const layers = [];
    for (const src of sources) {
      const c = bySource.get(src.id);
      if (!c || !c.live.length) continue;
      const urls = src.epgUrl ? src.epgUrl.split(/[\s,]+/).filter(Boolean) : c.epgUrls;
      for (const u of new Set(urls)) {
        const into = new Map();
        try { await epg.loadGuide(u, src, epg.ownLookup(c.live), into); layers.push(into); } catch (e) { err = e.message; }
      }
    }
    if (layers.length) {
      // Fewer channels than are already known means the provider's file came up short: look again sooner.
      const got = new Set(layers.flatMap((m) => [...m.keys()]));
      status.guidePart = [...epg.all().keys()].filter((k) => !got.has(k)).length > got.size * 0.1;
      status.guideAt = Date.now();
      put([...layers, epg.all()]);
    }
  }
  for (const [on, name, url, stations] of [[us, 'us', BACKUP], [local, 'local', BACKUP_LOCAL, true]]) {
    if (!on) continue;
    tries[name] = now;
    const into = new Map();
    const list = stations ? data.live.filter((c) => area.inspect(c).place === place) : data.live;
    const look = epg.otherLookup(list, stations);
    // Nothing to fill, or no US channels at all: no need to download anything.
    const mine = only(false);
    const ends = Date.now() + 3600e3;
    if (![...look.names.values()].some((keys) => [...keys].some((k) => !(mine.get(k) || []).some((p) => p.e > ends)))) continue;
    try { await epg.loadGuide(url, {}, look, into); } catch (e) { if (!status.guideAt) err = e.message; continue; }
    for (const l of into.values()) for (const p of l) p.b = 1;
    put([only(false), into, only(true)]);
    if (stations) { status.localAt = Date.now(); status.localFor = place; } else status.backupAt = Date.now();
  }
  if (epg.all().size) {
    const { guideAt: at, guidePart: part, backupAt, localAt, localFor } = status;
    writeGz(store.file('guide.json.gz'), { at, part, backupAt, localAt, localFor, list: epg.dump() }).catch(() => {});
  }
  set({ text: '', guideError: err });
}

// The viewer turned the backup guide off: take its listings out again.
function dropBackup() {
  epg.use(new Map([...epg.all()].map(([k, l]) => [k, l.filter((p) => !p.b)]).filter(([, l]) => l.length)));
  Object.assign(status, { backupAt: 0, localAt: 0, localFor: '' });
  for (const k of ['us', 'local']) delete tries[k];
  notify();
}

// ---- queries ----
const poster = (it) => (it.imdb && store.load().fetchInfo ? `https://images.metahub.space/poster/medium/${it.imdb}/img` : '');
function card(it, kind = it.k) {
  const r = { id: it.id, kind, name: it.name, logo: it.logo || poster(it), cat: it.cat, fav: store.getState().fav[kind].includes(it.id) };
  if (kind === 'live') { r.num = shown.at.get(it.id) || 0; r.name = shown.labels.get(it.id) || it.name; const nn = epg.nowNext(it); if (nn) r.epg = nn; }
  else { r.year = it.year || (it.yr ? String(it.yr) : ''); r.rating = it.r || 0; r.genres = it.g; }
  return r;
}

// year: "2024" or a decade like "1990s"
function select({ kind, cat, q, sort, genre, year, min }) {
  const key = [kind, cat, q, sort, genre, year, min].join('\u0001');
  // Favorites change underneath us, so never reuse that list.
  if (cat !== '★' && lastQuery.key === key && lastQuery.src === data) return lastQuery.list;
  let list;
  if (cat === '★') list = (kind === 'vod' ? [...store.getState().fav.series, ...store.getState().fav.movie] : store.getState().fav[kind]).map((id) => index.get(id)).filter(Boolean);
  else if (kind === 'live') list = cat ? shown.list.filter((x) => inCat(x, cat)) : shown.list;
  else list = cat ? data[kind].filter((x) => x.cat === cat || (x.more && x.more.includes(cat))) : data[kind];
  if (q) { const t = fold(q).split(/\s+/).filter(Boolean); list = list.filter((x) => t.every((w) => x.f.includes(w))); }
  if (genre) list = list.filter((x) => x.g.includes(genre));
  if (year) { const y = parseInt(year, 10); const end = year.endsWith('s') ? y + 9 : y; list = list.filter((x) => x.yr >= y && x.yr <= end); }
  if (min) list = list.filter((x) => x.r >= +min);
  if (sort === 'hot') list = [...list].sort((a, b) => b.hot - a.hot);
  if (sort === 'pop') list = [...list].sort((a, b) => b.v - a.v);
  if (sort === 'az') list = [...list].sort((a, b) => (a.f < b.f ? -1 : a.f > b.f ? 1 : 0));
  if (sort === 'new') list = [...list].sort((a, b) => (b.added || 0) - (a.added || 0));
  if (sort === 'top') list = [...list].sort((a, b) => (b.v >= 1000) - (a.v >= 1000) || b.r - a.r); // a 10/10 from twelve people isn't a top title
  if (sort === 'year') list = [...list].sort((a, b) => b.yr - a.yr || b.hot - a.hot);
  lastQuery = { key, list, src: data };
  return list;
}
function list(query) {
  const all = select(query);
  const { offset = 0, limit = 100 } = query;
  return { total: all.length, items: all.slice(offset, offset + limit).map((x) => card(x)) };
}
// What the filter menus can offer for a section.
function facets(kind) {
  const g = new Map();
  const y = new Map();
  let rated = false;
  let votes = false;
  let added = false;
  for (const x of data[kind]) {
    for (const n of x.g) g.set(n, (g.get(n) || 0) + 1);
    if (x.yr) y.set(x.yr, (y.get(x.yr) || 0) + 1);
    rated = rated || x.r > 0; votes = votes || x.v > 0; added = added || x.added > 0;
  }
  const c = new Map();
  for (const k of kind === 'vod' ? ['movie', 'series'] : [kind]) for (const { name, count } of cats[k]) c.set(name, (c.get(name) || 0) + count);
  // "Movies 2024" style categories just repeat the year menu.
  const named = [...c].filter(([n]) => !/^(movies?|tv ?shows?|series)\s*[-–|]?\s*(19|20)\d\d$|^other$/i.test(n)).filter(([, n]) => n > 2).map(([name, count]) => ({ name, count }));
  return {
    genres: [...g].filter(([, n]) => n > 2).map(([name, count]) => ({ name, count })).sort((a, b) => (a.name < b.name ? -1 : 1)),
    years: [...y].map(([name, count]) => ({ name, count })).sort((a, b) => b.name - a.name), cats: named, rated, votes, added, total: data[kind].length
  };
}

function search(q) {
  const t = fold(q).split(/\s+/).filter(Boolean);
  if (!t.length) return { live: [], movie: [], series: [], on: [] };
  const whole = t.join(' ');
  const rank = (x) => (x.f === whole ? 0 : x.f.startsWith(whole) ? 1 : (' ' + x.f).includes(' ' + whole) ? 2 : 3);
  const out = {};
  for (const k of KINDS) {
    out[k] = (k === 'live' ? shown.list : data[k]).filter((x) => t.every((w) => x.f.includes(w)))
      .map((x) => [rank(x), x]).sort((a, b) => a[0] - b[0] || a[1].f.length - b[1].f.length)
      .slice(0, 40).map(([, x]) => card(x, k));
  }
  out.on = [];
  for (const c of shown.list) {
    const n = epg.nowNext(c);
    if (n && n.now && t.every((w) => fold(n.now.t).includes(w))) { out.on.push(card(c, 'live')); if (out.on.length >= 24) break; }
  }
  return out;
}

function byIds(kind, ids) { return ids.map((id) => index.get(id)).filter(Boolean).map((x) => card(x, kind)); }
function categories(kind) { return kind === 'live' ? shown.cats : cats[kind]; }
function counts() { return { shown: shown.list.length, live: data.live.length, movie: data.movie.length, series: data.series.length }; }
function guide({ cat, offset, limit, from, to }) {
  const all = select({ kind: 'live', cat });
  return { total: all.length, rows: all.slice(offset, offset + limit).map((c) => ({ ...card(c, 'live'), progs: epg.between(c, from, to) })) };
}

const epCache = new Map();
async function episodes(id) {
  const it = index.get(id);
  if (!it) throw new Error('That show is no longer in your playlist.');
  if (it.eps) return it.eps;
  if (!epCache.has(id)) {
    const p = pl.xtreamEpisodes(sourceOf(id), id, it.xid);
    epCache.set(id, p);
    p.catch(() => epCache.delete(id));
  }
  return epCache.get(id);
}

// ref: { kind: 'live'|'movie'|'episode', id, show? } -> playable address. Stays in this process.
async function resolve(ref) {
  const src = sourceOf(ref.id);
  if (!src) throw new Error('That playlist has been removed.');
  let it = index.get(ref.id);
  if (ref.kind === 'episode') it = (await episodes(ref.show)).find((e) => e.id === ref.id);
  if (!it) throw new Error('That title is no longer in your playlist.');
  return { url: it.url || pl.xtreamUrl(src, ref.kind, it.xid, ref.kind === 'live' ? 'ts' : it.ext), userAgent: src.userAgent || pl.DEFAULT_UA };
}

module.exports = {
  all: (kind) => data[kind],
  applyArea, places: () => area.places(data.live), init, refresh, freshen, liveAge, liveAt, LIVE_STALE, RETRY, refreshGuide, dropBackup, refreshFacts, facets, list, search, byIds, categories, counts, guide, episodes, resolve,
  status: () => ({ ...status, accounts: Object.fromEntries([...bySource].map(([k, v]) => [k, { at: v.at, account: v.account, slim: !!v.slim, live: v.live.length, movie: v.movie.length, series: v.series.length }])) }),
  get: (id) => index.get(id), sourceOf, live: () => data.live, card
};
