'use strict';
// TV guide. Streams XMLTV (often 100MB+) and keeps only our channels, from 3h ago to 4 days ahead.
const { request, textChunks } = require('./playlist');
const area = require('./area');

const PAST = 3 * 3600e3;
const AHEAD = 96 * 3600e3;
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

const keyOf = (c) => (c.epg || '').toLowerCase() || 'n:' + nameKey(c.name);
// What to look for in a guide: ids and names, each leading to our channels' keys.
const add = (m, k, v) => { if (!k) return; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
function ownLookup(channels) {
  const ids = new Map();
  const names = new Map();
  for (const c of channels) { if (c.epg) add(ids, c.epg.toLowerCase(), keyOf(c)); else add(names, nameKey(c.name), keyOf(c)); }
  return { ids, names, name: nameKey };
}
// Another guide names channels its own way: "TBS HD (Pacific)", "KTRK-DT". Networks go by name, stations by call sign.
const ALSO = new Map(Object.entries({
  'E!': 'E! Entertainment Television', OWN: 'Oprah Winfrey Network|Oprah Winfrey Network A Feed', Oxygen: 'Oxygen True Crime', MTV: 'MTV Music Television', MTV2: 'MTV2 Music Television', UP: 'UPtv', ION: 'ION Television',
  'Start TV': 'Start TV Network', Buzzr: 'BUZZR Stream', Decades: 'Catchy Comedy', FETV: 'Family Entertainment Television', Showtime: 'Paramount with Showtime|Paramount+ with Showtime', Galavision: 'Galavision Cable Network',
  'History en Espanol': 'History Channel En Español', TBN: 'Trinity Broadcasting Network', Daystar: 'Daystar Television Network', 'BBC World North America': 'BBC News (North America)', 'Military History': 'Military History Channel', 'MTV Live': 'MTVLIVE'
}).flatMap(([label, names]) => names.split('|').map((n) => [area.networkKey(n), label])));
function netName(n) {
  const west = /\b(west|pacific)\b/i.test(n);
  const k = area.networkKey(n.replace(/\[.*?\]/g, ' ').replace(/\b(pacific|eastern|eest)\b/gi, ' '));
  const known = area.known(k) || ALSO.get(k);
  return (known ? area.networkKey(known) : k) + (west ? '/w' : '');
}
const callSign = (n) => (n.match(/^([KW][A-Z]{2,3})(?:-(?:DT|TV|HD|LD|CD))?(?:\.us_locals\d)?$/i) || [])[1]?.toUpperCase() || '';
function otherLookup(channels, stations) {
  const names = new Map();
  for (const c of channels) {
    const { country, station } = area.inspect(c);
    if (stations ? station : !station && country === 'us' && !area.isEvent(c)) add(names, stations ? station : netName(c.name), keyOf(c));
  }
  return { ids: new Map(), names, name: stations ? callSign : netName };
}

// A piece cut from a string keeps the whole string in memory, here the guide file. This makes it one of its own.
const own = (s) => (s.length > 12 ? (' ' + s).slice(1) : s);
const BLANK = /^(no (information|info|data|programm?e?s?|epg|guide)\b.*|to be announced|tba|)$/i;
const attr = (tag, n) => (tag.match(new RegExp(n + '="([^"]*)"')) || [])[1] || '';
async function loadGuide(url, src, look, into) {
  const now = Date.now();
  const found = new Map(); // id as written in the file -> our keys, or null
  for (const [id, keys] of look.ids) found.set(id, new Set(keys));
  const res = await request(url, src);
  let buf = '';
  for await (const chunk of textChunks(res)) {
    buf += chunk;
    let at = 0;
    let c = buf.indexOf('<channel ');
    let p = buf.indexOf('<programme ');
    while (c >= 0 || p >= 0) {
      const isChan = c >= 0 && (p < 0 || c < p);
      const from = isChan ? c : p;
      const close = isChan ? '</channel>' : '</programme>';
      const end = buf.indexOf(close, from);
      if (end < 0) { at = from; break; }
      const open = buf.indexOf('>', from);
      const tag = buf.slice(from, open);
      at = end + close.length;
      if (isChan) {
        c = buf.indexOf('<channel ', at);
        const id = decode(attr(tag, 'id')).toLowerCase();
        for (const d of buf.slice(open, end).matchAll(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g)) {
          const keys = look.names.get(look.name(decode(d[1])));
          if (keys) { if (!found.has(id)) found.set(id, new Set()); for (const k of keys) found.get(id).add(k); }
        }
        continue;
      }
      p = buf.indexOf('<programme ', at);
      const keys = found.get(decode(attr(tag, 'channel')).toLowerCase());
      if (!keys) continue;
      const s = xmlTime(attr(tag, 'start'));
      const e = xmlTime(attr(tag, 'stop'));
      if (!(e > now - PAST && s < now + AHEAD)) continue;
      const body = buf.slice(open + 1, end);
      const t = decode((body.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || '');
      if (BLANK.test(t)) continue; // leaves room for another guide to fill in
      const st = decode((body.match(/<sub-title[^>]*>([\s\S]*?)<\/sub-title>/) || [])[1] || '');
      const d = decode((body.match(/<desc[^>]*>([\s\S]*?)<\/desc>/) || [])[1] || '').slice(0, 300);
      const prog = { s, e, t: own(st && st !== t ? `${t}: ${st}` : t), d: own(d) };
      for (const k of keys) { if (!into.has(k)) into.set(k, []); into.get(k).push(prog); }
    }
    if (at) buf = buf.slice(at);
    else if (buf.length > 4e6) buf = buf.slice(-1e6); // not XMLTV, or damaged: don't grow forever
    await new Promise(setImmediate);
  }
}

// Puts several guides together, best first. Later ones only fill the times the earlier ones leave empty, so
// a provider whose guide drops channels from one update to the next doesn't wipe what was already known.
const SLIVER = 10 * 60000;
function merge(layers) {
  const now = Date.now();
  const out = new Map();
  for (const k of new Set(layers.flatMap((m) => [...m.keys()]))) {
    let list = [];
    for (const m of layers) {
      const l = (m.get(k) || []).filter((p) => p.e > now - PAST && p.s < now + AHEAD).sort((a, b) => a.s - b.s);
      if (!l.length) continue;
      const more = [];
      let end = -Infinity; // some guides list two things at once; keep the first so they don't overlap on screen
      let i = 0;
      for (const p of l) {
        while (i < list.length && list[i].e <= p.s) i++;
        let s = Math.max(p.s, end);
        let n = i;
        while (n < list.length && list[n].s <= s + SLIVER && list[n].e > s) s = list[n++].e;
        const e = n < list.length ? Math.min(p.e, list[n].s) : p.e;
        if (e - s < Math.min(SLIVER, p.e - p.s)) continue;
        more.push(s === p.s && e === p.e ? p : { ...p, s, e });
        end = e;
      }
      list = list.length ? list.concat(more).sort((a, b) => a.s - b.s) : more;
    }
    if (list.length) out.set(k, list);
  }
  return out;
}
const use = (map) => { guide = map; };

const forChannel = (c) => guide.get(keyOf(c)) || guide.get('n:' + nameKey(c.name)) || null;
function between(c, from, to) { return (forChannel(c) || []).filter((p) => p.e > from && p.s < to); }
function nowNext(c, at = Date.now()) {
  const l = forChannel(c);
  if (!l) return null;
  const i = l.findIndex((p) => p.e > at);
  if (i < 0) return null;
  return l[i].s <= at ? { now: l[i], next: l[i + 1] || null } : { now: null, next: l[i] };
}

module.exports = { loadGuide, ownLookup, otherLookup, merge, use, between, nowNext, xmlTime, nameKey, all: () => guide, dump: () => [...guide] };
