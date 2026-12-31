'use strict';
// Movies and shows from add-ons: catalogs to browse, title details, the streams on offer, and subtitles.
// Titles and episodes are named "a|type|id", which can't clash with playlist ids.
const fs = require('fs');
const addons = require('./addons');
const store = require('./store');
const hls = require('./hls');
const schedule = require('./schedule');
const { DEFAULT_UA } = require('./playlist');
const { list, str, isWeb } = addons;

const uid = (type, id) => `a|${type}|${id}`;
const mine = (id) => typeof id === 'string' && id.startsWith('a|');
function split(key) { const [, type, ...rest] = key.split('|'); return { type, id: rest.join('|') }; }
const kindOf = (type) => (type === 'movie' ? 'movie' : 'series');
const NOT_HERE = ['tv', 'channel', 'events']; // live things belong to the playlist side
const TYPE_NAME = { movie: 'Movies', series: 'TV Shows', anime: 'Anime' };

// ---- cards ----
const seen = new Map(); // every title shown lately, so starring one needs no extra request
const yearOf = (m) => String(parseInt(m.releaseInfo || m.year || m.released, 10) || '');
const plain = (s) => s.replace(/&apos;|&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const namesOf = (v) => [].concat(v || []).filter((x) => typeof x === 'string').map(plain);
// Animation made mainly in Japan. Films co-produced with the US are nearly always Western cartoons.
function isAnime(m, type) {
  if (type === 'anime' || /^(kitsu|mal|anilist|anidb):/.test(m.id)) return true;
  const country = String(m.country || '').trim();
  return namesOf(m.genres || m.genre).includes('Animation') && /^japan/i.test(country) && !(type === 'movie' && /united states/i.test(country));
}
function card(m, type) {
  const c = { id: uid(m.type || type, m.id), kind: kindOf(m.type || type), name: str(m.name, 200), logo: isWeb(m.poster) ? m.poster : '', year: yearOf(m), rating: +m.imdbRating || 0, genres: namesOf(m.genres || m.genre), anime: isAnime(m, m.type || type) };
  seen.delete(c.id);
  seen.set(c.id, c);
  if (seen.size > 5000) seen.delete(seen.keys().next().value);
  return star(c);
}
const star = (c) => ({ ...c, fav: store.getState().fav[c.kind].includes(c.id) });
const get = (id) => store.getState().titles[id] || seen.get(id);
// Starred and watched titles are written down, so My List works before any add-on has answered.
function remember(id) { const c = seen.get(id); if (c) { store.getState().titles[id] = c; store.saveState(); } }
const byIds = (ids) => ids.filter(mine).map(get).filter(Boolean).map(star);

// ---- catalogs ----
function extras(c) {
  const out = new Map();
  for (const e of list(c.extra)) if (e && e.name) out.set(e.name, { required: !!e.isRequired, options: namesOf(e.options) });
  for (const n of list(c.extraSupported)) if (!out.has(n)) out.set(n, { required: list(c.extraRequired).includes(n), options: [] });
  if (list(c.genres).length) { const g = out.get('genre') || { required: false, options: [] }; if (!g.options.length) out.set('genre', { ...g, options: namesOf(c.genres) }); }
  return out;
}
function rowName(name, type) {
  if (type !== 'movie' && type !== 'series') return name;
  return /movie|film|show|series|\btv\b|anime/i.test(name) ? name : `${name} ${type === 'movie' ? 'movies' : 'TV shows'}`;
}
function catalogs() {
  const out = [];
  for (const a of addons.all()) {
    for (const c of a.manifest.catalogs) {
      if (!c || !c.id || !c.type || NOT_HERE.includes(c.type)) continue;
      const x = extras(c);
      const needs = [...x].filter(([, e]) => e.required).map(([n]) => n);
      if (needs.some((n) => n !== 'genre' && n !== 'search')) continue; // needs details only another app's screens would send
      const genre = x.get('genre');
      const name = str(c.name || a.manifest.name, 80);
      out.push({
        key: JSON.stringify([a.id, c.type, c.id]), type: c.type, typeName: TYPE_NAME[c.type] || c.type[0].toUpperCase() + c.type.slice(1), name, title: rowName(name, c.type), addon: a.manifest.name,
        genres: genre ? genre.options : [], needsGenre: needs.includes('genre'), search: x.has('search'), skip: x.has('skip'),
        browse: !needs.includes('search'), board: !needs.length
      });
      // Anime has no catalog of its own in most add-ons, so pick it out of their animation.
      const g = genre ? genre.options : [];
      if ((c.type === 'movie' || c.type === 'series') && g.includes('Animation') && x.has('skip')) {
        const what = `${name} anime ${c.type === 'movie' ? 'films' : 'shows'}`;
        out.push({ key: JSON.stringify([a.id, c.type, c.id, 'anime']), type: 'anime', typeName: 'Anime', name: what, title: what, addon: a.manifest.name,
          genres: g.filter((n) => n !== 'Animation'), needsGenre: false, search: false, skip: true, browse: true, board: c.type === 'series' && !out.some((o) => o.type === 'anime' && o.board) });
      }
    }
  }
  const rank = (c) => { const i = ['movie', 'series', 'anime'].indexOf(c.type); return i < 0 ? 9 : i; };
  return out.map((c, i) => [c, i]).sort((a, b) => (a[0].type === 'anime') - (b[0].type === 'anime') || a[1] - b[1]).map(([c]) => ({ ...c, rank: rank(c) }));
}
const find = (key) => {
  const [aid, type, id, only] = JSON.parse(key);
  const addon = addons.all().find((a) => a.id === aid);
  if (!addon) throw new Error('That add-on has been removed.');
  return { addon, type, id, anime: only === 'anime' };
};

// Catalogs come a page at a time with no total, so keep what has loaded and say there's more until there isn't.
const lists = new Map();
// The first page of each row is written down, so Browse is there at once the next time the app opens. The rows are
// then asked for again quietly, one after another, and the newer ones show on the next visit.
const SHELF = 24;
let shelf = null;
let shelfT;
let later = Promise.resolve();
const asked = new Map(); // when each was last asked for again
const shelved = () => shelf || (shelf = (() => { try { return JSON.parse(fs.readFileSync(store.file('shelf.json'), 'utf8')) || {}; } catch { return {}; } })());
function shelve(k, items) {
  const s = shelved();
  s[k] = { at: Date.now(), items: items.slice(0, SHELF) };
  const old = Object.keys(s).sort((a, b) => s[b].at - s[a].at).slice(40);
  for (const x of old) delete s[x];
  clearTimeout(shelfT);
  shelfT = setTimeout(() => fs.promises.writeFile(store.file('shelf.json.tmp'), JSON.stringify(s)).then(() => fs.promises.rename(store.file('shelf.json.tmp'), store.file('shelf.json'))).catch(() => {}), 3000);
}
async function browse(q) {
  const first = process.env.HOMESTAND_SLIM && !q.offset && (q.limit || SHELF) === SHELF;
  if (!first) return browseNow(q);
  const { addon } = find(q.key); // still installed
  const k = [addon.url, q.key, q.genre || ''].join('\u0001');
  const have = shelved()[k];
  const fresh = () => browseNow(q).then((r) => { if (r.items.length) shelve(k, r.items); return r; });
  if (!have || Date.now() - have.at > 3 * 86400e3 || lists.has(q.key + '\u0001' + (q.genre || ''))) return fresh();
  for (const c of have.items) if (!seen.has(c.id)) seen.set(c.id, c);
  if (Date.now() - Math.max(have.at, asked.get(k) || 0) > 30 * 60e3) { asked.set(k, Date.now()); later = later.then(() => new Promise((ok) => setTimeout(ok, 4000))).then(fresh).catch(() => {}); }
  return { total: have.items.length + 60, items: have.items.map(star) };
}
async function browseNow({ key, genre, offset = 0, limit = 24 }) {
  const { addon, type, id, anime } = find(key);
  // Every anime genre is a view of the same list, so switching between them needs no new requests.
  const k = key + '\u0001' + (anime ? '' : genre || '');
  if (!lists.has(k) || (!offset && Date.now() - lists.get(k).at > 30 * 60e3)) lists.set(k, { at: Date.now(), raw: 0, size: 0, items: [], ids: new Set(), done: false, busy: null });
  const l = lists.get(k);
  const cat = catalogs().find((c) => c.key === key);
  const page = (skip) => addons.ask(addon, 'catalog', type, id, { genre: anime ? 'Animation' : genre, skip: skip || '' }).then((r) => list(r.metas));
  const add = (metas) => {
    const before = l.ids.size;
    l.raw += metas.length;
    for (const m of metas) {
      if (!m || !m.id || !m.name || l.ids.has(m.id)) continue;
      l.ids.add(m.id);
      const c = card(m, type);
      if (!anime || c.anime) l.items.push(c);
    }
    // Filtering can leave a page nearly empty; stop after 2,000 titles rather than search forever.
    if (!cat || !cat.skip || !metas.length || l.ids.size === before || (anime && l.raw >= 2000)) l.done = true;
  };
  const more = async () => {
    if (!anime || !l.size) { const m = await page(l.raw); l.size = m.length; add(m); return; }
    const from = l.raw;
    for (const m of await Promise.all(Array.from({ length: 6 }, (_, i) => page(from + i * l.size)))) if (!l.done) add(m);
  };
  const view = () => (anime && genre ? l.items.filter((c) => c.genres.includes(genre)) : l.items);
  while (!l.done && view().length < offset + limit) {
    if (!l.busy) l.busy = more().finally(() => { l.busy = null; });
    await l.busy;
  }
  if (lists.size > 60) lists.delete(lists.keys().next().value);
  const items = view();
  return { total: items.length + (l.done ? 0 : 60), items: items.slice(offset, offset + limit).map(star) };
}

async function search(q) {
  const out = { movie: [], series: [], errors: [] };
  const got = await Promise.all(catalogs().filter((c) => c.search).map(async (c) => {
    const { addon, type, id } = find(c.key);
    try { return list((await addons.ask(addon, 'catalog', type, id, { search: q }, 12000)).metas).filter((m) => m && m.id && m.name).map((m) => card(m, type)); }
    catch (e) { out.errors.push(e.message); return []; }
  }));
  const have = new Set();
  for (const c of got.flat()) if (!have.has(c.id)) { have.add(c.id); out[c.kind].push(c); }
  out.movie = out.movie.slice(0, 60);
  out.series = out.series.slice(0, 60);
  return out;
}

// ---- details ----
async function meta(key) {
  const { type, id } = split(key);
  let err = null;
  for (const a of addons.able('meta', type, id)) {
    try {
      const { meta: m } = await addons.ask(a, 'meta', type, id);
      if (m && m.name) return m;
    } catch (e) { err = e; }
  }
  throw err || new Error('None of your add-ons have details for this title.');
}

// Specials go last, so a show starts at season 1.
const order = (n) => (n === 0 ? 1e9 : n);
function episodesOf(m, type) {
  const now = Date.now();
  const eps = list(m.videos).filter((v) => v && v.id).map((v, i) => {
    const at = Date.parse(v.released || v.firstAired || '') || 0;
    return {
      id: uid(type, v.id), s: +(v.season ?? 1), e: +(v.episode ?? v.number ?? i + 1), title: str(v.name || v.title, 200), plot: str(v.overview || v.description, 1200),
      logo: isWeb(v.thumbnail) ? v.thumbnail : '', at, soon: at > now ? at : 0, streams: list(v.streams)
    };
  }).sort((a, b) => order(a.s) - order(b.s) || a.e - b.e);
  // No date, and listed after the last one that has one: announced, but not here yet. A list without dates says nothing.
  const real = eps.filter((e) => e.s > 0); // specials have dates of their own
  if (real.some((e) => e.at)) for (let n = real.length - 1; !real[n].at; n--) real[n].tba = true;
  return eps;
}
async function episodes(key) { return episodesOf(await meta(key), split(key).type).filter((e) => !e.soon && !e.tba); }
const listOf = (m, key) => ({ eps: episodesOf(m, split(key).type), ended: schedule.ended(str(m.status, 40)), status: str(m.status, 40) });
async function listed(key) { return listOf(await meta(key), key); }

// The same for "Continue watching", which can't wait for an answer about every show each time the app opens. What was
// last heard is written down and used at once; then each is asked again quietly, and news() is told if anything differs.
const NOTED = 80;
let notes = null;
let notesT;
let news = () => {};
let checking = Promise.resolve();
let calm = Promise.resolve();
const quietly = (p) => { if (p) checking = calm = p; }; // a TV asks once its home screen is up
const heardNow = new Set(); // answered since the app opened
const asking = new Set();
const noted = () => notes || (notes = (() => { try { return JSON.parse(fs.readFileSync(store.file('lists.json'), 'utf8')) || {}; } catch { return {}; } })());
const slim = (m) => ({ status: str(m.status, 40), videos: list(m.videos).filter((v) => v && v.id).map((v) => ({ id: v.id, season: v.season, episode: v.episode, number: v.number, name: str(v.name || v.title, 200), released: v.released || v.firstAired })) });
async function hear(key) {
  const m = await meta(key);
  heardNow.add(key);
  const s = noted();
  const was = s[key] && JSON.stringify(s[key].m);
  s[key] = { at: Date.now(), m: slim(m) };
  for (const x of Object.keys(s).sort((a, b) => s[b].at - s[a].at).slice(NOTED)) delete s[x];
  clearTimeout(notesT);
  notesT = setTimeout(() => fs.promises.writeFile(store.file('lists.json.tmp'), JSON.stringify(s)).then(() => fs.promises.rename(store.file('lists.json.tmp'), store.file('lists.json'))).catch(() => {}), 3000);
  return { m, changed: was !== JSON.stringify(s[key].m) };
}
async function listedSoon(key) {
  const have = noted()[key];
  if (heardNow.has(key)) return listed(key);
  if (!have || Date.now() - have.at > 14 * 86400e3) return listOf((await hear(key)).m, key);
  if (!asking.has(key)) {
    asking.add(key);
    checking = checking.then(() => hear(key)).then((r) => { if (r.changed) news(); }, () => {}).finally(() => { asking.delete(key); });
  }
  return listOf(have.m, key);
}
const onNews = (f) => { news = f; };

// What the release schedule needs to know about a show.
async function show(key) {
  const { type, id } = split(key);
  const m = await meta(key);
  const imdb = [id, m.imdb_id, m.imdbId].find((x) => /^tt\d+$/.test(x || '')) || '';
  return { key, name: str(m.name, 200), imdb, anime: isAnime({ ...m, id }, type), status: str(m.status, 40), eps: episodesOf(m, type) };
}

const trailers = new Map();
// The same, for a title whose details may still be on their way.
const trailersFor = async (key) => { if (!trailers.has(key)) await details(key); return trailers.get(key) || { ids: [], anime: false }; };
const minutes = (r) => { const h = /(\d+)\s*h/i.exec(r || ''); const m = /(\d+)\s*(?:m|$)/i.exec(r || ''); return (h ? h[1] * 60 : 0) + (m ? +m[1] : 0); };
async function details(key) {
  const { type } = split(key);
  const m = await meta(key);
  const c = card({ ...m, id: split(key).id, type }, type);
  if (store.getState().titles[key]) remember(key); // keep the saved copy current
  const pick = store.getState().picks[key];
  const clips = require('./info').clips(m);
  trailers.set(key, { ids: clips, anime: c.anime });
  return {
    ...c, addon: true, picked: !!pick, trailer: clips.length > 0, plot: str(m.description, 3000), genre: c.genres.join(', '), cast: namesOf(m.cast).slice(0, 5).join(', '), director: namesOf(m.director).join(', '),
    runtime: minutes(m.runtime), back: isWeb(m.background) ? m.background : '', titleArt: isWeb(m.logo) ? m.logo : '',
    ...(c.kind === 'series' ? { ended: schedule.ended(str(m.status, 40)), eps: episodesOf(m, type).map(({ streams, ...e }) => e) } : {})
  };
}

// New episodes are spotted from details already loaded; refresh those quietly for next time.
const counts = new Map();
async function countEpisodes(ids) {
  const todo = ids.filter(mine).slice(0, 60);
  await calm;
  for (let i = 0; i < todo.length; i += 6) await Promise.all(todo.slice(i, i + 6).map((id) => episodes(id).then((e) => counts.set(id, e.length)).catch(() => {})));
}

// ---- streams ----
// The window gets a number for each stream and hands it back to play it; addresses stay here.
const found = new Map();
let serial = 0;

async function streamers(ref) {
  const { type, id } = split(ref.id);
  const own = (a) => !a.server; // their own server's copy comes first
  const out = addons.able('stream', type, id).sort((a, b) => own(a) - own(b)).map((a) => ({ id: a.id, name: a.manifest.name }));
  if ((await builtIn(ref)).length) out.unshift({ id: '', name: 'Included with this title' });
  return out;
}
// Some catalogs put the streams right in the details.
async function builtIn(ref) {
  if (!ref.show) return [];
  const m = await meta(ref.show).catch(() => null);
  const e = m && episodesOf(m, split(ref.show).type).find((x) => x.id === ref.id);
  return e ? e.streams : [];
}

function describe(s) {
  const web = isWeb(s.externalUrl) ? s.externalUrl : typeof s.ytId === 'string' && /^[\w-]{6,20}$/.test(s.ytId) ? `https://www.youtube.com/watch?v=${s.ytId}` : '';
  const how = isWeb(s.url) ? 'play' : web ? 'web' : '';
  const why = how ? '' : s.infoHash ? "Torrent. Homestand can't play these." : s.nzbUrl ? "Usenet file. Homestand can't play these directly." : "Homestand can't play this kind of source.";
  return { how, why, web };
}
const recent = new Map(); // coming back from the player shouldn't mean searching all over again
async function streams({ addon, ref, again }) {
  const key = addon + '\u0001' + ref.id;
  const kept = recent.get(key);
  const raw = !again && kept && Date.now() - kept.at < 5 * 60e3 ? kept.raw : await fetchStreams({ addon, ref });
  if (raw.length) recent.set(key, { at: kept && kept.raw === raw ? kept.at : Date.now(), raw });
  if (recent.size > 40) recent.delete(recent.keys().next().value);
  const pick = store.getState().picks[ref.show || ref.id];
  const hit = pick && pick.addon === addon && match(raw, pick, ref.id);
  return raw.map((x) => (hit && x.n === hit.n ? { ...x, last: true } : x));
}
async function fetchStreams({ addon, ref }) {
  const { type, id } = split(ref.id);
  let raw;
  if (!addon) raw = await builtIn(ref);
  else {
    const a = addons.all().find((x) => x.id === addon);
    if (!a) throw new Error('That add-on has been removed.');
    raw = list((await addons.ask(a, 'stream', type, id, null, 45000)).streams);
  }
  return raw.filter((s) => s && typeof s === 'object').slice(0, 400).map((s) => {
    const n = ++serial;
    const d = describe(s);
    found.set(n, { s, addon, ref, web: d.web });
    if (found.size > 6000) found.delete(found.keys().next().value);
    return { n, how: d.how, why: d.why, name: str(s.name, 300), text: str(s.description || s.title, 1500) };
  });
}

// The same list with each file's own name and size, for choosing one without the viewer (ahead.js).
const offers = async (q) => (await streams(q)).map((x) => { const { s } = found.get(x.n); const h = s.behaviorHints || {}; return { ...x, file: str(h.filename, 300), size: +h.videoSize || 0 }; });

// For the viewer to choose from, best first unless they'd rather have each add-on's own order.
async function ranked(q) {
  const order = store.load().sourceOrder;
  const l = await offers(q); // with file names and sizes, which looks.js reads as well
  return order === 'addon' ? l : require('./rank')[order === 'easy' ? 'easy' : 'best'](l, hoursOf(q.ref));
}
const hoursOf = (ref) => (ref.runtime > 10 ? ref.runtime / 60 : ref.kind === 'movie' ? 2 : 0.8);
// Choosing without the viewer keeps to what they've chosen to see (Settings, Sources), unless that leaves nothing.
function wanted(ref, l) {
  const looks = require('../renderer/looks');
  const t = store.getState().titles[ref.show || ref.id];
  return looks.allowed(l, store.load().srcSetup, looks.kindOf(ref, t && t.anime));
}
// For a TV that can't keep up with what's playing (target): another copy from the same add-on. The list it already gave is
// used, so nothing is opened here. { n, name, bytes, from: the one playing, to go back to }
async function lighter(ref, target, down) {
  if (!target || !target.pick) return null;
  const all = await offers({ addon: target.pick.addon, ref });
  const hit = match(all, target.pick, ref.id);
  const now = hit && all.find((x) => x.n === hit.n);
  if (!now) return null;
  const r = require('./rank').lighter([now, ...wanted(ref, all.filter((x) => x !== now))], now, hoursOf(ref), target.video && target.video.size, down);
  return r && { n: r.x.n, tier: r.tier, bytes: r.bytes, from: { n: now.n, tier: require('./rank').facts(now).tier, bytes: (target.video && target.video.size) || require('./rank').facts(now).bytes } };
}

const nameOf = (s) => str((s.behaviorHints && s.behaviorHints.filename) || s.description || s.title || s.name, 400);
const groupOf = (s) => str(s.behaviorHints && s.behaviorHints.bingeGroup, 400);
// Carrying on with a title: the very same file if it's still offered, or for another episode the
// matching release from the same add-on. Otherwise the viewer picks again.
function match(raw, pick, video) {
  const ok = raw.filter((x) => x.how === 'play').map((x) => ({ n: x.n, s: found.get(x.n).s }));
  const same = pick.video === video && pick.file && ok.find((x) => nameOf(x.s) === pick.file);
  return same || (pick.group && ok.find((x) => groupOf(x.s) === pick.group)) || null;
}
async function choose(ref, kept) {
  const pick = kept || store.getState().picks[ref.show || ref.id];
  if (!pick) return null;
  const raw = await streams({ addon: pick.addon, ref }).catch(() => []);
  const hit = match(raw, pick, ref.id);
  if (hit || !pick.file) return hit;
  // Chosen on another device, where that add-on may be set up differently: the same file from any other one will do.
  const { type, id } = split(ref.id);
  const rest = addons.able('stream', type, id).filter((a) => a.id !== pick.addon);
  const all = await Promise.all(rest.map((a) => Promise.race([streams({ addon: a.id, ref }).catch(() => []), new Promise((ok) => setTimeout(ok, 8000, []))])));
  for (const l of all) { const h = match(l, { ...pick, group: '' }, ref.id); if (h) return h; }
  return null;
}

// Follow redirects once and play the final address; otherwise every seek would repeat the whole lookup.
async function follow(url, headers, wait = 60000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), wait);
  try {
    // Node's own fetch here: the window's version doesn't say where a redirect ended up.
    const res = await fetch(url, { headers: { ...headers, Range: 'bytes=0-0' }, signal: ctl.signal });
    const size = +((res.headers.get('content-range') || '').match(/\/(\d+)$/) || [])[1] || 0;
    if (!res.ok && res.status !== 416) throw Object.assign(new Error(String(res.status)), { status: res.status });
    return { url: isWeb(res.url) ? res.url : url, size };
  } catch (e) {
    if (e.status) throw new Error(`This source failed with error ${e.status}. Try another one.`);
    throw new Error("This source didn't respond. Try another one.");
  } finally { clearTimeout(timer); ctl.abort(); }
}
function cleanHeaders(h) {
  const out = {};
  for (const [k, v] of Object.entries(h || {})) if (/^[\w-]+$/.test(k) && typeof v === 'string' && !/[\r\n]/.test(v) && !/^(range|host|content-length)$/i.test(k)) out[k] = v;
  return out;
}

