'use strict';
// TV guide. Streams XMLTV (often 100MB+) and keeps only our channels, from 3h ago to 48h ahead.
const { request, textChunks } = require('./playlist');

const PAST = 3 * 3600e3;
const AHEAD = 48 * 3600e3;
let guide = new Map(); // channel key -> [{ s, e, t, d }]

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x?[\da-f]+|\w+);/gi, (m, c) => {
    if (c[0] !== '#') return ENT[c] || m;
    const n = c[1] === 'x' || c[1] === 'X' ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  }).trim();

function xmlTime(s) {
  const m = s.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-])?(\d\d)?:?(\d\d)?/);
  if (!m) return NaN;
  const off = m[7] ? (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +(m[9] || 0)) : 0;
  return Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - off * 60000;
}

const nameKey = (n) => n.toLowerCase().replace(/^[a-z]{2,3}\s*[|:\-]\s*/, '').replace(/\b(fhd|uhd|hd|sd|4k|hevc|1080p?|720p?)\b/g, '').replace(/[^a-z0-9]+/g, '');

// channels: [{ epg, name }]
async function loadGuide(url, src, channels, into) {
  const ids = new Set();
  const names = new Map();
  for (const c of channels) {
    if (c.epg) ids.add(c.epg.toLowerCase());
    else { const k = nameKey(c.name); if (k) names.set(k, true); }
  }
  const now = Date.now();
  const alias = new Map(); // xml id -> name key, for channels that carry no guide id
  const res = await request(url, src);
  let buf = '';
  for await (const chunk of textChunks(res)) {
    buf += chunk;
    let last = 0;
    const re = /<(programme|channel)\b([^>]*)>([\s\S]*?)<\/\1>/g;
    for (let m = re.exec(buf); m; m = re.exec(buf)) {
      last = re.lastIndex;
      if (m[1] === 'channel') {
        const id = decode((m[2].match(/\bid="([^"]*)"/) || [])[1] || '').toLowerCase();
        for (const d of m[3].matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)) {
          const k = nameKey(decode(d[1]));
          if (names.has(k)) alias.set(id, 'n:' + k);
        }
        continue;
      }
      const id = decode((m[2].match(/channel="([^"]*)"/) || [])[1] || '').toLowerCase();
      const keys = [];
      if (ids.has(id)) keys.push(id);
      if (alias.has(id)) keys.push(alias.get(id));
      if (!keys.length) continue;
      const s = xmlTime((m[2].match(/start="([^"]*)"/) || [])[1] || '');
      const e = xmlTime((m[2].match(/stop="([^"]*)"/) || [])[1] || '');
      if (!(e > now - PAST && s < now + AHEAD)) continue;
      const t = decode((m[3].match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || '');
      const st = decode((m[3].match(/<sub-title[^>]*>([\s\S]*?)<\/sub-title>/) || [])[1] || '');
      const d = decode((m[3].match(/<desc[^>]*>([\s\S]*?)<\/desc>/) || [])[1] || '').slice(0, 300);
      const p = { s, e, t: st && st !== t ? `${t}: ${st}` : t, d };
      for (const k of keys) { if (!into.has(k)) into.set(k, []); into.get(k).push(p); }
    }
    if (last) buf = buf.slice(last);
    else if (buf.length > 4e6) buf = buf.slice(-1e6); // not XMLTV, or damaged: don't grow forever
    await new Promise(setImmediate);
  }
}

function finish(map) {
  for (const [k, list] of map) {
    list.sort((a, b) => a.s - b.s);
    // Some guides list two things at once; keep the first so they don't overlap on screen.
    let end = -Infinity;
    map.set(k, list.filter((p) => { if (p.s < end - 5 * 60000) return false; end = p.e; return true; }));
  }
  guide = map;
}

const forChannel = (c) => guide.get((c.epg || '').toLowerCase()) || guide.get('n:' + nameKey(c.name)) || null;
function between(c, from, to) { return (forChannel(c) || []).filter((p) => p.e > from && p.s < to); }
function nowNext(c, at = Date.now()) {
  const l = forChannel(c);
  if (!l) return null;
  const i = l.findIndex((p) => p.e > at);
  if (i < 0) return null;
  return l[i].s <= at ? { now: l[i], next: l[i + 1] || null } : { now: null, next: l[i] };
}

module.exports = { loadGuide, finish, between, nowNext, xmlTime, nameKey, size: () => guide.size, dump: () => [...guide], restore: (a) => finish(new Map(a)) };
