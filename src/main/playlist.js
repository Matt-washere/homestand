'use strict';
// Reads the two common playlist types (M3U links and Xtream Codes logins) into one shape:
//   { live: [...], movie: [...], series: [...], epgUrls: [...], account }
const crypto = require('crypto');
const zlib = require('zlib');
const { Readable } = require('stream');

const VOD_EXT = /\.(mp4|mkv|avi|m4v|mov|wmv|webm|flv|mpg|mpeg|divx)$/i;
const EPISODE = /^(.*?)[\s.\-–|:(\[]*\bS(\d{1,4})[\s.\-_]*E(\d{1,4})\b[\s.\-–|:)\]]*(.*)$/i;
const DEFAULT_UA = 'Homestand/1.0';

const hash = (s) => crypto.createHash('sha1').update(s).digest('base64url').slice(0, 14);
const headers = (src) => ({ 'User-Agent': src.userAgent || DEFAULT_UA });

// Never let a login leak into an error message or log line.
function redact(s) {
  return String(s)
    .replace(/(username|password|token)=[^&\s]+/gi, '$1=***')
    .replace(/(https?:\/\/[^/\s]+)\/\S*/gi, '$1/…');
}

// A download may take as long as it likes while data keeps coming, but one that goes quiet is given up on.
// Otherwise a connection lost while a TV slept would be waited for forever, and nothing would be refreshed again.
let QUIET = 45000;
let LONGEST = 20 * 60e3; // nor does one that only trickles go on for ever
function lively(res, url, ctl) {
  if (!res.body) return res;
  const rd = res.body.getReader();
  const until = Date.now() + LONGEST;
  const body = new ReadableStream({
    async pull(c) {
      let timer;
      const quiet = new Promise((_, bad) => { timer = setTimeout(() => bad(new Error(`${redact(url)} stopped sending partway through`)), QUIET); });
      try {
        const { done, value } = await Promise.race([rd.read(), quiet]);
        if (!done && Date.now() > until) throw new Error(`${redact(url)} was taking too long`);
        if (done) c.close(); else c.enqueue(value);
      } catch (e) { ctl.abort(); c.error(e); } finally { clearTimeout(timer); }
    },
    cancel() { ctl.abort(); }
  });
  return new Response(body, { status: res.status, headers: res.headers });
}

async function request(url, src, timeout = 60000) {
  let res;
  // The timer only covers connecting; big playlists are allowed to take a while to download.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try { res = await fetch(url, { headers: headers(src), signal: ctl.signal }); }
  catch (e) {
    const why = e.name === 'AbortError' ? 'timed out' : (e.cause && e.cause.code) || e.message;
    throw new Error(`Couldn't reach ${redact(url)} (${why})`);
  } finally { clearTimeout(timer); }
  if (!res.ok) throw Object.assign(new Error(`${redact(url)} answered with error ${res.status}`), { status: res.status });
  return lively(res, url, ctl);
}

// Text chunks from a response, un-gzipping when the body itself is a .gz file.
async function* textChunks(res) {
  const it = Readable.fromWeb(res.body)[Symbol.asyncIterator]();
  const first = await it.next();
  if (first.done) return;
  const head = Buffer.from(first.value);
  const body = Readable.from((async function* () {
    yield head;
    for (let n = await it.next(); !n.done; n = await it.next()) yield Buffer.from(n.value);
  })());
  const gz = head[0] === 0x1f && head[1] === 0x8b;
  let out = body;
  if (gz) {
    out = zlib.createGunzip();
    body.on('error', (e) => out.destroy(e));
    body.pipe(out);
  }
  const dec = new TextDecoder();
  for await (const c of out) yield dec.decode(c, { stream: true });
}

function parseExtinf(line) {
  // The title starts at the first comma outside quotes, so titles may contain commas.
  let q = false;
  let cut = -1;
  for (let i = 8; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (c === ',' && !q) { cut = i; break; }
  }
  if (cut < 0) cut = line.lastIndexOf(',');
  const attrs = {};
  for (const m of line.slice(0, cut < 0 ? undefined : cut).matchAll(/([\w-]+)="([^"]*)"/g)) attrs[m[1].toLowerCase()] = m[2];
  const title = cut < 0 ? '' : line.slice(cut + 1).trim();
  return {
    name: title || attrs['tvg-name'] || 'Untitled',
    tvgId: attrs['tvg-id'] || '',
    logo: attrs['tvg-logo'] || '',
    group: attrs['group-title'] || '',
    type: attrs['tvg-type'] || '',
    imdb: (line.match(/="(tt\d{5,})"/) || [])[1] || ''
  };
}

