'use strict';
// Adaptive (HLS) movies and episodes. One link fans out into many video qualities, audio versions and
// subtitle tracks. ffmpeg would open every one of them before playing, which is slow and can get the
// server to refuse us, so we read the menu here and open only what's being watched.

// userAgent: a name, or the full set of headers when the link needs more than that.
const asHeaders = (u) => (typeof u === 'string' ? { 'User-Agent': u } : u);

async function get(url, userAgent, timeout = 15000) {
  for (let n = 0; ; n++) {
    let res;
    try { res = await fetch(url, { headers: asHeaders(userAgent), signal: AbortSignal.timeout(timeout) }); }
    catch (e) { if (n >= 2) throw e; }
    if (res && res.ok) return res;
    if (res && (res.status < 500 || n >= 2)) throw Object.assign(new Error(`Server returned ${res.status}`), { status: res.status });
    await new Promise((r) => setTimeout(r, 400 * (n + 1)));
  }
}

const attrs = (line) => Object.fromEntries([...line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map((m) => [m[1], m[2].replace(/^"|"$/g, '')]));
const isPlaylist = (t) => t.replace(/^﻿/, '').trimStart().startsWith('#EXTM3U');

function parseMaster(text, base) {
  const lines = text.split(/\r?\n/);
  const variants = [];
  const audio = [];
  const subs = [];
  lines.forEach((l, i) => {
    if (l.startsWith('#EXT-X-STREAM-INF:')) {
      const a = attrs(l.slice(18));
      const uri = lines.slice(i + 1).find((x) => x.trim() && !x.startsWith('#'));
      const [w, h] = (a.RESOLUTION || '0x0').split('x').map(Number);
      const codecs = a.CODECS || '';
      if (!uri || (codecs && !/avc|hvc|hev|dvh|av01|vp09/.test(codecs))) return; // sound-only entry
      variants.push({
        url: new URL(uri.trim(), base).href, w, h, bandwidth: +a.BANDWIDTH || 0, group: a.AUDIO || '',
        codec: /hvc|hev|dvh/.test(codecs) ? 'hevc' : /av01/.test(codecs) ? 'av1' : /vp09/.test(codecs) ? 'vp9' : 'h264',
        hdr: /PQ|HLG/.test(a['VIDEO-RANGE'] || ''), ten: /(hvc1|hev1)\.2\./.test(codecs)
      });
    } else if (l.startsWith('#EXT-X-MEDIA:')) {
      const a = attrs(l.slice(13));
      const x = { group: a['GROUP-ID'] || '', lang: a.LANGUAGE || '', title: a.NAME || '', url: a.URI ? new URL(a.URI, base).href : '' };
      if (a.TYPE === 'AUDIO') audio.push({ ...x, ch: parseInt(a.CHANNELS, 10) || 2, main: a.DEFAULT === 'YES' });
      if (a.TYPE === 'SUBTITLES' && x.url) subs.push({ ...x, forced: a.FORCED === 'YES' });
    }
  });
  return { variants, audio, subs };
}

const size = (v) => (v.w >= 3200 ? '4K' : v.w >= 2200 ? '1440p' : v.w >= 1700 ? '1080p' : v.w >= 1100 ? '720p' : v.w ? '480p' : 'Standard');
const RANK = ['4K', '1440p', '1080p', '720p', '480p', 'Standard'];

// Returns null when the link is an ordinary file (or a simple playlist), which ffmpeg handles well alone.
async function openMaster(url, userAgent, surround) {
  if (/\.(mkv|mp4|avi|m4v|mov|ts|webm)(\?|$)/i.test(url)) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  let text;
  let base;
  try {
    const res = await fetch(url, { headers: asHeaders(userAgent), signal: ctl.signal });
    if (!res.ok) throw Object.assign(new Error(`Server returned ${res.status}`), { status: res.status });
    base = res.url;
    const type = res.headers.get('content-type') || '';
    if (!/mpegurl|text|octet-stream/i.test(type) || +res.headers.get('content-length') > 5e6) { ctl.abort(); return null; }
    const rd = res.body.getReader();
    const dec = new TextDecoder();
    text = '';
    for (let c = await rd.read(); !c.done; c = await rd.read()) {
      text += dec.decode(c.value, { stream: true });
      if (text.length > 16 && !isPlaylist(text)) { ctl.abort(); return null; } // video data, not a menu
    }
  } finally { clearTimeout(timer); }
  if (!isPlaylist(text) || !text.includes('#EXT-X-STREAM-INF')) return null;
  const m = parseMaster(text, base);
  if (!m.variants.length) return null;

  // The same picture is listed once per sound version; settle on one sound version.
  const groups = [...new Set(m.variants.map((v) => v.group))];
  const ch = (g) => Math.max(0, ...m.audio.filter((a) => a.group === g).map((a) => a.ch));
  groups.sort((a, b) => (surround ? ch(b) - ch(a) : ch(a) - ch(b)));
  const group = groups[0];
  const pool = m.variants.filter((v) => v.group === group);
  const best = new Map();
  for (const v of pool) {
    const label = size(v) + (v.hdr ? ' HDR' : '');
    if (!best.has(label) || best.get(label).bandwidth < v.bandwidth) best.set(label, { ...v, label });
  }
  const variants = [...best.values()].sort((a, b) => RANK.indexOf(size(a)) - RANK.indexOf(size(b)) || b.hdr - a.hdr);
  const audio = m.audio.filter((a) => a.group === group && a.url).sort((a, b) => b.main - a.main);

  const list = await (await get(variants[variants.length - 1].url, userAgent)).text();
  const duration = [...list.matchAll(/#EXTINF:([\d.]+)/g)].reduce((n, x) => n + +x[1], 0);
  const live = !/#EXT-X-ENDLIST/.test(list) && !/#EXT-X-PLAYLIST-TYPE:VOD/.test(list);
  return live ? null : { variants, audio, subs: m.subs, duration };
}

const sec = (t) => t.split(':').reduce((n, x) => n * 60 + parseFloat(x), 0);
function parseVtt(text) {
  const map = text.match(/X-TIMESTAMP-MAP=(.*)/);
  let shift = 0;
  if (map) {
    const local = (map[1].match(/LOCAL:([\d:.]+)/) || [])[1];
    const ts = (map[1].match(/MPEGTS:(\d+)/) || [])[1];
    if (local && ts) shift = +ts / 90000 - sec(local);
  }
  const cues = [];
  for (const b of text.split(/\r?\n\r?\n/)) {
    const m = b.match(/([\d:.]+) --> ([\d:.]+)[^\n]*\r?\n([\s\S]+)/);
    if (m) cues.push({ s: sec(m[1]) + shift, e: sec(m[2]) + shift, t: m[3].trim() });
  }
  return cues;
}
async function loadSubtitles(url, userAgent) {
  const res = await get(url, userAgent);
  const text = await res.text();
  if (!isPlaylist(text)) return parseVtt(text);
  const parts = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => new URL(l.trim(), res.url).href);
  const out = [];
  const seen = new Set();
  for (let i = 0; i < parts.length; i += 4) { // a few at a time, to stay polite
    const texts = await Promise.all(parts.slice(i, i + 4).map(async (p) => (await get(p, userAgent)).text()));
    for (const t of texts) for (const c of parseVtt(t)) { const k = c.s + c.t; if (!seen.has(k)) { seen.add(k); out.push(c); } }
  }
  return out;
}

module.exports = { openMaster, loadSubtitles, parseMaster, parseVtt };