// kept: the source to find again, in place of the one last used for this title.
// used: gets the number of the source that was tried, even when it fails. wait: how long it has to answer.
async function resolve(ref, kept, { used = {}, wait } = {}) {
  let n = ref.pick;
  if (!n) { const hit = await choose(ref, kept); n = hit && hit.n; }
  const f = n && found.get(n);
  if (!f || f.ref.id !== ref.id) throw new Error('PICK_SOURCE');
  used.n = n;
  if (!isWeb(f.s.url)) throw new Error("Homestand can't play this kind of source.");
  const hints = f.s.behaviorHints || {};
  const asked = cleanHeaders(hints.proxyHeaders && hints.proxyHeaders.request);
  const uaKey = Object.keys(asked).find((k) => /^user-agent$/i.test(k));
  const userAgent = uaKey ? asked[uaKey] : DEFAULT_UA;
  if (uaKey) delete asked[uaKey];
  const end = await follow(f.s.url, { 'User-Agent': userAgent, ...asked }, wait);
  return {
    url: end.url, userAgent, headers: asked, addon: true,
    video: { hash: str(hints.videoHash, 40), size: +hints.videoSize || end.size, file: str(hints.filename, 300), subs: list(f.s.subtitles) },
    // Remembered without the link: that can hold an account key, and expires anyway.
    pick: { addon: f.addon, video: ref.id, file: nameOf(f.s), group: groupOf(f.s) }
  };
}
// Another source after the ones that wouldn't open (tried: their numbers): from the same add-on, or else the others.
// { n, tier, bytes }, or null when there's nothing left to try.
async function another(ref, tried) {
  const was = tried.map((n) => found.get(n)).filter(Boolean);
  if (!was.length) return null;
  const rank = require('./rank');
  const names = new Set(was.map(({ s }) => str(s.behaviorHints && s.behaviorHints.filename, 300) || str(s.description || s.title, 1500) || str(s.name, 300)));
  const { type, id } = split(ref.id);
  const ids = [...new Set([was[was.length - 1].addon, ...addons.able('stream', type, id).map((a) => a.id)])];
  for (const addon of ids) {
    const all = await Promise.race([offers({ addon, ref }).catch(() => []), new Promise((ok) => setTimeout(ok, 12000, []))]);
    const left = all.filter((y) => !names.has(y.file || y.text || y.name));
    const some = wanted(ref, left);
    const x = rank.after(all.filter((y) => some.includes(y) || !left.includes(y)), names, hoursOf(ref)) || rank.after(all, names, hoursOf(ref));
    if (x) { const { tier, bytes } = rank.facts(x, hoursOf(ref)); return { n: x.n, tier, bytes }; }
  }
  return null;
}
const setPick = (ref, pick) => { store.getState().picks[ref.show || ref.id] = { ...pick, at: Date.now() }; store.saveState(); chosen(); };
let chosen = () => {};
const onPick = (f) => { chosen = f; };
const webLink = (n) => (found.get(n) || {}).web || '';

