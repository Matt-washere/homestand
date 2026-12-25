'use strict';
// Trakt: tells it what's watched here, and brings back what was watched elsewhere (another PC, a TV, Stremio).
// Only movies and episodes with IMDb numbers, which is what add-ons use. Live TV isn't sent.
// It needs a Trakt "app" of the user's own (trakt.tv/oauth/applications): its Client ID goes in settings.trakt.
// Newer Trakt apps have no secret (they're "PKCE" apps); the sign-in with a code works without one.
const store = require('./store');
const vod = require('./vod');

const built0 = (() => { try { return JSON.parse(process.env.HOMESTAND_TRAKT || 'null'); } catch { return null; } })();
const API = process.env.HOMESTAND_TRAKT_API || (built0 && built0.api) || 'https://api.trakt.tv'; // api: only for testing against a pretend Trakt
const REDIRECT = 'urn:ietf:wg:oauth:2.0:oob';
// A build can come with the codes already in (the TV's private build): { id, secret? }.
const built = built0;

const cfg = () => store.load().trakt || {};
const keys = () => { const t = cfg(); return t.id ? { id: t.id, secret: t.secret || '' } : built && built.id ? built : null; };
// The secret is sent only by apps that have one.
const signed = (k, o) => (k.secret ? { ...o, client_secret: k.secret } : o);
const keep = (patch) => store.save({ trakt: { ...cfg(), ...patch } });
let tell = () => {};
// Waiting for Trakt can outlast a profile's turn. Whatever comes back after that isn't for the one watching now.
const still = (me) => { if (store.getState() !== me) throw Object.assign(new Error('Someone else is watching now.'), { switched: true }); };

async function ask(path, { method = 'GET', body, auth = true, pages } = {}) {
  const k = keys();
  const me = store.getState();
  if (!k) throw new Error('Add your Trakt Client ID first.');
  const headers = { 'Content-Type': 'application/json', 'trakt-api-version': '2', 'trakt-api-key': k.id, 'User-Agent': 'Homestand' };
  if (auth) headers.Authorization = `Bearer ${await token()}`;
  still(me);
  const r = await fetch(API + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  still(me);
  if (r.status === 401 && auth) { keep({ token: null }); tell({ signedOut: true }); throw new Error('Trakt signed this device out. Connect again in Settings.'); }
  if (!r.ok) throw Object.assign(new Error(`Trakt answered ${r.status}`), { status: r.status });
  if (pages) pages.count = +r.headers.get('x-pagination-page-count') || 1;
  const j = r.status === 204 ? null : await r.json().catch(() => null);
  still(me);
  return j;
}
// Everything finished since then (or ever), newest first. It comes 250 at a time.
async function finished(since) {
  const pages = {};
  const q = (n) => `/sync/history?${since ? `start_at=${new Date(since).toISOString()}&` : ''}limit=250&page=${n}`;
  const out = [...((await ask(q(1), { pages })) || [])];
  for (let n = 2; n <= Math.min(pages.count, 200); n++) out.push(...((await ask(q(n))) || []));
  return out;
}
// A renewal can be used only once, so requests made at the same time share it.
let renewing = null;
async function token() {
  const t = cfg().token;
  if (!t) throw new Error('Not connected to Trakt.');
  if (Date.now() < t.expires - 3600e3) return t.access;
  renewing = renewing || renew(t).finally(() => { renewing = null; });
  return renewing;
}
async function renew(t) {
  const k = keys();
  const me = store.getState();
  const who = store.who();
  const r = await fetch(API + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify(signed(k, { refresh_token: t.refresh, client_id: k.id, redirect_uri: REDIRECT, grant_type: 'refresh_token' })) });
  if (r.status === 429 || r.status >= 500) throw new Error(`Trakt answered ${r.status}`); // its trouble, not the sign-in's: try again later
  if (!r.ok) { still(me); keep({ token: null }); tell({ signedOut: true }); throw new Error('Trakt signed this device out. Connect again in Settings.'); }
  const j = await r.json();
  if (store.who() === who) return save(j).access;
  // The old sign-in is used up, so the new one has to be kept for the one it belongs to.
  const { trakts } = store.load();
  if (trakts && trakts[who]) store.save({ trakts: { ...trakts, [who]: { ...trakts[who], trakt: { ...trakts[who].trakt, token: tokenOf(j) } } } });
  return still(me);
}
const tokenOf = (j) => ({ access: j.access_token, refresh: j.refresh_token, expires: ((j.created_at || Date.now() / 1000) + (j.expires_in || 7776000)) * 1000 });
function save(j) {
  const t = tokenOf(j);
  keep({ token: t });
  return t;
}

