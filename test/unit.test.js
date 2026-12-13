'use strict';
const test = require('node:test'); const assert = require('node:assert'); const Module = require('module');
const load = Module._load; Module._load = (r, ...a) => (r === 'electron' ? { app: { getPath: () => require('os').tmpdir() + '/homestand-unit' }, safeStorage: {} } : load(r, ...a));
const pl = require('../src/main/playlist'); const epg = require('../src/main/epg'); const sports = require('../src/main/sports'); const media = require('../src/main/media');

test('titles keep commas and quoted commas', () => {
  assert.equal(pl.parseExtinf('#EXTINF:-1 tvg-id="a" group-title="X, Y",Crouching Tiger, Hidden Dragon').name, 'Crouching Tiger, Hidden Dragon');
  assert.equal(pl.parseExtinf('#EXTINF:-1 group-title="X, Y",A').group, 'X, Y');
});
test('years come off only when marked as years', () => {
  assert.deepEqual(pl.splitYear('Heat (1995)'), { title: 'Heat', year: '1995' });
  assert.deepEqual(pl.splitYear('Wonder Woman 1984'), { title: 'Wonder Woman 1984', year: '' });
  assert.deepEqual(pl.splitYear('1917'), { title: '1917', year: '' });
});
test('sorts entries into sections', () => {
  const c = (name, url, kind = 'auto', list = 'http://x/all') => pl.classify({ name, url }, kind, list);
  assert.equal(c('ESPN', 'http://x/live/a/b/1.ts'), 'live'); assert.equal(c('ESPN', 'http://x/a/b/1'), 'live');
  assert.equal(c('Heat', 'http://x/movie/a/b/1.mkv?t=1'), 'movie'); assert.equal(c('Lost S01 E02', 'http://x/series/a/b/1.mp4'), 'series');
  assert.equal(c('Lost S01E02', 'http://x/1.m3u8', 'auto', 'http://x/tvshows'), 'series'); assert.equal(c('Anything', 'http://x/1', 'movie'), 'movie');
});
test('logins never appear in errors', () => {
  assert.ok(!/secret/.test(pl.redact('http://h/player_api.php?username=bob&password=secret'))); assert.ok(!/secret/.test(pl.redact('http://h:80/live/bob/secret/1.ts: 403')));
});
test('guide times respect offsets', () => { assert.equal(epg.xmlTime('20260101120000 -0500'), Date.UTC(2026, 0, 1, 17)); assert.equal(epg.xmlTime('202601011200'), Date.UTC(2026, 0, 1, 12)); });
test('team matching avoids lookalikes', () => {
  const uga = { name: 'Georgia', full: 'Georgia Bulldogs', loc: 'Georgia', nick: 'Bulldogs' }; const n = sports.norm;
  assert.ok(sports.teamIn(n('NCAAF: Georgia vs Alabama'), uga, 'ncaaf')); assert.ok(!sports.teamIn(n('NCAAF: Georgia Tech vs Duke'), uga, 'ncaaf'));
  assert.ok(sports.teamIn(n('Georgia Tech at Georgia'), uga, 'ncaaf'));
  assert.ok(sports.teamIn(n('NFL | Eagles @ Cowboys'), { name: 'Eagles', full: 'Philadelphia Eagles', loc: 'Philadelphia', nick: 'Eagles' }, 'nfl'));
});
test('subtitle cues parse across chunk boundaries', () => {
  const got = []; let rest = media.readCues('WEBVTT\n\n00:01.000 --> 00:02.500\nHel', (c) => got.push(...c)); rest = media.readCues(rest + 'lo\n\n', (c) => got.push(...c));
  assert.deepEqual(got, [{ s: 1, e: 2.5, t: 'Hello' }]);
});