// ---- subtitles ----
// OpenSubtitles' file fingerprint: size plus the sum of the first and last 64 KB, as 64-bit numbers.
async function fingerprint({ url, userAgent, headers }, size) {
  if (!(size > 131072)) return '';
  const part = async (from) => {
    const r = await addons.net(url, { headers: { ...headers, 'User-Agent': userAgent, Range: `bytes=${from}-${from + 65535}` }, signal: AbortSignal.timeout(8000) });
    if (r.status !== 206) throw new Error('no ranges');
    return Buffer.from(await r.arrayBuffer());
  };
  const bufs = [await part(0), await part(size - 65536)];
  let sum = BigInt(size);
  for (const b of bufs) for (let i = 0; i + 8 <= b.length; i += 8) sum += b.readBigUInt64LE(i);
  return (sum & 0xffffffffffffffffn).toString(16).padStart(16, '0');
}

let offered = []; // the subtitles last listed
// what: { type, id } as add-ons know it. target: what's playing; only add-on files are fingerprinted,
// because a TV provider may count the extra connection.
async function findSubs(what, target) {
  const v = (target && target.video) || {};
  const raw = list(v.subs).map((s) => ({ ...s, from: 'Included' }));
  let more = false;
  const who = what ? addons.able('subtitles', what.type, what.id) : [];
  if (who.length) {
    const hash = v.hash || (target && target.addon ? await fingerprint(target, v.size).catch(() => '') : '');
    const extra = { videoHash: hash, videoSize: v.size || '', filename: v.file };
    // One slow add-on shouldn't hold up the others' subtitles: take what's ready after a few seconds.
    // Its answer is kept when it comes, so asking again a little later picks it up.
    const slow = (p) => Promise.race([p, new Promise((ok) => setTimeout(() => { more = true; ok([]); }, 5000))]);
    const got = await Promise.all(who.map((a) => slow((async () => {
      let r = await addons.ask(a, 'subtitles', what.type, what.id, extra, 15000).catch(() => null);
      if (!r || !list(r.subtitles).length) r = await addons.ask(a, 'subtitles', what.type, what.id, null, 15000).catch(() => null);
      return list(r && r.subtitles).map((s) => ({ ...s, from: a.manifest.name }));
    })())));
    raw.push(...got.flat());
  }
  offered = raw.filter((s) => s && isWeb(s.url)).slice(0, 600);
  return { more, list: offered.map((s, n) => ({ n, lang: str(s.lang, 40), from: s.from, title: str(s.subtitleFileName || s.movieReleaseName || s.title, 160) })) };
}

