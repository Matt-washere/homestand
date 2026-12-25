// Looks up every title in orders.txt and writes src/main/orders.json. Anything not found exactly is listed, and nothing is written.
import fs from 'node:fs';
const here = new URL('.', import.meta.url); const B = 'https://v3-cinemeta.strem.io/';
const get = async (u) => { for (let i = 0; i < 3; i++) { try { const r = await fetch(B + u, { signal: AbortSignal.timeout(12000) }); if (r.ok) return await r.json(); } catch { /* again */ } } return {}; };
const plain = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/^the /, '').replace(/[^a-z0-9]+/g, '');
// Named differently there: "type name (year)" -> IMDb number
const FIX = JSON.parse(fs.existsSync(new URL('orders-fix.json', here)) ? fs.readFileSync(new URL('orders-fix.json', here), 'utf8') : '{}');
const out = []; const jobs = []; const bad = [];
for (const line of fs.readFileSync(new URL('orders.txt', here), 'utf8').split(/\r?\n/)) {
  if (!line.trim() || line[0] === '#') continue;
  if (line[0] === '=') { const [id, name, words, note] = line.slice(1).split('|').map((x) => x.trim()); out.push({ id, name, words: words.split(',').map((w) => w.trim()), ...(note && { note }), items: [] }); continue; }
  const m = /^(tv )?(.+) \((\d{4})\)(?: s(\d+)(?:-(\d+))?)?$/.exec(line.trim()); if (!m) { bad.push('not understood: ' + line); continue; }
  const it = { k: m[1] ? 'series' : 'movie', n: m[2], y: +m[3], ...(m[4] && { s: [+m[4], +(m[5] || m[4])] }) }; out.at(-1).items.push(it); jobs.push(it);
}
const known = new Map();
async function find(it) {
  const key = `${it.k} ${it.n} (${it.y})`; if (known.has(key)) return known.get(key);
  const p = (async () => {
    let id = FIX[key];
    if (!id) {
      const all = ((await get(`catalog/${it.k}/top/search=${encodeURIComponent(it.n)}.json`)).metas || []).map((x) => ({ id: x.imdb_id || x.id, name: x.name, year: parseInt(x.releaseInfo, 10) }));
      const hit = all.find((x) => plain(x.name) === plain(it.n) && Math.abs(x.year - it.y) <= 1);
      if (!hit) { bad.push(`${key}  ->  ${all.slice(0, 4).map((x) => `${x.id} ${x.name} (${x.year})`).join('; ') || 'nothing'}`); return null; }
      id = hit.id;
    }
    const { meta } = await get(`meta/${it.k}/${id}.json`);
    if (!meta || Math.abs(parseInt(meta.releaseInfo || meta.year, 10) - it.y) > 1) { bad.push(`${key}  ->  ${id} is ${meta ? meta.name + ' ' + meta.releaseInfo : 'missing'}`); return null; }
    return { id, meta };
  })(); known.set(key, p); return p;
}
let next = 0; await Promise.all(Array.from({ length: 10 }, async () => { while (next < jobs.length) { const it = jobs[next++]; const f = await find(it); if (!f) continue; it.id = f.id; const v = it.s && (f.meta.videos || []).find((x) => x.season === it.s[0] && x.episode === 1); it.d = String((v && v.released) || f.meta.released || it.y + '-06-01').slice(0, 10); } }));
if (bad.length) { console.log(bad.length + ' to look at:\n' + bad.join('\n')); if (!process.argv.includes('--anyway')) process.exit(1); }
fs.writeFileSync(new URL('../src/main/orders.json', here), '[\n' + out.map((o) => JSON.stringify({ ...o, items: o.items.map(({ id, k, n, y, s, d }) => ({ id, k, n, y, ...(s && { s }), d })) })).join(',\n') + '\n]\n'); console.log(out.length, 'orders,', jobs.length, 'titles');
