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

async function ask(path, { method = 'GET', body, auth = true } = {}) {
  const k = keys();
  if (!k) throw new Error('Add your Trakt Client ID first.');
  const headers = { 'Content-Type': 'application/json', 'trakt-api-version': '2', 'trakt-api-key': k.id, 'User-Agent': 'Homestand' };
  if (auth) headers.Authorization = `Bearer ${await token()}`;
  const r = await fetch(API + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  if (r.status === 401 && auth) { keep({ token: null }); tell({ signedOut: true }); throw new Error('Trakt signed this device out. Connect again in Settings.'); }
  if (!r.ok) throw Object.assign(new Error(`Trakt answered ${r.status}`), { status: r.status });
  return r.status === 204 ? null : r.json().catch(() => null);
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
  const r = await fetch(API + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify(signed(k, { refresh_token: t.refresh, client_id: k.id, redirect_uri: REDIRECT, grant_type: 'refresh_token' })) });
  if (r.status === 429 || r.status >= 500) throw new Error(`Trakt answered ${r.status}`); // its trouble, not the sign-in's: try again later
  if (!r.ok) { keep({ token: null }); tell({ signedOut: true }); throw new Error('Trakt signed this device out. Connect again in Settings.'); }
  return save(await r.json()).access;
}
function save(j) {
  const t = { access: j.access_token, refresh: j.refresh_token, expires: ((j.created_at || Date.now() / 1000) + (j.expires_in || 7776000)) * 1000 };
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
    save(await r.json());
    device = null;
    const me = await ask('/users/settings').catch(() => null);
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
  if (t && k) await fetch(API + '/oauth/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(signed(k, { token: t.access, client_id: k.id })), signal: AbortSignal.timeout(10000) }).catch(() => {});
  keep({ token: null, user: '', last: '' });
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
  queue = queue.then(() => ask(`/scrobble/${what}`, { method: 'POST', body })).catch(() => {});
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
async function sync(force) {
  if (!on()) return { changed: false };
  try {
    const act = await ask('/sync/last_activities');
    const stamp = JSON.stringify([act && act.movies, act && act.episodes]);
    if (!force && stamp === cfg().last) { keep({ at: Date.now(), error: '' }); return { changed: false }; }
    const [paused, movies, shows] = await Promise.all([ask('/sync/playback?extended=full'), ask('/sync/watched/movies'), ask('/sync/watched/shows')]);
    const entries = new Map();
    const entry = (type, x, at) => {
      const id = vod.uid(type, x.ids.imdb);
      if (!entries.has(id)) entries.set(id, { id, at, saved: false, progress: [], hide: true, card: card(type, x) });
      const en = entries.get(id);
      en.at = Math.max(en.at, at);
      return en;
    };
    for (const m of movies || []) {
      if (!m.movie || !m.movie.ids || !/^tt\d+$/.test(m.movie.ids.imdb || '')) continue;
      const at = Date.parse(m.last_watched_at) || 0;
      entry('movie', m.movie, at).progress.push({ ref: { kind: 'movie', id: vod.uid('movie', m.movie.ids.imdb) }, pos: 1, dur: 1, ts: at, done: true });
    }
    for (const s of shows || []) {
      if (!s.show || !s.show.ids || !/^tt\d+$/.test(s.show.ids.imdb || '')) continue;
      const imdb = s.show.ids.imdb;
      const en = entry('series', s.show, Date.parse(s.last_watched_at) || 0);
      for (const se of s.seasons || []) for (const ep of se.episodes || []) {
        const at = Date.parse(ep.last_watched_at) || 0;
        en.progress.push({ ref: { kind: 'episode', id: vod.uid('series', `${imdb}:${se.number}:${ep.number}`), show: en.id, s: se.number, e: ep.number }, pos: 1, dur: 1, ts: at, done: true });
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
    const n = store.merge([...entries.values()], { library: true });
    keep({ last: stamp, at: Date.now(), error: '' });
    if (n.watched) tell({ synced: n.watched });
    return { changed: n.watched > 0, n: n.watched };
  } catch (e) {
    keep({ at: Date.now(), error: e.message });
    throw e;
  }
}
// Every 15 minutes while open, and soon after starting.
function begin(send) {
  tell = send || tell;
  setTimeout(() => sync().catch(() => {}), 8000);
  setInterval(() => sync().catch(() => {}), 15 * 60e3).unref?.();
}

module.exports = { start, wait, cancel, disconnect, status, progress, stopped, marked, sync, begin, item };
