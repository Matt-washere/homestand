'use strict';
// A pretend Jellyfin and a pretend Plex (with a pretend plex.tv), as strict about signing in as their documentation says the
// real ones are. For the tests; nothing here is part of the app.
const http = require('http'); const fs = require('fs');
const auth = (q) => Object.fromEntries([...String(q.headers.authorization || '').matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const body = (q) => new Promise((ok) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => ok(b ? JSON.parse(b) : null)); });
const listen = (srv) => new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + srv.address().port)));
function send(q, r, file) {
  const data = typeof file === 'string' ? null : file; const size = data ? data.length : fs.statSync(file).size; const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''); const from = m ? +m[1] : 0; const to = m && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  r.writeHead(m ? 206 : 200, { 'content-type': 'video/x-matroska', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(m ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) });
  if (data) r.end(data.subarray(from, to + 1)); else fs.createReadStream(file, { start: from, end: to }).on('error', () => r.destroy()).pipe(r);
}
// movies: [{ id, imdb, name, year }], shows: the same with eps: [[s, e], ...]
async function jellyfin({ movies = [], shows = [], file = Buffer.alloc(3000, 1), quick = true, h = 2160, token = 'JFSECRET1' } = {}) {
  const st = { log: [], approve: false, down: false, token };
  const src = (id, name) => [{ Id: id + 'ms', Name: name, Path: `/data/films/${name}.mkv`, Container: 'mkv', Size: Buffer.isBuffer(file) ? file.length : fs.statSync(file).size, VideoType: 'VideoFile', MediaStreams: [{ Type: 'Video', Codec: 'hevc', Width: h * 16 / 9, Height: h, VideoRange: 'HDR', VideoRangeType: 'HDR10' }, { Type: 'Audio', Codec: 'eac3' }, { Type: 'Subtitle', Index: 3, Language: 'eng', DisplayTitle: 'English - SRT', IsExternal: true, IsTextSubtitleStream: true }] }];
  const srv = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x'); const p = u.pathname; const a = auth(q); st.log.push({ m: q.method, p, q: u.search, a }); const json = (v, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
    if (st.down) return q.socket.destroy();
    if (/api_key|apikey/i.test(u.search) || q.headers['x-emby-token']) return json({}, 401);
    if (p === '/System/Info/Public') return json({ Id: 'jf-machine', ServerName: 'Den', ProductName: 'Jellyfin Server', Version: '12.4.0' });
    if (p === '/QuickConnect/Enabled') return json(quick);
    if (!/^MediaBrowser /.test(q.headers.authorization || '') || !a.DeviceId || !a.Client || !a.Version) return json({}, 401);
    if (p === '/QuickConnect/Initiate') return q.method === 'POST' && quick ? json({ Code: '482913', Secret: 'QCSECRET', Authenticated: false }) : json({}, 405);
    if (p === '/QuickConnect/Connect') return u.searchParams.get('secret') === 'QCSECRET' ? json({ Authenticated: st.approve }) : json({}, 404);
    const user = { AccessToken: token, User: { Id: 'user1', Name: 'sam' }, ServerId: 'jf-machine' };
    if (p === '/Users/AuthenticateWithQuickConnect') return (await body(q)).Secret === 'QCSECRET' && st.approve ? json(user) : json({}, 401);
    if (p === '/Users/AuthenticateByName') { const b = await body(q); return b.Username === 'sam' && b.Pw === 'pw1' ? json(user) : json({}, 401); }
    if (/\/Images\//.test(p)) { r.writeHead(404); return r.end(); }
    if (a.Token !== st.token) return json({}, 401);
    if (p === '/Sessions/Logout') { st.token = ''; return json({}, 204); }
    const all = [...movies.map((x) => ({ ...x, t: 'Movie' })), ...shows.map((x) => ({ ...x, t: 'Series' }))];
    const item = (x) => ({ Id: x.id, Name: x.name, Type: x.t, ProductionYear: x.year, ProviderIds: x.imdb ? { Imdb: x.imdb } : {}, Genres: ['Drama'], DateCreated: x.added || '2026-01-01T00:00:00Z' });
    if (p === '/Items') { const from = +u.searchParams.get('startIndex'); const n = +u.searchParams.get('limit'); return json({ Items: all.slice(from, from + n).map(item), TotalRecordCount: all.length }); }
    let m = /^\/Items\/(\w+)$/.exec(p); if (m) { const x = all.find((y) => y.id === m[1]); return x ? json({ ...item(x), Overview: 'A story.', RunTimeTicks: 72e9, MediaSources: x.t === 'Movie' ? src(x.id, `${x.name} (${x.year})`) : [] }) : json({}, 404); }
    m = /^\/Shows\/(\w+)\/Episodes$/.exec(p); if (m) { const x = shows.find((y) => y.id === m[1]); const s = u.searchParams.get('season'); return json({ Items: x.eps.filter(([a1]) => !s || a1 === +s).map(([a1, e, end]) => ({ Id: `${x.id}s${a1}e${e}`, Name: 'Part ' + e, ParentIndexNumber: a1, IndexNumber: e, IndexNumberEnd: end, PremiereDate: '2020-01-0' + Math.min(9, e) + 'T00:00:00Z', MediaSources: src(`${x.id}s${a1}e${e}`, `${x.name} S${a1}E${e}`) })) }); }
    if (/\/Subtitles\/3\/Stream\.vtt$/.test(p)) { r.writeHead(200, { 'content-type': 'text/vtt' }); return r.end('WEBVTT\n\n00:01.000 --> 00:02.000\nHello from Den\n'); }
    m = /^\/Videos\/(\w+)\/stream$/.exec(p); if (m) return u.searchParams.get('static') === 'true' && u.searchParams.get('mediaSourceId') === m[1] + 'ms' ? send(q, r, file) : json({}, 400);
    json({}, 404);
  });
  return Object.assign(st, { url: await listen(srv), close: () => { srv.closeAllConnections(); srv.close(); } });
}
async function plex({ movies = [], shows = [], file = Buffer.alloc(3000, 2) } = {}) {
  const st = { log: [], tv: [], approve: false, impostor: 0 }; const bytes = Buffer.isBuffer(file) ? file.length : fs.statSync(file).size;
  const media = (k, name) => [{ width: 1920, height: 1080, videoCodec: 'h264', audioCodec: 'ac3', container: 'mkv', Part: [{ key: `/library/parts/${k}/file.mkv`, file: `D:\\TV\\${name}.mkv`, size: bytes, Stream: [{ streamType: 1 }, { streamType: 3, codec: 'srt', key: '/library/streams/77', languageCode: 'eng', displayTitle: 'English' }] }] }];
  const eps = shows.flatMap((x) => x.eps.map(([s, e]) => ({ ratingKey: `${x.id}${s}0${e}`, show: x.id, title: 'Part ' + e, parentIndex: s, index: e, Media: media(`${x.id}${s}0${e}`, `${x.name} S${s}E${e}`) }))); const films = movies.map((x) => ({ ratingKey: x.id, title: x.name, year: x.year, Media: media(x.id, x.name) }));
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'); const p = u.pathname; const t = q.headers['x-plex-token']; st.log.push({ p, t, q: u.search }); const json = (v, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify({ MediaContainer: v })); };
    if (!/json/.test(q.headers.accept || '') && !/parts|streams/.test(p)) return json({}, 400);
    if (p === '/identity') return json({ machineIdentifier: 'plex-machine' });
    if (t !== 'SERVERKEY' || !q.headers['x-plex-client-identifier'] || /token/i.test(u.search)) return json({}, 401);
    if (p === '/library/sections') return json({ Directory: [{ key: '1', type: 'movie', title: 'Films' }, { key: '2', type: 'show', title: 'TV' }, { key: '3', type: 'artist', title: 'Music' }] });
    let m = /^\/library\/sections\/(\d)\/all$/.exec(p); if (m) { const l = m[1] === '1' ? movies : shows; const from = +u.searchParams.get('X-Plex-Container-Start'); return json({ Metadata: l.slice(from, from + +u.searchParams.get('X-Plex-Container-Size')).map((x) => ({ ratingKey: x.id, title: x.name, year: x.year, addedAt: 1767225600, Guid: u.searchParams.get('includeGuids') === '1' ? [{ id: 'tmdb://1' }, ...(x.imdb ? [{ id: 'imdb://' + x.imdb }] : [])] : undefined })) }); }
    m = /^\/library\/metadata\/(\w+)\/allLeaves$/.exec(p); if (m) return json({ Metadata: eps.filter((e) => e.show === m[1]) });
    m = /^\/library\/metadata\/(\w+)$/.exec(p); if (m) { const x = [...films, ...eps].find((y) => y.ratingKey === m[1]); return x ? json({ Metadata: [x] }) : json({}, 404); }
    if (p === '/library/streams/77') return r.end('1\n00:00:01,000 --> 00:00:02,000\nHello from Plex\n');
    if (/^\/library\/parts\/\w+\/file\.mkv$/.test(p)) return send(q, r, file);
    json({}, 404);
  });
  const fake = http.createServer((q, r) => { st.impostor += q.headers['x-plex-token'] ? 1 : 0; r.setHeader('content-type', 'application/json'); r.end('{"MediaContainer":{"machineIdentifier":"another-machine"}}'); });
  const url = await listen(srv); const wrong = await listen(fake);
  const tv = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'); const p = u.pathname; st.tv.push({ m: q.method, p }); const json = (v, c = 200) => { r.writeHead(c, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
    if (!q.headers['x-plex-client-identifier']) return json({}, 400);
    if (p === '/pins' && q.method === 'POST') return json({ id: 5, code: 'WXYZ', expiresIn: 900, authToken: null }, 201);
    if (p === '/pins/5') return json({ id: 5, authToken: st.approve ? 'ACCOUNTKEY' : null });
    if (p === '/resources') return q.headers['x-plex-token'] === 'ACCOUNTKEY' ? json([{ name: 'Player', provides: 'client,player', clientIdentifier: 'z' }, { name: 'Attic', provides: 'server', owned: true, clientIdentifier: 'plex-machine', accessToken: 'SERVERKEY', connections: [{ uri: wrong, local: true, relay: false }, { uri: 'http://127.0.0.1:9', local: true, relay: false }, { uri: url, local: false, relay: false }] }]) : json({}, 401);
    json({}, 404);
  });
  return Object.assign(st, { url, api: await listen(tv), close: () => { for (const s of [srv, fake, tv]) { s.closeAllConnections(); s.close(); } } });
}
module.exports = { jellyfin, plex };