const offeredNow = () => offered.map((s) => ({ lang: str(s.lang, 40), title: str(s.subtitleFileName || s.movieReleaseName || s.title, 160), from: str(s.from, 80) }));
function parseSubs(text) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  // SRT times use a comma where WebVTT uses a dot. Split on the cue's own number and time, as some files lack blank lines.
  const v = t.replace(/^[ \t]*(\d+:\d\d:\d\d)[,.](\d{1,3})[ \t]*-->[ \t]*(\d+:\d\d:\d\d)[,.](\d{1,3}).*$/gm, '$1.$2 --> $3.$4');
  return hls.parseVtt(v).map((c) => ({ ...c, t: c.t.replace(/\{\\[^}]*\}/g, '').replace(/<\/?font[^>]*>/gi, '').trim() })).filter((c) => c.t && c.e > c.s);
}
async function loadSubs(n) {
  const s = offered[n];
  if (!s) throw new Error('Those subtitles are no longer listed.');
  let cues = [];
  try {
    const r = await addons.net(s.url, { headers: s.from === 'Included' ? cleanHeaders(s.headers) : {}, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(String(r.status));
    const b = Buffer.from(await r.arrayBuffer());
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { text = new TextDecoder('windows-1252').decode(b); }
    cues = parseSubs(text);
  } catch { /* reported below */ }
  if (!cues.length) throw new Error("Those subtitles couldn't be loaded. Try another one.");
  return cues;
}

// Something to watch next, from the latest title loved or liked: more of its genre in a catalog of its kind.
function because() {
  const { rate } = store.getState();
  const cats = catalogs().filter((c) => c.browse);
  for (const [id, r] of Object.entries(rate).sort((a, b) => (b[1].v === 'love') - (a[1].v === 'love') || b[1].ts - a[1].ts)) {
    const c = mine(id) && get(id);
    if (!c) continue;
    const type = c.anime ? 'anime' : split(id).type;
    for (const genre of c.genres.filter((g) => g !== 'Animation')) {
      const cat = cats.find((x) => x.type === type && x.genres.includes(genre));
      if (cat) return { title: `Because you ${r.v === 'love' ? 'loved' : 'liked'} ${c.name}`, id, key: cat.key, type, genre };
    }
  }
  return null;
}

// Forget titles that are no longer starred or watched.
function tidy() {
  const st = store.getState();
  const keep = new Set([...Object.keys(st.rate), ...Object.keys(st.seen), ...st.fav.movie, ...st.fav.series, ...Object.values(st.progress).map((p) => p.ref.show || p.ref.id)]);
  for (const id of Object.keys(st.titles)) if (!keep.has(id)) delete st.titles[id];
  for (const k of ['kept', 'looked', 'back']) for (const id of Object.keys(st[k])) if (!keep.has(id)) delete st[k][id];
  for (const id of Object.keys(st.picks)) if (!keep.has(id)) delete st.picks[id];
}

module.exports = { another, offeredNow, uid, meta, card, mine, split, get, remember, byIds, catalogs, browse, search, details, show, episodes, listed, listedSoon, onNews, onPick, quietly, savedLists: noted, countEpisodes, counts, streamers, streams, offers, ranked, lighter, match, resolve, setPick, webLink, findSubs, loadSubs, parseSubs, fingerprint, episodesOf, tidy, found, isAnime, because, trailersFor };
