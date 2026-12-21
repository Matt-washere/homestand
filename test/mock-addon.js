'use strict';
// Pretend add-on for testing. Install http://127.0.0.1:8896/key=SECRET123/manifest.json
// MOCK_EPS: a folder with 1.mp4, 2.mp4 and 3.mp4, one for each episode, offered in several sizes marked as ready or not.
// MOCK_MOVIE: another file to serve. MOCK_RATE: bytes a second for it. MOCK_ART: an image to use as every title's lettering. /drop cuts every connection.
const http = require('http'); const fs = require('fs'); const path = require('path'); const { spawnSync } = require('child_process');
const M = path.join(__dirname, 'media'); const PORT = +process.env.ADDON_PORT || 8896; const B = `http://127.0.0.1:${PORT}`;
const note = path.join(require('os').tmpdir(), 'homestand-note.mp4');
spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=640x360:d=4', '-f', 'lavfi', '-i', 'anullsrc=r=48000', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', note], { windowsHide: true });
const open = new Set(); const log = []; let polls = 0;
const poster = (n) => `http://127.0.0.1:8899/poster/${n}`;
const films = Array.from({ length: 130 }, (_, i) => ({ id: `mk${i}`, type: 'movie', name: `Mock Film ${i}`, poster: poster(i), releaseInfo: '2020', imdbRating: '7.1', genres: [i % 2 ? 'Drama' : 'Comedy'] }));
for (const i of [98, 99]) Object.assign(films[i], { genres: ['Animation'], country: 'Japan' }); // anime; 98's file says it's dubbed
const show = { id: 'mkshow', type: 'series', name: 'Mock Show', poster: poster('s'), releaseInfo: '2021-', runtime: '2 min', description: 'A show for testing.', genres: ['Drama'],
  videos: [[0, 1, 2021], [1, 1, 2021], [1, 2, 2021], [1, 3, 2021], [2, 1, 2090]].map(([s, e, y]) => ({ id: `mkshow:${s}:${e}`, season: s, episode: e, name: `Part ${s}-${e}`, released: `${y}-01-01T00:00:00Z` })) };
const extra = [{ name: 'genre', options: ['Comedy', 'Drama'] }, { name: 'skip' }, { name: 'search' }];
if (process.env.MOCK_ART) for (const x of [...films, show]) x.logo = `${B}/art.png`;
const manifest = { id: 'test.mock', version: '1.0.0', name: 'Mock Add-on', description: 'For testing', types: ['movie', 'series'], idPrefixes: ['mk'], resources: ['catalog', 'meta', { name: 'stream', types: ['movie', 'series'], idPrefixes: ['mk'] }, 'subtitles'],
  catalogs: [{ type: 'movie', id: 'films', name: 'Mock films', extra }, { type: 'series', id: 'shows', name: 'Mock shows', extra: [{ name: 'search' }] }, { type: 'movie', id: 'hidden', name: 'Hidden', extra: [{ name: 'lastVideosIds', isRequired: true }] }], behaviorHints: { configurable: true } };
