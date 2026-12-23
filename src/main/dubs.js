'use strict';
// Anime trailers come in Japanese and dubbed, and the lists they come from don't say which is which. Their
// titles on YouTube usually do, so those are looked up (YouTube's public oEmbed, no key) to put dubs first.
const names = new Map(); // id -> { title, by }
async function name(id) {
  if (names.has(id)) return names.get(id);
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`, { signal: AbortSignal.timeout(2000) });
    const j = r.ok ? await r.json() : {}; // refused: it's private, gone, or can't be shown elsewhere
    const n = { title: String(j.title || ''), by: String(j.author_name || ''), zoom: cover(j.width, j.height) };
    names.set(id, n);
    return n;
  } catch { return { title: '', by: '', zoom: 1 }; } // offline or slow; ask again next time
}
// How much to enlarge a trailer that isn't widescreen so it covers a widescreen space, without YouTube's black
// strips. One that's much narrower or wider than that is left whole.
function cover(w, h) {
  const r = (w / h) / (16 / 9);
  const z = r > 1 ? r : 1 / r;
  return z > 1.03 && z < 1.45 ? Math.round(z * 100) / 100 : 1;
}
const zooms = async (ids) => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, (await name(id)).zoom])));
// Higher is more likely to be in English.
function score({ title, by }) {
  if (/\bsub(s|bed|titled|titles)?\b/i.test(title)) return -1;
  if (/\b(simul)?dub(bed)?\b/i.test(title)) return 3;
  if (/\benglish\b/i.test(title)) return 2;
  if (/\bdubs?\b/i.test(by)) return 1; // a channel for dubs
  return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(title) ? -2 : 0;
}
// The same ids, dubs first; otherwise in the order they came.
async function first(ids) {
  if (ids.length < 2) return ids;
  const n = await Promise.all(ids.map(name));
  return ids.map((id, i) => ({ id, i, s: score(n[i]) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.id);
}
module.exports = { first, score, cover, zooms };
