'use strict';
// Titles suggested while a search is typed: popular ones first, so "fan" finds Fantastic Four.
// The popular list is Cinemeta's (a public movie database, also a starter add-on); IMDb's own suggestions fill in the rest.
const vod = require('./vod');

const CINEMETA = 'https://v3-cinemeta.strem.io';
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
let popular = null; // { at, list: [{ type, m, w }] }

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Homestand' }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
// Most watched first, refreshed twice a day.
async function loadPopular() {
  if (popular && Date.now() - popular.at < 12 * 3600e3) return popular.list;
  const pages = [];
  for (const type of ['movie', 'series']) for (const skip of [0, 100, 200, 300, 400]) pages.push(get(`${CINEMETA}/catalog/${type}/top${skip ? `/skip=${skip}` : ''}.json`).then((j) => (j.metas || []).map((m) => ({ type, m }))).catch(() => []));
  const seen = new Set();
  const list = [];
  for (const p of await Promise.all(pages)) for (const x of p) {
    if (!x.m || !/^tt\d+$/.test(x.m.id || '') || seen.has(x.m.id)) continue;
    seen.add(x.m.id);
    list.push({ ...x, w: words(x.m.name) });
  }
  // Movies and shows interleaved by rank, so neither crowds out the other.
  const movies = list.filter((x) => x.type === 'movie'), shows = list.filter((x) => x.type === 'series');
  const mixed = [];
  for (let i = 0; i < Math.max(movies.length, shows.length); i++) { if (movies[i]) mixed.push(movies[i]); if (shows[i]) mixed.push(shows[i]); }
  if (mixed.length) popular = { at: Date.now(), list: mixed };
  return mixed;
}
const card = (type, m) => vod.card({ ...m, type, poster: m.poster || `https://images.metahub.space/poster/medium/${m.id}/img` }, type);

// Up to 12 cards. Every word typed must start a word of the title.
async function suggest(q) {
  const want = words(q);
  if (!want.length || fold(q).trim().length < 2) return [];
  const out = [];
  const have = new Set();
  const add = (type, m) => { if (!have.has(m.id) && out.length < 12) { have.add(m.id); out.push(card(type, m)); } };
  const list = await loadPopular().catch(() => []);
  for (const x of list) if (want.every((w) => x.w.some((t) => t.startsWith(w)))) add(x.type, x.m);
  if (out.length < 8) {
    // IMDb's suggestion list, for titles that aren't among the most popular.
    const key = fold(q).trim().replace(/\s+/g, '_').slice(0, 60);
    const j = await get(`https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(key)}.json`).catch(() => null);
    for (const d of (j && j.d) || []) {
      if (!/^tt\d+$/.test(d.id || '')) continue;
      const type = d.qid === 'movie' || d.qid === 'tvMovie' ? 'movie' : /^tv(Series|MiniSeries)$/.test(d.qid || '') ? 'series' : null;
      if (type) add(type, { id: d.id, name: d.l, releaseInfo: d.y ? String(d.y) : '', poster: d.i && d.i.imageUrl ? d.i.imageUrl.replace(/\._V1_.*\.jpg$/, '._V1_QL75_UX300_.jpg') : '' });
    }
  }
  return out;
}
module.exports = { suggest };
