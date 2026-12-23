'use strict';
// Movie/show details: the playlist's own info first, then Cinemeta (public, no key) to fill the gaps.
const catalog = require('./catalog');
const pl = require('./playlist');
const store = require('./store');

const cache = new Map();
const getJson = async (u) => {
  const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
};
const clean = (n) => n.replace(/^[A-Z0-9+]{2,6}\s*[|:\-–]\s+/, '').replace(/[[(].*?[\])]/g, ' ').replace(/\b(4k|uhd|hdr|1080p|720p|multi|dubbed|subbed)\b/gi, ' ').replace(/\s+/g, ' ').trim();
const norm = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');

async function lookup(kind, name, year, imdb) {
  const id = await identify(kind, name, year, imdb);
  return id ? fetchMeta(kind, id) : null;
}
async function identify(kind, name, year, imdb) {
  if (imdb) return imdb; // the playlist told us exactly which title it is
  const title = clean(name);
  const { metas = [] } = await getJson(`https://v3-cinemeta.strem.io/catalog/${kind}/top/search=${encodeURIComponent(title)}.json`);
  const same = metas.filter((m) => norm(m.name) === norm(title));
  const yr = (m) => parseInt(m.releaseInfo || m.year, 10);
  // An exact title is required; a wrong description is worse than none.
  const hit = year ? same.find((m) => Math.abs(yr(m) - +year) <= 1) : same[0];
  return hit ? hit.id : '';
}

// The YouTube ids of a title's trailers, from Cinemeta-style details.
const clips = (m) => [...new Set([...[].concat(m?.trailerStreams || []).map((t) => t && t.ytId), ...[].concat(m?.trailers || []).map((t) => t && t.source)].filter((t) => typeof t === 'string' && /^[\w-]{6,20}$/.test(t)))].slice(0, 10);
// For a title from the playlist, which says nothing about trailers itself.
const found = new Map();
async function trailers(kind, id) {
  const it = catalog.get(id);
  if (!it || !['movie', 'series'].includes(kind) || !store.load().fetchInfo) return { ids: [], anime: false };
  if (found.has(id)) return found.get(id);
  const imdb = await identify(kind, it.name, it.year, it.imdb);
  const m = imdb ? (await getJson(`https://v3-cinemeta.strem.io/meta/${kind}/${imdb}.json`)).meta : null;
  const l = { ids: clips(m), anime: !!m && (m.genres || m.genre || []).includes('Animation') && /japan/i.test(m.country || '') };
  found.set(id, l);
  return l;
}

async function fetchMeta(kind, id) {
  const { meta: m } = await getJson(`https://v3-cinemeta.strem.io/meta/${kind}/${id}.json`);
  return m && {
    plot: m.description || '', genre: (m.genres || m.genre || []).join(', '), cast: (m.cast || []).slice(0, 5).join(', '),
    director: [].concat(m.director || []).join(', '), rating: +m.imdbRating || 0, runtime: parseInt(m.runtime, 10) || 0,
    back: m.background || '', poster: m.poster || '', year: String(parseInt(m.releaseInfo || m.year, 10) || ''),
    eps: (m.videos || []).map((v) => ({ s: v.season, e: v.episode || v.number, title: v.name || v.title || '', plot: v.overview || v.description || '', logo: v.thumbnail || '' }))
  };
}

async function details(kind, id) {
  const it = catalog.get(id);
  if (!it) throw new Error('That title is no longer in your playlist.');
  const base = { ...catalog.card(it, kind), plot: it.plot || '', genre: it.genre || '', cast: it.cast || '', back: it.back || '' };
  if (it.imdb && store.load().fetchInfo) base.titleArt = `https://images.metahub.space/logo/medium/${it.imdb}/img`;
  if (kind === 'series') base.eps = (await catalog.episodes(id)).map(({ url, xid, ext, ...e }) => e);
  if (cache.has(id)) return merge(base, cache.get(id));
  let extra = {};
  if (kind === 'movie' && it.xid) extra = await pl.xtreamMovieInfo(catalog.sourceOf(id), it.xid).catch(() => ({}));
  const first = merge(base, extra);
  const needsMore = !first.plot || !first.back || (kind === 'series' && base.eps.some((e) => !e.title));
  if (needsMore && store.load().fetchInfo) {
    const more = await lookup(kind, it.name, it.year, it.imdb).catch(() => null);
    if (more) extra = merge(extra, more);
  }
  cache.set(id, extra);
  return merge(base, extra);
}

function merge(a, b) {
  const r = { ...a };
  for (const [k, v] of Object.entries(b)) if (k !== 'eps' && !r[k] && v) r[k] = v;
  if (b.poster && !a.logo) r.logo = b.poster;
  if (a.eps && b.eps) {
    const m = new Map(b.eps.map((e) => [e.s + 'x' + e.e, e]));
    r.eps = a.eps.map((e) => { const x = m.get(e.s + 'x' + e.e) || {}; return { ...e, title: e.title || x.title || '', plot: e.plot || x.plot || '', logo: e.logo || x.logo || '' }; });
  } else if (b.eps) r.eps = a.eps || b.eps;
  return r;
}
// What the release schedule needs to know about a playlist show, which lists only what's already out.
async function show(id) {
  const it = catalog.get(id);
  if (!it) throw new Error('That title is no longer in your playlist.');
  if (!store.load().fetchInfo) throw new Error('Turn on "Look up posters, genres and descriptions" in Settings to see release dates for playlist shows.');
  const imdb = await identify('series', it.name, it.year, it.imdb);
  const { meta: m } = imdb ? await getJson(`https://v3-cinemeta.strem.io/meta/series/${imdb}.json`) : {};
  if (!m) throw new Error("There's no release information for this show.");
  const eps = (m.videos || []).map((v) => ({ s: +(v.season ?? 1), e: +(v.episode ?? v.number ?? 0), title: v.name || v.title || '', at: Date.parse(v.released || v.firstAired || '') || 0 }));
  return { key: id, name: m.name, imdb, anime: (m.genres || m.genre || []).includes('Animation') && /japan/i.test(m.country || ''), status: m.status || '', eps };
}
// The playlist's own copies of these titles ({ imdb, kind, name, year }), in the same order.
function inPlaylist(l) {
  const out = [];
  for (const kind of ['movie', 'series']) {
    const want = new Map();
    l.forEach((r, at) => { if (r.kind === kind) { want.set(r.imdb, { r, at }); const k = norm(r.name); if (k) want.set(k, [...(want.get(k) || []), { r, at }]); } });
    for (const it of catalog.all(kind)) {
      const y = +it.year || it.yr || 0;
      const hit = it.imdb ? want.get(it.imdb) : (want.get(norm(clean(it.name))) || []).find(({ r }) => y && r.year && Math.abs(y - r.year) <= 1);
      if (hit) out.push({ at: hit.at, c: { ...catalog.card(it, kind), kind } });
    }
  }
  return out.sort((a, b) => a.at - b.at).map((x) => x.c);
}
module.exports = { details, show, clean, clips, trailers, inPlaylist };