// ---- connecting: a code shown here, typed in at trakt.tv/activate ----
let device = null;
async function start() {
  const k = keys();
  if (!k) throw new Error('Add your Trakt Client ID first.');
  const r = await fetch(API + '/oauth/device/code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: k.id }), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Trakt didn’t accept those app codes.' : `Trakt answered ${r.status}`);
  const j = await r.json();
  device = { code: j.device_code, every: Math.max(5, j.interval || 5) * 1000, until: Date.now() + (j.expires_in || 600) * 1000 };
  return { code: j.user_code, url: j.verification_url || 'https://trakt.tv/activate', minutes: Math.round((j.expires_in || 600) / 60) };
}
// Asks until the code has been entered. Resolves with the Trakt user's name.
async function wait() {
  const d = device;
  const k = keys();
  while (d && device === d && Date.now() < d.until) {
    await new Promise((ok) => setTimeout(ok, d.every));
    if (device !== d) break;
    const r = await fetch(API + '/oauth/device/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify(signed(k, { code: d.code, client_id: k.id })) }).catch(() => null);
    if (!r || r.status === 400) continue; // not entered yet
    if (r.status === 429) { d.every += 1000; continue; }
    if (r.status !== 200) { device = null; throw new Error({ 401: k.secret ? 'Trakt didn’t accept the Client Secret.' : 'Trakt wants a Client Secret for this app.', 404: 'That code wasn’t recognised.', 409: 'That code was already used.', 410: 'The code ran out. Try again.', 418: 'Access was denied on Trakt.' }[r.status] || `Trakt answered ${r.status}`); }
    const j = await r.json();
    if (device !== d) break;
    save(j);
    device = null;
    const mine = store.getState();
    const me = await ask('/users/settings').catch(() => null);
    still(mine);
    keep({ user: (me && me.user && (me.user.name || me.user.username)) || 'your account', last: '' });
    sync(true).catch(() => {});
    return cfg().user;
  }
  if (device === d) { device = null; throw new Error('The code ran out. Try again.'); }
  throw new Error('cancelled');
}
function cancel() { device = null; }
async function disconnect() {
  const t = cfg().token;
  const k = keys();
  const me = store.getState();
  if (t && k) await fetch(API + '/oauth/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(signed(k, { token: t.access, client_id: k.id })), signal: AbortSignal.timeout(10000) }).catch(() => {});
  still(me);
  keep({ token: null, user: '', last: '', lists: '' });
  sentAt = 0;
}
const on = () => !!(keys() && cfg().token);
const status = () => ({ keys: !!keys(), built: !!(built && built.id) && !cfg().id, on: on(), user: cfg().user || '', at: cfg().at || 0, error: cfg().error || '' });

// ---- what's being watched here ----
// ref -> what Trakt calls it, or null when it has no IMDb number.
function item(ref, imdbOf) {
  if (!ref || ref.kind === 'live') return null;
  const w = vod.mine(ref.id) ? vod.split(ref.id) : imdbOf(ref);
  if (!w) return null;
  const [id, s, e] = String(w.id).split(':');
  if (!/^tt\d+$/.test(id)) return null;
  if (ref.kind === 'movie' || w.type === 'movie') return { movie: { ids: { imdb: id } } };
  const season = +(s ?? ref.s), number = +(e ?? ref.e);
  return season >= 0 && number > 0 ? { show: { ids: { imdb: id } }, episode: { season, number } } : null;
}
let playing = null; // { body, pct }
function progress(e, imdbOf) {
  if (!on()) return;
  const body = item(e.ref, imdbOf);
  if (!body || !(e.dur > 0)) return;
  const pct = Math.min(100, Math.max(0, (e.pos / e.dur) * 100));
  const key = JSON.stringify(body);
  if (!playing || playing.key !== key) {
    if (playing) scrobble('stop', playing);
    playing = { key, body, pct };
    scrobble('start', playing);
  } else playing.pct = pct;
}
// Stopped before 80%, Trakt keeps the place to carry on from; past it, the title counts as watched.
function stopped() { if (playing) { scrobble('stop', playing); playing = null; } }
// One at a time, so a quick stop and start can't arrive the wrong way round.
let queue = Promise.resolve();
function scrobble(what, p) {
  const body = { ...p.body, progress: Math.round(p.pct * 100) / 100 };
  const me = store.getState();
  queue = queue.then(() => still(me) || ask(`/scrobble/${what}`, { method: 'POST', body })).catch(() => {});
}
// Marked as watched or not by hand.
function marked(refs, yes, imdbOf) {
  if (!on()) return;
  const movies = [], shows = new Map();
  for (const ref of refs) {
    const b = item(ref, imdbOf);
    if (!b) continue;
    if (b.movie) { movies.push(b.movie); continue; }
    const id = b.show.ids.imdb;
    if (!shows.has(id)) shows.set(id, { ids: { imdb: id }, seasons: new Map() });
    const ss = shows.get(id).seasons;
    if (!ss.has(b.episode.season)) ss.set(b.episode.season, []);
    ss.get(b.episode.season).push({ number: b.episode.number });
  }
  const show = [...shows.values()].map((x) => ({ ids: x.ids, seasons: [...x.seasons].map(([number, episodes]) => ({ number, episodes })) }));
  if (movies.length || show.length) ask(yes ? '/sync/history' : '/sync/history/remove', { method: 'POST', body: { movies, shows: show } }).catch(() => {});
}

// ---- bringing back what was watched elsewhere ----
const poster = (imdb) => `https://images.metahub.space/poster/medium/${imdb}/img`;
const card = (type, x) => vod.card({ id: x.ids.imdb, type, name: x.title, year: x.year, poster: poster(x.ids.imdb) }, type);
const DAY = 864e5;
const RECENT = 14 * DAY;
const DEEP = 2; // raised when the whole history has to be read again: Trakt's list of watched shows stopped saying which episodes
let going = null; // the sync under way, shared by whoever asks meanwhile
function sync(force) {
  if (!on()) return Promise.resolve({ changed: false });
  if (going) return force && !going.force ? going.done.catch(() => {}).then(() => sync(true)) : going.done;
  const mine = { force: !!force };
  going = mine;
  mine.done = run(force).finally(() => { if (going === mine) going = null; });
  return mine.done;
}
async function run(force) {
  const me = store.getState();
  try {
    const { last, good, deep, all } = cfg();
    // What's newest is small and comes first, all asked for together: where things were stopped, and what was finished lately.
    // It's used even when Trakt says nothing has changed, so nothing missed once stays missed. The whole history can be
    // long, so it follows, once a day at most. The first time there's only the whole history.
    const [act, paused, lately] = await Promise.all([ask('/sync/last_activities'), ask('/sync/playback?extended=full'), last ? finished((good || Date.now() - RECENT) - DAY) : null]);
    const stamp = JSON.stringify([act && act.movies, act && act.episodes]);
    let n = 0;
    if (last) {
      n = take({ paused, lately });
      if (n) tell({ synced: n });
      early({ changed: n > 0 });
    }
    const picks = share((act && act.lists && act.lists.updated_at) || 'none');
    const whole = force || !last || deep !== DEEP || (stamp !== last && !(Date.now() - all < DAY));
    const more = whole ? take({ paused, lately: await finished(), first: !last }) : 0;
    keep({ last: stamp, at: Date.now(), good: Date.now(), error: '', ...(whole ? { deep: DEEP, all: Date.now() } : {}) });
    if (more) tell({ synced: more });
    await picks;
    return { changed: n + more > 0, n: n + more };
  } catch (e) {
    if (e.switched || store.getState() !== me) throw e;
    keep({ at: Date.now(), error: e.message });
    throw e;
  }
}
// Puts Trakt's lists with what's known here. Gives how many movies and episodes that changed.
function take({ paused, lately, first }) {
    const entries = new Map();
    // A title followed here, or watched elsewhere lately, belongs on "Continue watching" with its next episode. Old history doesn't.
    const known = new Set(Object.values(store.getState().progress).map((p) => p.ref.show || p.ref.id));
    const entry = (type, x, at) => {
      const id = vod.uid(type, x.ids.imdb);
      if (!entries.has(id)) entries.set(id, { id, at, saved: false, progress: [], hide: !known.has(id) && (first || at < Date.now() - RECENT), card: card(type, x) });
      const en = entries.get(id);
      en.at = Math.max(en.at, at);
      return en;
    };
    for (const w of lately || []) {
      const at = Date.parse(w.watched_at) || 0;
      if (w.type === 'movie' && w.movie && /^tt\d+$/.test((w.movie.ids || {}).imdb || '')) entry('movie', w.movie, at).progress.push({ ref: { kind: 'movie', id: vod.uid('movie', w.movie.ids.imdb) }, pos: 1, dur: 1, ts: at, done: true });
      else if (w.type === 'episode' && w.show && w.episode && /^tt\d+$/.test((w.show.ids || {}).imdb || '')) {
        const en = entry('series', w.show, at);
        const { season: s, number: e } = w.episode;
        en.progress.push({ ref: { kind: 'episode', id: vod.uid('series', `${w.show.ids.imdb}:${s}:${e}`), show: en.id, s, e }, pos: 1, dur: 1, ts: at, done: true });
      }
    }
    // Part-watched: these go on "Continue watching", at the same place. A length known here beats Trakt's running time.
    const here = store.getState().progress;
    const len = (id, mins) => (here[id] && here[id].dur > 1 ? here[id].dur : mins * 60);
    const same = (id, pct) => here[id] && here[id].dur > 1 && Math.abs(here[id].pos / here[id].dur - pct) < 0.01; // this device's own report, back again
    for (const p of paused || []) {
      const at = Date.parse(p.paused_at) || Date.now();
      const pct = Math.max(0, Math.min(100, +p.progress || 0)) / 100;
      if (p.type === 'movie' && p.movie && /^tt\d+$/.test(p.movie.ids.imdb || '')) {
        const mid = vod.uid('movie', p.movie.ids.imdb);
        const dur = len(mid, +p.movie.runtime || 0);
        if (!dur || same(mid, pct)) continue;
        const en = entry('movie', p.movie, at);
        en.hide = false;
        en.progress.push({ ref: { kind: 'movie', id: en.id }, title: p.movie.title, pos: pct * dur, dur, ts: at, done: false });
      } else if (p.type === 'episode' && p.show && p.episode && /^tt\d+$/.test(p.show.ids.imdb || '')) {
        const { season: s, number: e, title } = p.episode;
        const eid = vod.uid('series', `${p.show.ids.imdb}:${s}:${e}`);
        const dur = len(eid, +p.episode.runtime || +p.show.runtime || 0);
        if (!dur || same(eid, pct)) continue;
        const en = entry('series', p.show, at);
        en.hide = false;
        en.progress.push({ ref: { kind: 'episode', id: vod.uid('series', `${p.show.ids.imdb}:${s}:${e}`), show: en.id, s, e }, title: p.show.title, sub: `S${s} E${e}${title ? ' · ' + title : ''}`, pos: pct * dur, dur, ts: at, done: false });
      }
    }
    return entries.size ? store.merge([...entries.values()], { library: true }).watched : 0;
}
// ---- the source last played for each title, for the viewer's other devices ----
// Trakt has no place for this, so it's written in the description of a private list of theirs. Only made when they turn
// it on (settings.sharePicks); a device that finds the list joins in, unless it was turned off there. Names of files, never links.
const LIST = 'Homestand';
const ABOUT = 'Homestand keeps the source you last played for each title here, for your other devices.';
const MOST = 40;
const short = (id) => String(id).replace(/^a\|/, '');
function readPicks(text) {
  const out = new Map();
  let j;
  try { j = JSON.parse(String(text || '').slice(String(text || '').indexOf('{'))); } catch { return out; }
  const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  for (const [k, v] of Object.entries(j || {}).slice(0, 200)) if (/^[\w-]{1,20}\|[\w:.-]{1,80}$/.test(k) && Array.isArray(v) && v[0] > 0 && s(v[1], 40)) out.set('a|' + k, { at: v[0] * 1000, addon: s(v[1], 40), video: v[2] ? 'a|' + s(v[2], 200) : 'a|' + k, file: s(v[3], 300), group: s(v[4], 300) });
  return out;
}
const writePicks = (all) => ABOUT + '\n' + JSON.stringify(Object.fromEntries([...all].sort((a, b) => b[1].at - a[1].at).slice(0, MOST).map(([k, p]) => [short(k), [Math.round(p.at / 1000), p.addon, p.video === k ? '' : short(p.video), p.file, p.group]])));
// When a source was chosen. Ones from before this was kept: when that very episode or movie was watched.
const chosenAt = (p) => p.at || (store.getState().progress[p.video] || {}).ts || 0;
let shared = Promise.resolve();
let sentAt = 0; // local choices up to here are on the list
function share(lists) { shared = shared.then(() => doShare(lists)).catch(() => 0); return shared; }
// lists: when Trakt says a list last changed; left out after a source was chosen here. Gives how many came in.
async function doShare(lists) {
  const want = store.load().sharePicks;
  if (!on() || want === false) return 0;
  const { picks } = store.getState();
  const orders = require('./orders'); // the watch orders they follow are kept there too
  const theirs = new Map(orders.out());
  const mine = [...Object.entries(picks).filter(([k, p]) => p && p.addon && k.startsWith('a|')), ...theirs];
  const due = mine.some(([, p]) => chosenAt(p) > sentAt);
  if (lists ? lists === cfg().lists && !due : !due) return 0;
  const list = ((await ask('/users/me/lists')) || []).find((l) => l && l.name === LIST && l.privacy === 'private');
  if (!list && !want) { if (lists) keep({ lists }); return 0; }
  if (list && !want) store.save({ sharePicks: true });
  const all = readPicks(list && list.description);
  let n = 0;
  for (const [k, p] of all) {
    if (k.startsWith(orders.PRE)) { if (p.at > ((theirs.get(k) || {}).at || 0) + 999 && orders.take(k, p)) { theirs.delete(k); n++; } }
    else if (p.at > (picks[k] ? chosenAt(picks[k]) : 0) + 999) { picks[k] = p; n++; }
  }
  if (n) store.saveState();
  let more = false;
  for (const [k, p] of mine) { const at = chosenAt(p); if (at && (picks[k] || theirs.get(k)) === p && at > ((all.get(k) || {}).at || 0) + 999) { all.set(k, { ...p, at }); more = true; } }
  if (!list) await ask('/users/me/lists', { method: 'POST', body: { name: LIST, description: writePicks(all), privacy: 'private', display_numbers: false, allow_comments: false } });
  else if (more) await ask('/users/me/lists/' + list.ids.trakt, { method: 'PUT', body: { description: writePicks(all) } });
  sentAt = Math.max(sentAt, ...mine.map(([, p]) => chosenAt(p)));
  if (lists) keep({ lists });
  if (n) tell({ lists: true });
  return n;
}
let shareT;
function picked() { clearTimeout(shareT); shareT = setTimeout(() => share(), 3000); }

// Settles once the newest things from Trakt are in (or there's nothing to wait for): a TV keeps its logo up until then.
let early = () => {};
const fresh = new Promise((ok) => { early = ok; });
// Looks now, unless that was done in the last minute. The network can take a moment to come back after sleep.
let looked = 0;
async function look() {
  if (!on() || Math.abs(Date.now() - looked) < 60e3) return;
  looked = Date.now();
  for (const wait of [1500, 3000, 6000, 12000, 0]) {
    try { await sync(); return; } catch (e) { if (e.status || e.switched || !on() || !wait) return; }
    await new Promise((ok) => setTimeout(ok, wait));
  }
}
// As the app starts, every 15 minutes while it's open, and whenever the viewer comes back to it (look).
function begin(send) {
  tell = send || tell;
  look().finally(() => early({ changed: false }));
  setInterval(() => sync().catch(() => {}), 15 * 60e3).unref?.();
}

// ---- profiles (profiles.js) ----
// Before someone else's turn: says where this one stopped, and waits a little for that to arrive.
async function leave() {
  cancel();
  stopped();
  clearTimeout(shareT);
  await Promise.race([Promise.all([queue, renewing]).catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
}
function arrive() {
  playing = going = renewing = null;
  queue = Promise.resolve();
  shared = Promise.resolve();
  sentAt = looked = 0;
  look();
}

module.exports = { leave, arrive, start, wait, cancel, disconnect, status, progress, stopped, marked, sync, begin, look, fresh, item, picked, readPicks, writePicks };
