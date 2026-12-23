'use strict';
// What else an actor or director has been in. IMDb's suggestions turn the name into a person, Wikidata (a free, public
// database) lists their movies and shows, and Cinemeta's search adds newer ones Wikidata hasn't caught up on.
const CINEMETA = 'https://v3-cinemeta.strem.io';
const KINDS = { movie: 'Q11424 Q202866 Q29168811 Q20650540 Q506240 Q24869', series: 'Q5398426 Q1259759 Q63952888 Q581714 Q117467246 Q526877' };

// Wikidata turns away apps that give only a bare name.
async function get(url, ms = 8000) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Homestand/1.0 (media player)', Accept: 'application/json' }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const yearOf = (v) => { const y = parseInt(v, 10); return y > 1800 ? String(y) : ''; };

// Several people can share a name, so up to three are looked up together.
async function ids(name) {
  const j = await get(`https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(fold(name))}.json`);
  return (j.d || []).filter((x) => /^nm\d+$/.test(x.id || '') && fold(x.l) === fold(name)).slice(0, 3).map((x) => x.id);
}
function query(who) {
  const types = Object.entries(KINDS).flatMap(([k, l]) => l.split(' ').map((q) => `(wd:${q} "${k}")`)).join(' ');
  return `SELECT ?who ?imdb (SAMPLE(?t) AS ?kind) (SAMPLE(?en) AS ?name) (MIN(YEAR(?d)) AS ?year) (SAMPLE(?l) AS ?links) WHERE {
 VALUES ?who { ${who.map((i) => `"${i}"`).join(' ')} } VALUES ?role { wdt:P161 wdt:P725 wdt:P57 wdt:P170 } VALUES (?c ?t) { ${types} }
 ?p wdt:P345 ?who. ?i ?role ?p; wdt:P31 ?c; wdt:P345 ?imdb; wikibase:sitelinks ?l.
 OPTIONAL { ?i rdfs:label ?en FILTER(LANG(?en) IN ("en","mul")) } OPTIONAL { ?i wdt:P577|wdt:P580 ?d } }
 GROUP BY ?who ?imdb ORDER BY DESC(?links) LIMIT 250`;
}
// The person who was in the title being looked at; otherwise the best known one with that name.
function whose(rows, who, title) {
  const by = who.map((id) => rows.filter((r) => r.who === id));
  return (title && by.find((l) => l.some((r) => r.imdb === title))) || by.find((l) => l.length) || [];
}
async function known(name, title) {
  const who = await ids(name);
  if (!who.length) return [];
  const j = await get('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query(who)), 12000);
  const rows = j.results.bindings.map((b) => ({ who: b.who.value, imdb: b.imdb.value, kind: b.kind.value, name: b.name ? b.name.value : '', year: yearOf(b.year && b.year.value) })).filter((r) => /^tt\d+$/.test(r.imdb));
  return whose(rows, who, title);
}
// Cinemeta's search matches loosely, so a title only counts when its own credits name the person.
async function named(name, have) {
  const found = (await Promise.all(['movie', 'series'].map((kind) => get(`${CINEMETA}/catalog/${kind}/top/search=${encodeURIComponent(name)}.json`)
    .then((j) => (j.metas || []).slice(0, 25).map((m, at) => ({ kind, at, m })), () => [])))).flat().filter((x) => /^tt\d+$/.test(x.m.id || ''));
  const out = await Promise.all(found.map(async ({ kind, at, m }) => {
    const row = { imdb: m.id, kind, at, name: m.name, year: yearOf(m.releaseInfo), poster: m.poster || '' };
    if (have.has(m.id)) return row;
    const full = await get(`${CINEMETA}/meta/${kind}/${m.id}.json`, 6000).then((j) => j.meta, () => null);
    return full && credited(full, name) ? { ...row, rating: +full.imdbRating || 0 } : null;
  }));
  return out.filter(Boolean);
}
const credited = (m, name) => [m.cast, m.director].flat().some((n) => fold(n) === fold(name));

// Both lists as one: well known on either comes first, and each title appears once.
function merge(a, b) {
  const all = new Map();
  a.forEach((r, i) => all.set(r.imdb, { ...r, score: 1 / (8 + i) }));
  for (const r of b) {
    const was = all.get(r.imdb);
    all.set(r.imdb, { ...was, ...r, kind: was ? was.kind : r.kind, year: r.year || (was ? was.year : ''), score: (was ? was.score : 0) + 1 / (8 + r.at) });
  }
  return [...all.values()].filter((r) => r.name).sort((x, y) => y.score - x.score).map(({ score, at, who, ...r }) => ({ ...r, poster: r.poster || `https://images.metahub.space/poster/medium/${r.imdb}/img` }));
}

const cache = new Map();
// title: the IMDb number of the title the name was pressed on, which is left out.
async function works(name, title) {
  const key = fold(name) + '|' + (title || '');
  if (!cache.has(key)) {
    let bad = null;
    const a = await known(name, title).catch((e) => { bad = e; return []; });
    const b = await named(name, new Set(a.map((r) => r.imdb)));
    const l = merge(a, b).filter((r) => r.imdb !== title);
    if (bad && !l.length) throw new Error('Couldn’t look that up. Check your internet connection and try again.');
    if (bad) return l; // half an answer: ask again next time
    if (cache.size > 100) cache.delete(cache.keys().next().value);
    cache.set(key, l);
  }
  return cache.get(key);
}
module.exports = { works, merge, whose, credited };