const splitYear = (name) => {
  // Only "(1999)", "[1999]" or "- 1999" count, so "Wonder Woman 1984" keeps its name.
  const m = name.match(/^(.+?)\s*(?:[([]((?:19|20)\d{2})[)\]]|\s[-–]\s*((?:19|20)\d{2}))\s*$/);
  return m ? { title: m[1].trim(), year: m[2] || m[3] } : { title: name, year: '' };
};

// kind: 'auto' or a section the user picked for this link.
function classify(e, kind, listUrl) {
  if (kind === 'live' || kind === 'movie') return kind;
  const ep = EPISODE.test(e.name);
  if (kind === 'auto' && e.type) {
    if (/^live|^channel/i.test(e.type)) return 'live';
    if (/^(movie|vod|series|tv-?shows?|episode)/i.test(e.type)) return ep ? 'series' : 'movie';
  }
  if (kind === 'series') return ep ? 'series' : 'movie';
  let p = e.url;
  try { p = new URL(e.url).pathname; } catch { /* keep raw */ }
  if (/\/live\//i.test(p)) return 'live';
  const vod = VOD_EXT.test(p) || /\/(movies?|series|vod)\//i.test(p);
  if (vod) return ep ? 'series' : 'movie';
  // Ambiguous address (.m3u8, no extension): let the playlist link itself hint.
  const hint = listUrl.toLowerCase();
  if (ep && /(series|shows?|episodes?|tv-?shows?)/.test(hint)) return 'series';
  if (/movies?/.test(hint)) return 'movie';
  return 'live';
}

// Some providers cut long lists into pages: .../tvshows, .../tvshows/2, .../tvshows/3
function nextPage(url) {
  const u = new URL(url);
  const m = u.pathname.match(/^(.*)\/(\d{1,3})$/);
  u.pathname = m ? `${m[1]}/${+m[2] + 1}` : `${u.pathname.replace(/\/$/, '')}/2`;
  return u.href;
}
// A list that stops on an exact thousand was almost certainly cut off there.
const looksCut = (n) => n >= 1000 && n % 1000 === 0;
const MAX_PAGES = 500;

// liveOnly: movies and shows come from somewhere else, so only channels are read.
async function loadM3U(src, onProgress = () => {}, liveOnly = false) {
  const out = { live: [], movie: [], series: [], epgUrls: [], account: null };
  const shows = new Map();
  const seen = new Map(); // id -> item, so a title listed under several categories appears in each
  let total = 0;

  const links = src.urls.map((x) => x.url);
  for (const { url: first, kind = 'auto' } of src.urls) {
    if (liveOnly && (kind === 'movie' || kind === 'series')) continue;
    let url = first;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const before = total;
      let n;
      try { n = await readList(url, kind, page > 1); }
      catch (e) {
        if (page === 1) throw e;
        if (e.status === 404 || e.notList) break; // no such page: that was the end
        try { n = await readList(url, kind, true); }
        catch { out.warning = `Only part of this playlist loaded: page ${page} of one list didn't respond. Use Update now to try again.`; break; }
      }
      if (!looksCut(n) || (page > 1 && total === before)) break;
      url = nextPage(url);
      if (links.includes(url)) break; // the user listed the pages themselves
    }
  }

  async function readList(listUrl, kind, extra) {
    const res = await request(listUrl, src);
    let entries = 0;
    let pending = null;
    let sawHeader = false;

    const handle = (raw) => {
      const line = raw.trim();
      if (!line) return;
      if (line.startsWith('#EXTM3U') || line.startsWith('﻿#EXTM3U')) {
        sawHeader = true;
        const m = line.match(/(?:x-tvg-url|url-tvg)="([^"]+)"/i);
        if (m) out.epgUrls.push(...m[1].split(',').map((s) => s.trim()).filter(Boolean));
      } else if (line.startsWith('#EXTINF')) {
        sawHeader = true;
        pending = parseExtinf(line);
      } else if (line.startsWith('#EXTGRP:') && pending && !pending.group) {
        pending.group = line.slice(8).trim();
      } else if (!line.startsWith('#') && pending) {
        const e = { ...pending, url: line };
        pending = null;
        entries++;
        if (/^[#=*\-_\s]{3,}/.test(e.name)) return; // "##### USA #####" divider rows
        add(e, kind, listUrl);
      }
    };

    let tail = '';
    for await (const chunk of textChunks(res)) {
      const lines = (tail + chunk).split('\n');
      tail = lines.pop();
      for (const l of lines) handle(l);
      onProgress(total);
      await new Promise(setImmediate); // keep the window responsive on huge lists
    }
    handle(tail);
    if (!sawHeader) {
      if (extra) throw Object.assign(new Error('not a list'), { notList: true });
      throw new Error(`${redact(listUrl)} didn't return an M3U playlist. Check the link.`);
    }
    return entries;
  }

  function add(e, kind, listUrl) {
    const type = classify(e, kind, listUrl);
    const cat = e.group || 'Other';
    const id = src.id + hash(type + e.url.split('?')[0] + (e.url.split('?')[0] === e.url ? '' : e.name));
    if (seen.has(id)) {
      const it = seen.get(id);
      if (it && it.cat !== cat && !(it.more || []).includes(cat)) (it.more = it.more || []).push(cat);
      return;
    }
    seen.set(id, null);
    total++;
    if (liveOnly && type !== 'live') return;
    if (type === 'live') {
      out.live.push({ id, name: e.name, logo: e.logo, cat, epg: e.tvgId, url: e.url });
      seen.set(id, out.live[out.live.length - 1]);
    } else if (type === 'movie') {
      const { title, year } = splitYear(e.name);
      out.movie.push({ id, name: title, year, logo: e.logo, cat, url: e.url, imdb: e.imdb || undefined });
      seen.set(id, out.movie[out.movie.length - 1]);
    } else {
      const [, show, s, n, epTitle] = e.name.match(EPISODE);
      const { title, year } = splitYear(show.trim() || 'Untitled');
      const key = title.toLowerCase() + '|' + year;
      // Some lists give every show a category of its own, which makes thousands of categories.
      const ownGroup = cat.toLowerCase() === show.trim().toLowerCase() || cat.toLowerCase() === title.toLowerCase();
      let item = shows.get(key);
      if (!item) {
        item = { id: src.id + hash('series' + key), name: title, year, logo: e.logo, cat: ownGroup ? (year ? `TV Shows ${year}` : 'Other') : cat, imdb: e.imdb || undefined, eps: [] };
        shows.set(key, item);
        out.series.push(item);
      }
      item.eps.push({ id, s: +s, e: +n, title: epTitle.trim(), logo: e.logo, url: e.url });
    }
  }
  for (const s of out.series) s.eps.sort((a, b) => a.s - b.s || a.e - b.e);
  return out;
}

// ---- Xtream Codes ----
function xtreamBase(src) {
  let h = (src.host || '').trim();
  if (!/^https?:\/\//i.test(h)) h = 'http://' + h;
  return new URL(h).origin;
}
const creds = (s) => `username=${encodeURIComponent(s.username)}&password=${encodeURIComponent(s.password)}`;

async function xtreamCall(src, action, params = '') {
  const url = `${xtreamBase(src)}/player_api.php?${creds(src)}${action ? '&action=' + action : ''}${params}`;
  const res = await request(url, src);
  try { return await res.json(); }
  catch { throw new Error(`${xtreamBase(src)} isn't answering like an Xtream server`); }
}

async function loadXtream(src, onProgress = () => {}, liveOnly = false) {
  const info = await xtreamCall(src, '');
  const u = info && info.user_info;
  if (!u || Number(u.auth) === 0) throw new Error('The server rejected that username and password.');
  if (u.status && !/active|trial/i.test(u.status)) throw new Error(`This account is marked "${u.status}" by the provider.`);
  const account = { status: u.status, expires: u.exp_date ? +u.exp_date * 1000 : null, max: +u.max_connections || null };

  // One at a time: some panels throttle parallel calls. A provider may offer only some sections.
  const arr = async (a) => { const r = await xtreamCall(src, a); return Array.isArray(r) ? r : []; };
  const cats = async (a) => new Map((await arr(a).catch(() => [])).map((c) => [String(c.category_id), c.category_name]));
  const optional = async (a) => arr(a).catch(() => []);
  const lc = await cats('get_live_categories');
  const ls = await arr('get_live_streams');
  onProgress(ls.length);
  const mc = liveOnly ? new Map() : await cats('get_vod_categories');
  const ms = liveOnly ? [] : await optional('get_vod_streams');
  onProgress(ls.length + ms.length);
  const sc = liveOnly ? new Map() : await cats('get_series_categories');
  const ss = liveOnly ? [] : await optional('get_series');
  onProgress(ls.length + ms.length + ss.length);

  const inOrder = (list, map) => {
    const order = new Map([...map.values()].map((n, i) => [n, i]));
    return list.sort((a, b) => (order.get(a.cat) ?? 1e9) - (order.get(b.cat) ?? 1e9));
  };
  const str = (v) => (v == null ? '' : String(v));
  return {
    account,
    epgUrls: [`${xtreamBase(src)}/xmltv.php?${creds(src)}`],
    live: inOrder(ls.filter((x) => !/^[#=*\-_\s]{3,}/.test(str(x.name))).map((x) => ({
      id: `${src.id}l${x.stream_id}`, name: str(x.name), logo: str(x.stream_icon),
      cat: lc.get(String(x.category_id)) || 'Other', epg: str(x.epg_channel_id), xid: x.stream_id
    })), lc),
    movie: inOrder(ms.map((x) => {
      const t = splitYear(str(x.name));
      return {
        id: `${src.id}m${x.stream_id}`, name: t.title, year: str(x.year) || t.year, logo: str(x.stream_icon),
        cat: mc.get(String(x.category_id)) || 'Other', rating: +x.rating || 0, added: +x.added || 0,
        xid: x.stream_id, ext: x.container_extension || 'mp4'
      };
    }), mc),
    series: inOrder(ss.map((x) => {
      const t = splitYear(str(x.name));
      return {
        id: `${src.id}s${x.series_id}`, name: t.title, year: str(x.releaseDate || x.release_date).slice(0, 4) || t.year,
        logo: str(x.cover), cat: sc.get(String(x.category_id)) || 'Other', rating: +x.rating || 0,
        added: +x.last_modified || 0, plot: str(x.plot), genre: str(x.genre), cast: str(x.cast),
        back: str([].concat(x.backdrop_path || [])[0]), xid: x.series_id
      };
    }), sc)
  };
}

function xtreamUrl(src, kind, xid, ext) {
  const dir = { live: 'live', movie: 'movie', episode: 'series' }[kind];
  return `${xtreamBase(src)}/${dir}/${encodeURIComponent(src.username)}/${encodeURIComponent(src.password)}/${xid}.${ext}`;
}

async function xtreamMovieInfo(src, xid) {
  const r = await xtreamCall(src, 'get_vod_info', `&vod_id=${xid}`);
  const i = (r && r.info) || {};
  return {
    plot: i.plot || i.description || '', genre: i.genre || '', cast: i.cast || i.actors || '', director: i.director || '',
    rating: +i.rating || 0, runtime: Math.round((+i.duration_secs || 0) / 60), back: [].concat(i.backdrop_path || [])[0] || ''
  };
}

async function xtreamEpisodes(src, seriesId, xid) {
  const r = await xtreamCall(src, 'get_series_info', `&series_id=${xid}`);
  const groups = Array.isArray(r.episodes) ? r.episodes : Object.values(r.episodes || {});
  return groups.flat().map((e) => {
    const m = String(e.title || '').match(EPISODE);
    return {
      id: `${seriesId}e${e.id}`, s: +e.season || 0, e: +e.episode_num || 0, title: m ? m[4].trim() : String(e.title || ''),
      logo: (e.info && e.info.movie_image) || '', plot: (e.info && e.info.plot) || '', xid: e.id, ext: e.container_extension || 'mp4'
    };
  }).sort((a, b) => a.s - b.s || a.e - b.e);
}

const loadSource = (src, cb, liveOnly) => (src.type === 'xtream' ? loadXtream(src, cb, liveOnly) : loadM3U(src, cb, liveOnly));

module.exports = {
  setQuiet: (ms) => { QUIET = ms; }, // for tests
  loadSource, loadM3U, loadXtream, xtreamUrl, xtreamMovieInfo, xtreamEpisodes,
  nextPage, parseExtinf, classify, splitYear, request, textChunks, redact, EPISODE, DEFAULT_UA
};