test('paged lists load fully, and shows are not each their own category', async () => {
  const hits = [];
  const srv = require('http').createServer((q, s) => {
    hits.push(q.url); const n = +(q.url.match(/\/(\d+)$/) || [0, 1])[1];
    if (n > 3) { s.writeHead(500); return s.end('<html>'); }
    const size = n === 3 ? 10 : 1000;
    s.end('#EXTM3U\n' + Array.from({ length: size }, (_, i) => `#EXTINF:-1 tvg-id="tt${1000000 + n}" tvg-type="tvshows" group-title="Show ${n} (2020)" ,Show ${n} (2020) S01 E${i + 1}\nhttp://h/p${n}/${i}\n`).join(''));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const c = await pl.loadM3U({ id: 'x', urls: [{ url: `http://127.0.0.1:${srv.address().port}/shows` }] });
  srv.close();
  assert.deepEqual(hits, ['/shows', '/shows/2', '/shows/3']); assert.equal(c.series.length, 3); assert.equal(c.movie.length, 0);
  assert.deepEqual([c.series[0].cat, c.series[0].imdb, c.series[0].eps.length, c.series[0].year], ['TV Shows 2020', 'tt1000001', 1000, '2020']);
});

test('a channel in two categories appears in both, and year-numbered seasons are episodes', async () => {
  const srv = require('http').createServer((q, s) => s.end('#EXTM3U\n#EXTINF:-1 group-title="US",A\nhttp://h/1.m3u8\n#EXTINF:-1 group-title="News",A\nhttp://h/1.m3u8\n#EXTINF:-1 tvg-type="tvshows" group-title="P (2009)",P (2009) S2009 E01\nhttp://h/2\n')).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const c = await pl.loadM3U({ id: 'x', urls: [{ url: `http://127.0.0.1:${srv.address().port}/all` }] });
  srv.close();
  assert.equal(c.live.length, 1); assert.deepEqual(c.live[0].more, ['News']); assert.equal(c.movie.length, 0); assert.equal(c.series[0].eps[0].s, 2009);
});

test('adaptive menus: one sound version, one entry per quality, subtitles with clock offsets', () => {
  const hls = require('../src/main/hls');
  const m = hls.parseMaster('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English, main",DEFAULT=YES,LANGUAGE="en",CHANNELS="2",URI="a/i.m3u8"\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="English",LANGUAGE="en",URI="s/i.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=21000000,RESOLUTION=3840x1600,CODECS="hvc1.2.4.L150.90,mp4a.40.2",VIDEO-RANGE=PQ,AUDIO="a"\nv/i.m3u8\n', 'http://h/x/m.m3u8');
  assert.deepEqual([m.variants[0].url, m.variants[0].codec, m.variants[0].hdr, m.variants[0].ten], ['http://h/x/v/i.m3u8', 'hevc', true, true]);
  assert.equal(m.audio[0].title, 'English, main'); assert.equal(m.subs[0].url, 'http://h/x/s/i.m3u8');
  assert.deepEqual(hls.parseVtt('WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\n\n00:01.000 --> 00:02.000 align:left\nHi\n'), [{ s: 11, e: 12, t: 'Hi' }]);
});

test('stream errors report the provider code, and unrelated numbers are not mistaken for one', () => {
  assert.match(media.explain('[http @ 1] HTTP error 449 \nhttp://h/live/a/b/1.ts: Server returned 4XX Client Error, but not one of 40{0,1,3,4}'), /too many streams.*449/);
  assert.ok(media.overLimit('HTTP error 449 Retry With')); assert.ok(!media.overLimit('[hls @ 0000025584290449] failed'));
  assert.doesNotMatch(media.explain('[hls @ 0000025584290449] Invalid data found'), /provider/);
  assert.match(media.explain('Server returned 5XX Server Error reply'), /couldn't serve.*5XX/);
});

test('area filter: country, city stations, and one copy of each cable network', () => {
  const area = require('../src/main/area');
  const ch = (name, epg = '', cat = 'TV') => ({ id: name, name, epg, cat, logo: '' });
  const list = [ch('TNT (West) US', 'tnt.pacific.us'), ch('TNT (East) US', 'tnt.us'), ch('TNT Sports 1 UK', 'tnt1.uk'), ch('ESPN US', 'espn.us'), ch('ABC (KTRK) Houston TX', 'abc.ktrk.houston.tx.us'), ch('NBC (KPRC) Houston, TX', 'x.us'),
    ch('FOX (KDFW) Dallas TX', 'fox.kdfw.dallas.tx.us'), ch('FOX21 KXRM CO US', 'f.us'), ch('CTV Toronto', 'ctv.ca'), ch('Eagles @ Cowboys', 'e.us', 'NFL (Events)'), ch('Odd Local Thing', 'odd.us')];
  const names = (a) => area.pick(list, a).map((x) => x.item.name);
  assert.equal(area.pick(list, { show: 'all' }), null);
  assert.deepEqual(names({ show: 'cable', place: 'Houston TX' }), ['ABC (KTRK) Houston TX', 'NBC (KPRC) Houston, TX', 'ESPN US', 'TNT (East) US']);
  assert.deepEqual(names({ show: 'us', place: 'Dallas TX' }), ['FOX (KDFW) Dallas TX', 'TNT (West) US', 'TNT (East) US', 'ESPN US', 'Odd Local Thing']);
  assert.deepEqual(area.places(list).map((p) => p.name), ['Dallas TX', 'Houston TX']);
  assert.equal(area.inspect(ch('ABC (WJLA) District of Columbia')).place, 'Washington DC');
});
