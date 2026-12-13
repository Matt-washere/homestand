'use strict';
// Pretend TV provider for testing: Xtream API, M3U lists, XMLTV guide, and generated video.
const http = require('http'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const { spawn } = require('child_process');
const M = path.join(__dirname, 'media'); const PORT = +process.env.PORT || 8899; const B = `http://127.0.0.1:${PORT}`;
const stats = { open: 0, max: 0, log: [], conns: 0 };
const track = (req, res, what) => { stats.conns++; stats.open++; stats.max = Math.max(stats.max, stats.open); stats.log.push(what); res.on('close', () => stats.open--); };
const CATS = ['USA | Entertainment', 'USA | News', 'USA | Sports', 'USA | Locals', 'NFL Game Day', 'Music', 'UK | General'];
const FIX = [['Philadelphia Eagles vs Dallas Cowboys', 'NFL Game Day', ''], ['ESPN HD', 'USA | Sports', 'espn.us'], ['ESPN2 HD', 'USA | Sports', 'espn2.us'], ['FOX Sports 1', 'USA | Sports', 'fs1.us'], ['FOX 4 Dallas', 'USA | Locals', 'fox.kdfw.dallas.tx.us'], ['CBS Philadelphia', 'USA | Locals', 'cbs.kyw.philadelphia.pa.us'], ['NBC New York', 'USA | Locals', 'nbc.wnbc.newyork.ny.us'], ['TNT', 'USA | Entertainment', 'tnt.us'], ['Fox News', 'USA | News', 'foxnews.us'], ['MPEG2 Interlaced', 'Music', 'm2.us'], ['HLS Channel', 'Music', 'hls.us'], ['Dead Channel', 'Music', '']];
const live = FIX.map(([name, cat, epg], i) => ({ stream_id: i + 1, name, category_id: CATS.indexOf(cat), epg_channel_id: epg, stream_icon: i % 3 === 2 ? '' : `${B}/logo/${encodeURIComponent(name.slice(0, 6))}` }));
for (let i = live.length; i < 7000; i++) live.push({ stream_id: i + 1, name: `Channel ${i + 1}`, category_id: i % CATS.length, epg_channel_id: `ch${i + 1}.us`, stream_icon: i % 4 ? `${B}/logo/Ch%20${i + 1}` : `${B}/broken/${i}` });
const W = ['Silent', 'Golden', 'Last', 'Midnight', 'Broken', 'Crimson', 'Hidden', 'Electric', 'Paper', 'Northern']; const N = ['River', 'Horizon', 'Signal', 'Harbor', 'Empire', 'Garden', 'Witness', 'Orchard', 'Mile', 'Letter'];
const VC = ['Action', 'Comedy', 'Drama', 'Documentary', 'Family'];
const vod = Array.from({ length: 60000 }, (_, i) => ({ stream_id: i + 1, name: i === 0 ? 'Sintel (2010)' : `${W[i % 10]} ${N[Math.floor(i / 10) % 10]}${i >= 100 ? ' ' + Math.floor(i / 100) : ''} (${1980 + i % 46})`, category_id: i % 5, stream_icon: i % 7 === 6 ? '' : `${B}/poster/${i}`, rating: (i * 7 % 60) / 10 + 4, added: 1.7e9 + i, container_extension: i % 2 ? 'mp4' : 'mkv' }));
const series = Array.from({ length: 4000 }, (_, i) => ({ series_id: i + 1, name: `The ${W[i % 10]} ${N[Math.floor(i / 10) % 10]}${i >= 100 ? ' ' + Math.floor(i / 100) : ''}`, category_id: i % 5, cover: `${B}/poster/s${i}`, plot: 'A lighthouse keeper finds a radio that only receives tomorrow’s weather, and has to decide who to warn.', genre: 'Drama', releaseDate: '2021-04-01', last_modified: 1.7e9 + i, rating: '7.4' }));
const eps = (id) => Object.fromEntries([1, 2].map((s) => [s, Array.from({ length: 8 }, (_, e) => ({ id: id * 100 + s * 10 + e, episode_num: e + 1, season: s, title: `Show - S0${s}E0${e + 1} - ${W[e]} ${N[s]}`, container_extension: 'mp4', info: { plot: 'The signal returns, stronger than before.', movie_image: `${B}/poster/e${e}` } }))]));
const svg = (w, hh, t, s) => { const n = [...t].reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7) >>> 0; return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hh}">${s ? `<rect width="100%" height="100%" fill="hsl(${n % 360} 45% ${22 + n % 20}%)"/><circle cx="${n % w}" cy="${n % hh}" r="${w / 2}" fill="hsl(${(n >> 4) % 360} 60% 50%)" opacity=".5"/>` : ''}<text x="50%" y="55%" text-anchor="middle" font-family="Arial" font-weight="900" font-size="${s ? 20 : 34}" fill="${s ? '#fff' : `hsl(${n % 360} 80% 65%)`}">${t}</text></svg>`; };
const xt = (t) => new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
function xmltv() {
  const h0 = Math.floor(Date.now() / 3600e3) * 3600e3 - 4 * 3600e3; let o = '<?xml version="1.0"?><tv>';
  for (const c of live.slice(0, 3000)) { if (!c.epg_channel_id) continue; for (let i = 0; i < 40; i++) { const len = 1800e3 * (1 + (c.stream_id + i) % 2); const s = h0 + i * 2700e3; o += `<programme start="${xt(s)}" stop="${xt(s + Math.min(len, 2700e3))}" channel="${c.epg_channel_id}"><title lang="en">${c.stream_id === 8 ? 'Movie: Heat &amp; Dust' : W[(i + c.stream_id) % 10] + ' ' + N[i % 10]}</title><desc>About ${i}</desc></programme>\n`; } }
  return zlib.gzipSync(o + '</tv>');
}
function file(req, res, f, what) {
  const p = path.join(M, f); const size = fs.statSync(p).size; const m = (req.headers.range || '').match(/bytes=(\d+)-(\d*)/); const a = m ? +m[1] : 0; const b = m && m[2] ? +m[2] : size - 1;
  track(req, res, what); res.writeHead(m ? 206 : 200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, ...(m ? { 'Content-Range': `bytes ${a}-${b}/${size}` } : {}) });
  fs.createReadStream(p, { start: a, end: b }).on('error', () => res.destroy()).pipe(res);
}
http.createServer((req, res) => {
  const u = new URL(req.url, B); const p = u.pathname; const json = (x) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
  if (p === '/stats') return json(stats);
  if (p === '/player_api.php') {
    if (u.searchParams.get('password') !== 'demo') return json({ user_info: { auth: 0 } });
    const cat = (l) => l.map((c, i) => ({ category_id: String(i), category_name: c }));
    return json({ get_live_categories: () => cat(CATS), get_live_streams: () => live, get_vod_categories: () => cat(VC), get_vod_streams: () => vod, get_series_categories: () => cat(VC), get_series: () => series,
      get_series_info: () => ({ episodes: eps(+u.searchParams.get('series_id')) }), get_vod_info: () => ({ info: { plot: 'A courier crosses a frozen country to deliver one letter.', genre: 'Adventure', cast: 'A. Actor, B. Actor', duration_secs: 180 } }) }[u.searchParams.get('action')]?.() ?? { user_info: { auth: 1, status: 'Active', exp_date: '1830000000', max_connections: '1' } });
  }
  if (p === '/xmltv.php') return res.end(xmltv());
  if (p.startsWith('/logo/')) { res.setHeader('content-type', 'image/svg+xml'); return res.end(svg(220, 100, decodeURIComponent(p.slice(6)))); }
  if (p.startsWith('/poster/')) { res.setHeader('content-type', 'image/svg+xml'); return res.end(svg(300, 450, 'Poster ' + p.slice(8), true)); }
  if (p === '/list.m3u') return res.end(`#EXTM3U url-tvg="${B}/xmltv.php"\n#EXTINF:-1 tvg-id="tnt.us" tvg-logo="${B}/logo/TNT" group-title="US",TNT East\n${B}/live/a/demo/8.ts\n#EXTINF:-1 group-title="Films",Crouching Tiger, Hidden Dragon (2000)\n${B}/movie/a/demo/2.mp4\n#EXTINF:-1 group-title="Shows",Some Show S01E02 Second\n${B}/series/a/demo/112.mp4\n#EXTINF:-1 group-title="Shows",Some Show S01E01 First\n${B}/series/a/demo/111.mp4\n`);
  let m;
  if ((m = p.match(/^\/live\/[^/]+\/demo\/(\d+)\.ts$/))) {
    if (m[1] === '12') { res.writeHead(404); return res.end(); }
    const refuse = { 6998: 449, 6999: 503, 7000: 403 }[m[1]];
    if (refuse) { stats.conns++; stats.log.push('refused ' + m[1]); res.writeHead(refuse); return res.end(); }
    if (m[1] === '11') { res.writeHead(302, { Location: `${B}/hls/i.m3u8` }); return res.end(); }
    track(req, res, 'live ' + m[1]);
    const f = spawn('ffmpeg', ['-loglevel', 'error', '-re', '-stream_loop', '-1', '-i', path.join(M, m[1] === '10' ? 'live-mpeg2.ts' : 'live-h264.ts'), '-c', 'copy', '-f', 'mpegts', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    res.writeHead(200, { 'Content-Type': 'video/mp2t' }); f.stdout.pipe(res); f.on('close', () => res.end()); res.on('close', () => f.kill());
    if (process.env.DROP && m[1] === '7') setTimeout(() => f.kill(), 12000);
    return;
  }
  if (p === '/hls/i.m3u8') { const n = Math.floor(Date.now() / 6000); res.setHeader('content-type', 'application/vnd.apple.mpegurl'); return res.end(`#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:${n}\n` + [0, 1, 2, 3].map((i) => `#EXT-X-DISCONTINUITY\n#EXTINF:6,\n${B}/hls/seg.ts?n=${n + i}`).join('\n') + '\n'); }
  if (p === '/hls/seg.ts') return file(req, res, 'seg.ts', 'hls seg');
  if ((m = p.match(/^\/movie\/[^/]+\/demo\/(\d+)\.(\w+)$/))) return file(req, res, m[2] === 'mkv' ? 'movie-hevc.mkv' : 'movie-h264.mp4', 'movie ' + m[1]);
  if ((m = p.match(/^\/series\/[^/]+\/demo\/(\d+)\.(\w+)$/))) return file(req, res, 'movie-h264.mp4', 'episode ' + m[1]);
  res.writeHead(404); res.end();
}).listen(PORT, '127.0.0.1', () => console.log('mock provider on ' + B + '  (user: a, password: demo)'));