function file(req, res, p) {
  const size = fs.statSync(p).size; const m = (req.headers.range || '').match(/bytes=(\d+)-(\d*)/); const a = m ? +m[1] : 0; const b = m && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  if (a >= size) { res.writeHead(416); return res.end(); }
  res.writeHead(m ? 206 : 200, { 'Content-Type': p.endsWith('.png') ? 'image/png' : 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1, ...(m ? { 'Content-Range': `bytes ${a}-${b}/${size}` } : {}) });
  const rate = +process.env.MOCK_RATE;
  open.add(res);
  res.on('close', () => open.delete(res));
  const slow = new (require('stream').Transform)({ transform(d, _e, ok) { if (rate) setTimeout(() => ok(null, d), d.length / rate * 1000); else ok(null, d); } });
  fs.createReadStream(p, { start: a, end: b }).on('error', () => res.destroy()).pipe(slow).pipe(res);
}
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, B).pathname); const json = (x) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
  if (p === '/log') return json(log);
  if (p === '/drop') { for (const r of open) r.destroy(); return json({ cut: open.size }); }
  if (p === '/art.png') return file(req, res, process.env.MOCK_ART);
  log.push(`${p}${req.headers.range ? ' ' + req.headers.range : ''}${req.headers['x-test'] ? ' x-test=' + req.headers['x-test'] : ''}`);
  if (p === '/notaddon/manifest.json') return json({ hello: 1 });
  if (p === '/final/movie.mp4') return file(req, res, process.env.MOCK_MOVIE || path.join(M, 'movie-h264.mp4'));
  if (p.startsWith('/ep/')) return file(req, res, p.endsWith('/broken') ? note : path.join(process.env.MOCK_EPS, `${+p.split('/')[2]}.mp4`));
  if (p === '/final/note.mp4') return file(req, res, note);
  if (p === '/s.srt') return res.end('1\r\n00:00:00,500 --> 00:00:30,000\r\n<font color="red">{\\an8}Hello from outside</font>\r\n\r\n2\r\n00:00:31,000 --> 00:01:50,000\r\nSecond line\r\n');
  // ---- a pretend account to import (run the app with HOMESTAND_IMPORT_API set to this server) ----
  if (p === '/api/v2/create') return json({ result: { success: true, code: 'TEST', link: 'https://link.stremio.com/TEST', qrcode: '' } });
  if (p === '/api/v2/read') return json(++polls < 3 ? { error: { code: 101, message: 'Invalid or expired token' } } : { result: { authKey: 'AUTHKEY456' } });
  if (p === '/api/get_status') return json({ status: new URL(req.url, B).searchParams.get('mediaId') === 'mkshow' ? 'loved' : null });
  if (p === '/api/addonCollectionGet') return json({ result: { addons: [{ transportUrl: `${B}/key=SECRET123/manifest.json`, manifest }, { transportUrl: 'http://127.0.0.1:11470/local-addon/manifest.json', manifest }] } });
  if (p === '/api/datastoreGet') {
    const it = (_id, type, name, state, o = {}) => ({ _id, type, name, poster: poster(1), removed: false, temp: false, _ctime: '2025-01-01T00:00:00Z', _mtime: '2025-06-01T00:00:00Z', state: { lastWatched: '2025-06-01T00:00:00Z', timeOffset: 0, duration: 0, timesWatched: 0, ...state }, ...o });
    return json({ result: [it('mk5', 'movie', 'Mock Film 5', { timesWatched: 1 }), it('mk6', 'movie', 'Mock Film 6', { timeOffset: 60000, duration: 120000 }), it('mk7', 'movie', 'Mock Film 7', { timesWatched: 1 }, { removed: true, temp: true }),
      it('mkshow', 'series', 'Mock Show', { video_id: 'mkshow:1:3', timeOffset: 40000, duration: 120000, watched: `mkshow:1:2:2:${require('zlib').deflateSync(Buffer.from([3])).toString('base64')}` }), it('yt1', 'channel', 'A Channel', {})] });
  }
  if (!p.startsWith('/key=SECRET123/')) { res.writeHead(403); return res.end(); }
  const q = p.slice('/key=SECRET123/'.length);
  if (q === 'manifest.json') return json(manifest);
  if (q.startsWith('play/') && process.env.MOCK_EPS && q.includes('mkshow:1:')) { res.writeHead(302, { Location: `${B}/ep/${q.split('/')[1].split(':')[2]}/${q.split('/')[2]}` }); return res.end(); }
  if (q.startsWith('play/')) { res.writeHead(q.endsWith('dead') ? 404 : 302, { Location: `${B}/final/${q.endsWith('note') ? 'note' : 'movie'}.mp4?${q.split('/')[1]}` }); return res.end(); }
  const [, what, type, id, ex] = q.match(/^(\w+)\/(\w+)\/(.+?)(?:\/([^/]*=.*))?\.json$/) || [];
  const e = Object.fromEntries(new URLSearchParams(ex || ''));
  if (what === 'catalog') {
    let l = type === 'movie' ? films : [show];
    if (e.genre) l = l.filter((x) => x.genres.includes(e.genre));
    if (e.search) l = l.filter((x) => x.name.toLowerCase().includes(e.search.toLowerCase()));
    return json({ metas: l.slice(+e.skip || 0, (+e.skip || 0) + 50) });
  }
  if (what === 'meta') return json({ meta: type === 'movie' ? { ...films.find((f) => f.id === id), runtime: id === 'mk0' ? '95 min' : '2 min', description: 'A film for testing.' } : show });
  if (what === 'stream') {
    const s = (name, end, o = {}) => ({ name, description: `${id} ${name}\n1.2 GB`, url: `${B}/key=SECRET123/play/${id}/${end}`, ...o });
    if (process.env.MOCK_EPS) return json({ streams: [s('[TB+] Mock 4k', 'big', { description: 'big\n9.1 GB', behaviorHints: { bingeGroup: 'mock-4k', filename: `Mock.${id}.mkv` } }), s('[TB+] Mock 480p', 'small', { description: 'x\n💾 120.5 MB' }), s('[TB+] Mock 360p', 'broken', { description: 'x\n💾 60 MB' }),
      s('[TB download] Mock 360p', 'mustnot', { description: 'x\n💾 50 MB' }), s('[TB+] Mock wrong', 'wrong', { description: 'x\n💾 45 MB', behaviorHints: { filename: 'Mock.S04E09.mkv' } })] });
    return setTimeout(() => json({ streams: [s('Mock 1080p', 'hd', { behaviorHints: { bingeGroup: 'mock-1080', filename: `${id}.${id === 'mk98' ? 'Dubbed.' : ''}1080p.mkv`, proxyHeaders: { request: { 'X-Test': 'yes' } } } }), s('Mock 720p', 'sd', { behaviorHints: { bingeGroup: 'mock-720', filename: `${id}.720p.mkv` } }),
      s('Not ready', 'note'), s('Dead link', 'dead'), { name: 'P2P', title: 'Swarm', infoHash: 'a'.repeat(40) }, { name: 'Web', externalUrl: 'https://example.com/' }, { name: 'Sneaky', url: 'file:///C:/Windows/win.ini' }] }), 300);
  }
  if (what === 'subtitles') return json({ subtitles: [{ id: '1', lang: 'eng', url: `${B}/s.srt` }, { id: '2', lang: 'fre', url: `${B}/s.srt` }] });
  res.writeHead(404); res.end();
}).listen(PORT, '127.0.0.1', () => console.log(`mock add-on on ${B}/key=SECRET123/manifest.json`));
