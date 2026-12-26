'use strict';
// Where an episode's intro, recap and end credits are, for the "Skip intro" button. Chapters named in the file come
// first (the desktop reads them); otherwise IntroDB, a free community list of timings by IMDb number and episode. Anime
// has a list of its own as well, AniSkip (anime.js).
const API = 'https://api.introdb.app/segments';
const cache = new Map(); // 'tt123:1:2' -> answer, for this run of the app

// Chapter titles that mark a part worth skipping.
const KINDS = [['recap', /\b(recap|previously|last time)\b/i], ['intro', /\b(intro|opening|title sequence|main titles?|theme song)\b|^\s*op\s*\d*\s*$/i], ['outro', /\b(credits|ending|outro|end titles?)\b|^\s*ed\s*\d*\s*$/i]];
function fromChapters(chapters, duration) {
  const out = {};
  for (const c of chapters || []) {
    const kind = (KINDS.find(([, re]) => re.test(c.title || '')) || [])[0];
    if (!kind || out[kind] || !(c.e > c.s)) continue;
    if (kind === 'intro' && c.e - c.s > 300) continue; // a whole first act called "Opening"
    if (kind === 'outro' && duration > 0 && c.s < duration * 0.6) continue;
    out[kind] = { s: c.s, e: c.e };
  }
  return out;
}

const part = (x) => (x && x.end_sec > x.start_sec ? { s: +x.start_sec, e: +x.end_sec } : null);
async function lookup(imdb, season, episode) {
  const key = `${imdb}:${season}:${episode}`;
  if (cache.has(key)) return cache.get(key);
  let out = {};
  try {
    const r = await fetch(`${API}?imdb_id=${imdb}&season=${season}&episode=${episode}`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const j = await r.json();
      out = Object.fromEntries(['intro', 'recap', 'outro'].map((k) => [k, part(j[k])]).filter(([, v]) => v));
    }
  } catch { /* offline or slow: no button this time */ }
  cache.set(key, out);
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return out;
}

// what: { type, id: 'tt123:1:2' } or null. online: whether IntroDB may be asked.
async function find({ what, chapters, duration, online }) {
  const own = fromChapters(chapters, duration);
  if (own.intro && own.recap) return own;
  const [imdb, s, e] = String((what && what.id) || '').split(':');
  if (!online || !what || what.type !== 'series' || !/^tt\d{7,8}$/.test(imdb) || !(+s >= 1) || !(+e >= 1)) return own;
  return { ...(await lookup(imdb, +s, +e)), ...own };
}

// The file's own chapters win, then AniSkip's timings from a copy of the very same length, then IntroDB, then the rest.
function merged(own, db, ani) {
  const out = {};
  for (const k of ['intro', 'recap', 'outro']) { const p = own[k] || (ani[k] && ani[k].sure ? ani[k] : db[k] || ani[k]); if (p) out[k] = p; }
  // There's more after the ending song, so its start isn't when to offer the next episode.
  if (ani.ending && !own.outro) { delete out.outro; out.ending = ani.ending; }
  return out;
}

// Every part moved by the same amount: the viewer's copy starts its intro earlier or later than the one timed online.
// Ones known to be right for this copy (sure) stay.
const shifted = (parts, by) => (by ? Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.sure ? v : { s: Math.max(0, v.s + by), e: Math.max(0, v.e + by) }])) : parts);

module.exports = { find, fromChapters, merged, shifted };
