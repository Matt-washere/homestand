'use strict';
// Two things for anime: which episodes are filler or a recap, and where an episode's opening, ending and recap are.
// MyAnimeList numbers each part of a show from 1, while add-ons go by IMDb and seasons, so a public list of which is
// which (Fribb's anime-lists) comes first. Filler comes from Tenrai (MyAnimeList's data) and timings from AniSkip.
const fs = require('fs');
const store = require('./store');

const LIST = 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-full.json';
const TENRAI = 'https://api.tenrai.org/v1/anime';
const ANISKIP = 'https://api.aniskip.com/v2/skip-times';
const DAY = 86400e3;
const HEAD = { 'User-Agent': 'Homestand/1.0 (media player)', Accept: 'application/json' };

const readJson = (n) => { try { return JSON.parse(fs.readFileSync(store.file(n), 'utf8')); } catch { return null; } };
let writing = Promise.resolve(); // one at a time, as they share a temporary file
const writeJson = (n, v) => { writing = writing.then(async () => { await fs.promises.writeFile(store.file(n + '.tmp'), JSON.stringify(v)); await fs.promises.rename(store.file(n + '.tmp'), store.file(n)); }).catch(() => {}); };
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, ms = 9000) {
  const r = await fetch(url, { headers: HEAD, signal: AbortSignal.timeout(ms) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

// ---- which MyAnimeList entries make up a show ----
// The list is 7 MB, so it's read a piece at a time and only the few numbers needed are kept.
function reader(each) {
  let depth = 0, quoted = false, skip = false, from = -1, text = '';
  return (chunk) => {
    let i = text.length;
    text += chunk;
    for (; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (skip) { skip = false; continue; }
      if (quoted) { if (c === 92) skip = true; else if (c === 34) quoted = false; continue; }
      if (c === 34) quoted = true;
      else if (c === 123) { if (!depth++) from = i; } else if (c === 125 && depth && !--depth) { try { each(JSON.parse(text.slice(from, i + 1))); } catch { /* one bad entry */ } from = -1; }
    }
    text = from < 0 ? '' : text.slice(from);
    if (from > 0) from = 0;
  };
}
// An entry as [MyAnimeList number, season (null when the show isn't split into seasons), episodes before it in that season]
function keep(map, x) {
  if (!x || !x.mal_id || !['TV', 'ONA', 'SPECIAL', 'OVA'].includes(x.type)) return;
  const s = x.season && Number.isInteger(x.season.tvdb) ? x.season.tvdb : null;
  if (s === 0 || (s === null && x.type !== 'TV' && x.type !== 'ONA')) return; // extras, which a show's own numbers don't count
  const off = (x.episode_offset && +x.episode_offset.tvdb) || 0;
  for (const id of [].concat(x.imdb_id || [])) if (/^tt\d+$/.test(id)) (map[id] ??= []).push([x.mal_id, s, off]);
}

let known = null;
let fetching = null;
let missed = 0;
async function fetchList() {
  const r = await fetch(LIST, { headers: { ...HEAD, ...(known && known.tag ? { 'If-None-Match': known.tag } : {}) }, signal: AbortSignal.timeout(60000) });
  if (r.status === 304) { known.at = Date.now(); writeJson('anime.json', known); return; }
  if (!r.ok) throw new Error(String(r.status));
  const map = {};
  const read = reader((x) => keep(map, x));
  const dec = new TextDecoder();
  for await (const part of r.body) { read(dec.decode(part, { stream: true })); await new Promise(setImmediate); }
  if (Object.keys(map).length < 500) throw new Error('short list');
  known = { at: Date.now(), tag: r.headers.get('etag') || '', map };
  writeJson('anime.json', known);
}
async function entries(imdb) {
  known = known || readJson('anime.json');
  if ((!known || Date.now() - known.at > 7 * DAY) && !fetching && Date.now() - missed > 5 * 60e3) fetching = fetchList().catch(() => { missed = Date.now(); }).finally(() => { fetching = null; });
  if (!known && fetching) await fetching; // an old list will do while a newer one is on its way
  return (known && known.map[imdb]) || [];
}

// Where an episode is on MyAnimeList: { mal, n }. eps: the show's episodes in order, as { s, e }.
function place(list, eps, s, e) {
  if (!(s > 0) || !(e > 0)) return null;
  const own = list.filter((x) => x[1] === s && x[2] < e).sort((a, b) => b[2] - a[2])[0];
  if (own) return { mal: own[0], n: e - own[2] };
  const whole = list.filter((x) => x[1] === null);
  if (whole.length !== 1) return null; // several, and nothing to tell them apart by
  const i = eps.filter((x) => x.s > 0).findIndex((x) => x.s === s && x.e === e);
  if (i >= 0) return { mal: whole[0][0], n: i + 1 };
  return s === 1 ? { mal: whole[0][0], n: e } : null;
}

// ---- filler and recaps ----
let shows = null; // MyAnimeList number -> { at, eps: [[number, day it aired, 'filler' | 'recap' | '']] }
const busy = new Map();
const KEEP = 150;
// It turns away anyone asking quickly, so one page at a time, and again after a pause when told to wait.
let line = Promise.resolve();
const inTurn = (url) => {
  const mine = line.then(async () => { for (let n = 1; ; n++) { try { return await get(url); } catch (e) { if (n > 3) throw e; await rest(1500 * n); } } });
  line = mine.catch(() => {}).then(() => rest(150));
  return mine;
};
async function fetchEps(mal) {
  const eps = [];
  for (let page = 1, more = true; more && page <= 20; page++) {
    const j = await inTurn(`${TENRAI}/${mal}/episodes?page=${page}`);
    if (!j || !Array.isArray(j.data)) break;
    for (const x of j.data) eps.push([+x.mal_id, Math.floor(Date.parse(x.aired || '') / DAY) || 0, x.filler ? 'filler' : x.recap ? 'recap' : '']);
    more = !!(j.pagination && j.pagination.has_next_page);
  }
  return eps;
}
async function epsOf(mal) {
  shows = shows || readJson('filler.json') || {};
  const have = shows[mal];
  // Something still coming out changes from week to week; the rest hardly ever does.
  const latest = have && have.eps.length ? have.eps[have.eps.length - 1][1] * DAY : 0;
  if (have && Date.now() - have.at < (Date.now() - latest < 60 * DAY ? 3 : 45) * DAY) return have.eps;
  if (!busy.has(mal)) {
    busy.set(mal, fetchEps(mal).then((eps) => {
      shows[mal] = { at: Date.now(), eps };
      for (const k of Object.keys(shows).sort((a, b) => shows[b].at - shows[a].at).slice(KEEP)) delete shows[k];
      writeJson('filler.json', shows);
      return eps;
    }).finally(() => busy.delete(mal)));
  }
  return busy.get(mal).catch(() => (have ? have.eps : []));
}
// The days have to agree, so a show numbered another way isn't given labels meant for other episodes.
function markOf(eps, n, at) {
  const day = at ? Math.floor(at / DAY) : 0;
  const hit = eps.find((x) => x[0] === n);
  if (hit && (!day || !hit[1] || Math.abs(hit[1] - day) <= 3)) return hit[2];
  const same = day ? eps.filter((x) => x[1] && Math.abs(x[1] - day) <= 1) : [];
  return same.length === 1 ? same[0][2] : '';
}
const loose = (list) => list.filter((x) => x[1] === null).slice(0, 5).map((x) => x[0]);
function byDay(eps, at) { const day = at ? Math.floor(at / DAY) : 0; const l = day ? eps.filter((x) => x[1] && Math.abs(x[1] - day) <= 1) : []; return l.length === 1 ? l[0][0] : 0; }
// show: { imdb, eps: [{ id, s, e, at }] } -> { episode id: 'filler' | 'recap' }
async function marks({ imdb, eps }) {
  const out = {};
  const list = /^tt\d+$/.test(imdb || '') ? await entries(imdb) : [];
  if (!list.length) return out;
  const spots = eps.map((e) => [e, place(list, eps, e.s, e.e)]).filter(([, p]) => p);
  // Listed in several parts with no seasons given: the day an episode came out says which part it's in.
  if (!spots.length) for (const mal of loose(list)) { const from = await epsOf(mal); for (const e of eps) { const n = byDay(from, e.at); if (n) spots.push([e, { mal, n }]); } }
  for (const mal of new Set(spots.map(([, p]) => p.mal))) {
    const from = await epsOf(mal);
    for (const [e, p] of spots) if (p.mal === mal) { const m = markOf(from, p.n, e.at); if (m) out[e.id] = m; }
  }
  // Nearly everything marked means the numbers don't fit, not that the whole show can be skipped.
  return eps.length > 12 && Object.keys(out).length > eps.length * 0.7 ? {} : out;
}

// ---- openings, endings and recaps ----
const SURE = 2.5; // seconds: a copy this close in length starts everything at the same moment
const cache = new Map();
function parts(j, duration) {
  const by = {};
  for (const r of (j && j.found && j.results) || []) {
    const k = { op: 'intro', ed: 'outro', recap: 'recap' }[r.skipType];
    const i = r.interval || {};
    if (!k || !(i.endTime - i.startTime >= 5) || i.endTime - i.startTime > 300) continue;
    const off = Math.abs((+r.episodeLength || 0) - duration);
    if (!by[k] || off < by[k].off) by[k] = { s: +i.startTime, e: +i.endTime, off };
  }
  const out = {};
  for (const [k, p] of Object.entries(by)) {
    if (k === 'outro' && (p.s < duration * 0.5 || p.s > duration)) continue;
    // There's more after the ending song: offer to skip just the song, rather than the next episode.
    const name = k === 'outro' && p.off <= SURE && duration - p.e > 15 ? 'ending' : k;
    out[name] = { s: Math.max(0, p.s), e: Math.min(p.e, duration || p.e), sure: p.off <= SURE };
  }
  return out;
}
async function skip({ imdb, s, e, eps, duration }) {
  if (!/^tt\d+$/.test(imdb || '') || !(duration > 0)) return {};
  const list = await entries(imdb);
  let at = place(list, eps || [], s, e);
  const it = !at && s > 0 && (eps || []).find((x) => x.s === s && x.e === e);
  if (it) for (const mal of loose(list)) { const n = byDay(await epsOf(mal), it.at); if (n) { at = { mal, n }; break; } }
  if (!at) return {};
  const key = `${at.mal}:${at.n}`;
  if (!cache.has(key)) {
    const types = ['op', 'ed', 'recap'].map((t) => `types=${t}`).join('&');
    const ask = (len) => get(`${ANISKIP}/${at.mal}/${at.n}?${types}&episodeLength=${len}`, 6000);
    // Timings for a copy of this length first, then anyone's.
    cache.set(key, (async () => { const near = await ask(Math.round(duration * 1000) / 1000); return near && near.found ? near : ask(0); })());
    cache.get(key).catch(() => cache.delete(key));
    if (cache.size > 200) cache.delete(cache.keys().next().value);
  }
  return parts(await cache.get(key).catch(() => null), duration);
}

module.exports = { marks, skip, place, parts, markOf, reader, keep };
