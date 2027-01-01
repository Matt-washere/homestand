'use strict';
const test = require('node:test'); const assert = require('node:assert'); const Module = require('module');
const path = require('node:path'); const fs = require('node:fs'); const os = require('node:os'); const load = Module._load; Module._load = (r, ...a) => (r === 'electron' ? { app: { getPath: () => require('os').tmpdir() + '/homestand-unit' }, safeStorage: { isEncryptionAvailable: () => false } } : load(r, ...a));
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

test('add-on links: what people paste becomes a manifest address, and requests keep the settings in the link', () => {
  const a = require('../src/main/addons');
  assert.equal(a.manifestUrl('stremio://h.com/abc/manifest.json'), 'https://h.com/abc/manifest.json');
  assert.equal(a.manifestUrl(' https://h.com/x=1%7Cy=2/configure '), 'https://h.com/x=1%7Cy=2/manifest.json');
  assert.equal(a.manifestUrl('h.com'), 'https://h.com/manifest.json');
  assert.throws(() => a.manifestUrl('file:///C:/x/manifest.json'), /https/); assert.throws(() => a.manifestUrl('https://h.com/stremio/v1'), /old add-on format/);
  assert.equal(a.resourceUrl('https://h.com/x=1%7Cy=2/manifest.json', 'stream', 'series', 'tt1:2:3'), 'https://h.com/x=1%7Cy=2/stream/series/tt1%3A2%3A3.json');
  assert.equal(a.resourceUrl('https://h.com/manifest.json?k=1', 'catalog', 'movie', 'top', { genre: 'Sci-Fi & More', skip: 50, search: '' }), 'https://h.com/catalog/movie/top/genre=Sci-Fi%20%26%20More&skip=50.json?k=1');
  assert.throws(() => a.checkManifest({ a: 1 }), /isn't an add-on/);
});
test('add-ons are only asked for what they offer', () => {
  const { handles } = require('../src/main/addons');
  const m = { types: ['movie', 'series'], idPrefixes: ['tt'], resources: ['meta', { name: 'stream', types: ['movie'], idPrefixes: ['tt', 'kitsu:'] }] };
  assert.ok(handles(m, 'meta', 'series', 'tt1')); assert.ok(!handles(m, 'meta', 'movie', 'kitsu:1')); assert.ok(handles(m, 'stream', 'movie', 'kitsu:1'));
  assert.ok(!handles(m, 'stream', 'series', 'tt1')); assert.ok(!handles(m, 'subtitles', 'movie', 'tt1'));
});
test('carrying on: same file first, then the matching release for another episode, else ask', () => {
  const vod = require('../src/main/vod');
  const s = (n, file, group, how = 'play') => { vod.found.set(n, { s: { url: 'http://h/', behaviorHints: { filename: file, bingeGroup: group } } }); return { n, how }; };
  const raw = [s(-1, 'a.720', 'g720'), s(-2, 'a.1080', 'g1080'), s(-3, 'b.1080', 'g1080')];
  const pick = { video: 'a|series|x:1:1', file: 'b.1080', group: 'g1080' };
  assert.equal(vod.match(raw, pick, 'a|series|x:1:1').n, -3); assert.equal(vod.match(raw, pick, 'a|series|x:1:2').n, -2);
  assert.equal(vod.match(raw, { ...pick, group: 'other' }, 'a|series|x:1:2'), null);
});
test('SRT subtitles: commas, styling tags and line endings; specials sort last and future episodes are marked', () => {
  const vod = require('../src/main/vod');
  assert.deepEqual(vod.parseSubs('\uFEFF1\r\n00:00:01,500 --> 00:00:02,000\r\n{\\an8}<font color="#fff">Hi, 5,000 of you</font>\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\n<i>A</i>\r\nB\r\n'),
    [{ s: 1.5, e: 2, t: 'Hi, 5,000 of you' }, { s: 3600, e: 3601, t: '<i>A</i>\nB' }]);
  const e = vod.episodesOf({ videos: [{ id: 'x:0:1', season: 0, episode: 1 }, { id: 'x:1:1', season: 1, episode: 1, released: '2090-01-01' }] }, 'series');
  assert.deepEqual(e.map((x) => [x.id, x.s, x.soon > 0]), [['a|series|x:1:1', 1, true], ['a|series|x:0:1', 0, false]]);
});

test('imported watched episodes: bits line up, even after episodes were added in front', () => {
  const { watchedIds, convert } = require('../src/main/importer');
  const ids = Array.from({ length: 9 }, (_, i) => `tt2934286:1:${i + 1}`);
  const saved = 'tt2934286:1:5:5:eJyTZwAAAEAAIA=='; // the example from the format's own documentation
  assert.deepEqual(watchedIds(saved, ids), ids.slice(0, 5));
  assert.deepEqual(watchedIds(saved, ['new', ...ids]), ids.slice(0, 5));
  assert.deepEqual(watchedIds(saved, ids.slice(2)), ids.slice(2, 5));
  assert.deepEqual(watchedIds(saved, ['other']), []); assert.deepEqual(watchedIds('junk', ids), []);
  const r = convert({ _id: 'tt2934286', type: 'series', name: 'S', state: { watched: saved, video_id: 'tt2934286:1:6', timeOffset: 600000, duration: 1200000, lastWatched: '2025-01-01T00:00:00Z' } }, { videos: ids.map((id, i) => ({ id, season: 1, episode: i + 1 })) });
  assert.equal(r.progress.length, 6); assert.ok(r.progress.slice(0, 5).every((p) => p.done)); assert.deepEqual([r.progress[5].done, r.progress[5].pos, r.hide], [false, 600, false]);
  assert.ok(r.progress.every((p, i) => !i || p.ts > r.progress[i - 1].ts));
});
test('anime is animation made mainly in Japan', () => {
  const { isAnime } = require('../src/main/vod');
  const a = (country, type = 'series', genres = ['Animation']) => isAnime({ id: 'tt1', country, genres }, type);
  assert.ok(a('Japan')); assert.ok(a('Japan, United States')); assert.ok(!a('United States, Japan')); assert.ok(!a('Japan, United States', 'movie')); assert.ok(!a('Japan', 'series', ['Drama']));
  assert.ok(isAnime({ id: 'kitsu:1' }, 'series'));
});
test('backups: a wiped device gets everything back, ids follow a re-added playlist, and newer records win', () => {
  const store = require('../src/main/store'); const backup = require('../src/main/backup');
  const st = store.getState(); const wipe = () => { for (const k of ['progress', 'hidden', 'epCount', 'titles', 'picks', 'use', 'rate']) st[k] = {}; st.fav = { live: [], movie: [], series: [] }; st.recent = []; };
  wipe();
  store.save({ sources: [{ id: 'aaaa1111', type: 'm3u', name: 'P', urls: [{ url: 'http://h/SECRET.m3u', kind: 'auto' }], epgUrl: '', userAgent: '' }], addons: [{ id: 'ad1ad1ad', url: 'https://x.test/KEY/manifest.json', manifest: { id: 'x', name: 'X', resources: ['stream'] } }], subSize: 125, zoom: 1.5 });
  Object.assign(st.fav, { live: ['aaaa1111chan'], movie: ['a|movie|tt1'] });
  st.titles['a|movie|tt1'] = { id: 'a|movie|tt1', kind: 'movie', name: 'One', logo: '', year: '1999', rating: 7, genres: [], anime: false };
  st.progress['a|movie|tt1'] = { key: 'a|movie|tt1', ref: { kind: 'movie', id: 'a|movie|tt1' }, title: 'One', pos: 50, dur: 100, ts: 1000, done: false };
  st.progress.aaaa1111ep = { key: 'aaaa1111ep', ref: { kind: 'episode', id: 'aaaa1111ep', show: 'aaaa1111show', s: 1, e: 2 }, title: 'S', pos: 1, dur: 1, ts: 2000, done: true };
  st.rate['a|movie|tt1'] = { v: 'love', ts: 5 }; st.picks['a|movie|tt1'] = { addon: 'ad1ad1ad', video: 'a|movie|tt1', file: 'f', group: 'g' };
  const full = JSON.stringify(backup.make(true)); const bare = JSON.stringify(backup.make(false));
  assert.ok(!/SECRET|KEY/.test(bare)); assert.ok(/SECRET/.test(full));
  const all = { history: true, prefs: true, links: true };
  wipe(); store.save({ sources: [], addons: [], subSize: 100, zoom: 1 });
  const r = backup.restore(backup.parse(full), all);
  assert.deepEqual([r.saved, r.watched, r.liked, r.playlists, r.addons], [1, 1, 1, 1, 1]);
  assert.equal(store.load().subSize, 125); assert.equal(store.load().addons[0].url, 'https://x.test/KEY/manifest.json'); assert.equal(st.picks['a|movie|tt1'].addon, 'ad1ad1ad');
  const again = backup.restore(backup.parse(full), all); assert.deepEqual([again.saved, again.playlists, again.addons], [0, 0, 0]); // nothing doubles
  // The same playlist, added by hand on the new device, has another id.
  wipe(); store.save({ sources: [{ ...store.load().sources[0], id: 'bbbb2222' }] }); st.progress['a|movie|tt1'] = { key: 'a|movie|tt1', ref: { kind: 'movie', id: 'a|movie|tt1' }, pos: 90, dur: 100, ts: 9000, done: false };
  backup.restore(backup.parse(bare), all);
  assert.deepEqual(st.fav.live, ['bbbb2222chan']); assert.equal(st.progress.bbbb2222ep.ref.show, 'bbbb2222show'); assert.equal(st.progress['a|movie|tt1'].pos, 90);
  assert.throws(() => backup.parse('{"a":1}'), /isn't a Homestand backup/); assert.throws(() => backup.parse('nope'), /damaged/);
  const other = { ...JSON.parse(full), device: 'other', prefs: { zoom: 2, subSize: 'big', subColor: 'red;x:url(y)' } }; store.save({ zoom: 1 }); backup.restore(other, all);
  assert.equal(store.load().zoom, 1); assert.equal(store.load().subSize, 125); assert.equal(store.load().subColor, '#ffffff');
  wipe(); store.saveState(true);
});
test('games match channels named by city, short code or local station, but not another league', () => {
  const cat = require('../src/main/catalog'); const was = cat.live;
  const t = (full, loc, nick, abbr) => ({ name: nick, full, loc, nick, abbr }); const g = { league: 'nhl', name: 'Anaheim Ducks at Toronto Maple Leafs', state: 'in', start: Date.now(), nets: ['KCOP', 'MSG'], teams: [t('Anaheim Ducks', 'Anaheim', 'Ducks', 'ANA'), t('Toronto Maple Leafs', 'Toronto', 'Maple Leafs', 'TOR')] };
  const names = ['Anaheim @ Toronto', 'NHL: ANA vs. TOR', 'MNT (KCOP) Los Angeles CA', 'MSG US', 'MSG 2 US', 'MLB | Anaheim @ Toronto', 'Toronto News', 'NHL 001'];
  cat.live = () => names.map((name, i) => ({ id: 'x' + i, name, cat: 'Events' }));
  try { const r = Object.fromEntries(sports.channelsFor(g).map((c) => [c.name, c.why])); assert.deepEqual(r, { 'NHL: ANA vs. TOR': 'This game', 'MNT (KCOP) Los Angeles CA': 'KCOP', 'Anaheim @ Toronto': 'Same cities', 'MSG US': 'MSG' }); } finally { cat.live = was; }
});

test('a guide update that drops channels keeps what was known, and other guides only fill holes', () => {
  const H = 3600e3; const t0 = Math.floor(Date.now() / H) * H; const p = (a, b, t) => ({ s: t0 + a * H, e: t0 + b * H, t, d: '' });
  const before = new Map([['tbs.us', [p(0, 1, 'Old A'), p(1, 2, 'Old B'), p(2, 4, 'Old C')]], ['hln.us', [p(0, 2, 'Files')]], ['gone.us', [p(-9, -8, 'Yesterday')]]]);
  const fresh = new Map([['tbs.us', [p(0, 1, 'New A'), p(2, 3, 'New C')]]]);
  const m = epg.merge([fresh, before]);
  assert.deepEqual(m.get('tbs.us').map((x) => [x.t, (x.s - t0) / H, (x.e - t0) / H]), [['New A', 0, 1], ['Old B', 1, 2], ['New C', 2, 3], ['Old C', 3, 4]]);
  assert.equal(m.get('hln.us')[0].t, 'Files'); assert.equal(m.has('gone.us'), false);
  assert.equal(epg.merge([m]).get('tbs.us').length, 4);
});
test('channels are found in a guide that names them differently', () => {
  const ch = (name, id) => ({ id: name, name, epg: id, cat: 'TV', logo: '' });
  const net = epg.otherLookup([ch('TBS', 'tbs.east.us'), ch('TBS West', 'tbs.west.us'), ch('OWN (East) US', 'own.us'), ch('CNN CA', 'cnn.ca'), ch('ABC (KTRK) Houston TX', 'abc.ktrk.houston.tx.us')]);
  const find = (l, n) => [...(l.names.get(l.name(n)) || [])];
  assert.deepEqual(find(net, 'TBS HD'), ['tbs.east.us']); assert.deepEqual(find(net, 'TBS HD (Pacific)'), ['tbs.west.us']);
  assert.deepEqual(find(net, 'Oprah Winfrey Network HD'), ['own.us']); assert.deepEqual(find(net, 'CNN HD'), []);
  const local = epg.otherLookup([ch('ABC (KTRK) Houston TX', 'abc.ktrk.houston.tx.us'), ch('TBS', 'tbs.east.us')], true);
  assert.deepEqual(find(local, 'KTRK-DT'), ['abc.ktrk.houston.tx.us']); assert.deepEqual(find(local, 'KTRK-DT2'), []); assert.equal(local.names.size, 1);
});

test('the Sports page lists only channels for the sports chosen', () => {
  const list = (want) => sports.networks(want); const ch = ['NFL Network US', 'NHL Network US', 'ESPN US', 'Golf Channel US', 'NFL RedZone US'].map((name, i) => ({ id: 'n' + i, name, epg: '', cat: 'TV', logo: '' }));
  const catalog = require('../src/main/catalog'); const was = [catalog.live, catalog.card]; catalog.live = () => ch; catalog.card = (c) => ({ ...c });
  try {
    const nfl = list(['nfl', 'ncaaf']); assert.deepEqual(nfl.networks.map((n) => n.label), ['NFL Network', 'ESPN']); assert.equal(nfl.redzone.length, 0);
    const nhl = list(['nhl', 'redzone', 'golf']); assert.deepEqual(nhl.networks.map((n) => n.label), ['ESPN', 'NHL Network', 'Golf Channel']); assert.equal(nhl.redzone.length, 1);
    for (const k of Object.values(sports.NETWORKS).flatMap((v) => v.split(' '))) assert.ok(sports.LEAGUES[k] || sports.EXTRAS[k], k);
  } finally { [catalog.live, catalog.card] = was; }
});
test('a 4K HDR film is converted at the size of the screen it starts on, and keeps that size', (t) => {
  const s = { url: 'http://h/1.mkv', userAgent: 'x', info: { subs: [], audio: [{ index: 1, ch: 6 }], video: { codec: 'hevc', pix: 'yuv420p10le', w: 3840, h: 1600, index: 0, hdr: true } } };
  const vf = (x, o) => media.buildArgs(x, { start: 0, audio: -1, sub: -1, quality: -1, sdr: true, fit: true, ...o }).args.join(' ');
  if (!/libplacebo/.test(vf({ ...s }))) return t.skip('no Vulkan here');
  media.setAcross(() => 2560);
  try {
    const one = { ...s }; assert.match(vf(one), /w=2560:h=1066:/); media.setAcross(() => 3840); assert.match(vf(one), /w=2560:/); assert.doesNotMatch(vf({ ...s }), /w=/);
    media.setAcross(() => 2560); assert.doesNotMatch(vf({ ...s }, { fit: false }), /w=2560/); assert.doesNotMatch(vf({ ...s }, { sdr: false }), /w=2560/);
  } finally { media.setAcross(() => 0); }
});
test('Multiview tiles: big pictures and interlaced ones are made smaller, sound is stereo, menus pick a picture no bigger than 1080p', () => {
  const base = { live: true, url: 'http://h/1.ts', userAgent: 'x', info: { hls: false, subs: [], audio: [{ index: 1, ch: 6 }] } };
  const o = { start: 0, audio: -1, sub: -1, quality: -1 };
  const vid = (x) => ({ codec: 'h264', pix: 'yuv420p', w: 1920, h: 1080, index: 0, interlaced: false, ...x });
  const args = (s) => media.buildArgs(s, o).args.join(' ');
  const hd = args({ ...base, tile: true, info: { ...base.info, video: vid() } });
  assert.match(hd, /-c:v copy/); assert.match(hd, /-ac 2 .*-b:a 128k/);
  assert.match(args({ ...base, info: { ...base.info, video: vid() } }), /-b:a 224k/); // the single player is unchanged
  const uhd = args({ ...base, tile: true, cpu: true, info: { ...base.info, video: vid({ w: 3840, h: 2160 }) } });
  assert.doesNotMatch(uhd, /-c:v copy/); assert.match(uhd, /scale=-2:'min\(720,ih\)'/);
  const i = args({ ...base, tile: true, cpu: true, info: { ...base.info, video: vid({ interlaced: true }) } });
  assert.match(i, /bwdif=mode=send_frame/); assert.match(i, /libx264/);
  const v = [{ w: 3840, h: 2160, bandwidth: 20e6 }, { w: 1920, h: 1080, bandwidth: 8e6 }, { w: 1920, h: 1080, bandwidth: 9e6, hdr: true }, { w: 1280, h: 720, bandwidth: 4e6 }];
  assert.equal(media.tilePick(v), v[1]);
  assert.equal(media.tilePick([v[0]]), v[0]); // nothing small enough: the smallest there is
  assert.match(media.explain('HTTP error 458', false, true), /not allow this many at once/);
});
test('a download that goes quiet is given up on, and one that is only slow is not', async () => {
  const body = '#EXTM3U\n#EXTINF:-1 group-title="US",One\nhttp://x/live/a/b/1.ts\n';
  const srv = require('http').createServer((req, res) => {
    res.write(body);
    if (req.url === '/stall') return; // never says another word
    let n = 0; const t = setInterval(() => { if (++n > 4) { clearInterval(t); res.end(); } else res.write(`#EXTINF:-1 group-title="US",Ch ${n}\nhttp://x/live/a/b/${n + 1}.ts\n`); }, 120);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const at = (p) => ({ id: 's', type: 'm3u', name: 't', urls: [{ url: `http://127.0.0.1:${srv.address().port}${p}`, kind: 'live' }] });
  pl.setQuiet(300);
  try {
    assert.equal((await pl.loadSource(at('/slow'), () => {})).live.length, 5);
    const r = await pl.loadSource(at('/stall'), () => {}).then((c) => c.warning || 'no error', (e) => e.message);
    assert.match(r, /stopped sending/);
  } finally { pl.setQuiet(45000); srv.closeAllConnections(); srv.close(); }
});

// ---- downloads and casting ----
test('download file names are safe on Windows', () => {
  const { fileName, kindOf } = require('../src/main/downloads');
  assert.equal(fileName('Who? What: "A/B"', 'S1 E2 · Go'), 'Who What A B - S1 E2 · Go');
  assert.equal(fileName('CON', ''), 'Video CON');
  assert.equal(fileName('..\\..\\x', ''), '.. .. x');
  assert.equal(fileName('Wait...', ''), 'Wait');
  assert.equal(kindOf('http://x/a?b', 'Film.1080p.MKV'), 'mkv');
  assert.equal(kindOf('http://x/evil.exe'), '');
});
test('cast messages survive being packed and unpacked', () => {
  const { pack, unpack } = require('../src/main/cast');
  const body = { type: 'LOAD', title: 'Pokémon', long: 'x'.repeat(5000) };
  const b = pack('sender-0', 'receiver-0', 'urn:x', body);
  assert.equal(b.readUInt32BE(0), b.length - 4);
  assert.deepEqual(unpack(b.subarray(4)), { from: 'sender-0', to: 'receiver-0', ns: 'urn:x', body });
});
test('cast devices are read from an mDNS answer, speakers left out', () => {
  const { records, devicesIn, SERVICE } = require('../src/main/cast');
  const name = (n) => Buffer.concat([...n.split('.').map((p) => Buffer.concat([Buffer.from([Buffer.byteLength(p)]), Buffer.from(p)])), Buffer.from([0])]);
  const rec = (n, type, data) => { const h = Buffer.alloc(10); h.writeUInt16BE(type, 0); h.writeUInt16BE(1, 2); h.writeUInt16BE(data.length, 8); return Buffer.concat([name(n), h, data]); };
  const txt = (o) => Buffer.concat(Object.entries(o).map(([k, v]) => { const s = Buffer.from(`${k}=${v}`); return Buffer.concat([Buffer.from([s.length]), s]); }));
  const answer = (o) => { const n = 'abc.' + SERVICE; const h = Buffer.alloc(12); h.writeUInt16BE(4, 6); return Buffer.concat([h, rec(SERVICE, 12, name(n)), rec(n, 33, Buffer.concat([Buffer.from([0, 0, 0, 0, 0x1f, 0x49]), name('tv.local')])), rec(n, 16, txt(o)), rec('tv.local', 1, Buffer.from([10, 0, 0, 7]))]); };
  assert.deepEqual(devicesIn(records(answer({ id: 'z', fn: 'Living Room', md: 'SHIELD', ca: 5 })), '1.1.1.1'), [{ id: 'z', name: 'Living Room', model: 'SHIELD', host: '10.0.0.7', port: 8009 }]);
  assert.deepEqual(devicesIn(records(answer({ id: 'z', fn: 'Speaker', ca: 4 })), '1.1.1.1'), []);
  assert.throws(() => records(answer({ id: 'z' }).subarray(0, 60)));
});
test('cast subtitles are shifted to where the video starts', () => {
  const { vtt } = require('../src/main/cast');
  assert.equal(vtt([{ s: 1, e: 2, t: 'gone' }, { s: 99, e: 101.5, t: 'a --> b\n\nc' }, { s: 3700, e: 3701, t: 'late' }], 100), 'WEBVTT\n\n00:00:00.000 --> 00:00:01.500\na → b\nc\n\n01:00:00.000 --> 01:00:01.000\nlate\n');
});
test('black bars are found, and dark pictures say nothing', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/renderer/picture.js'), 'utf8');
  const blackEdges = new Function(src + ';return blackEdges')();
  const pic = (w, h, lit) => { const p = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (lit(x, y)) p.fill(200, (y * w + x) * 4, (y * w + x) * 4 + 3); return p; };
  assert.deepEqual(blackEdges(pic(160, 90, (x) => x >= 20 && x < 140), 160, 90), { l: 20, t: 0, r: 20, b: 0 });
  assert.deepEqual(blackEdges(pic(160, 90, () => true), 160, 90), { l: 0, t: 0, r: 0, b: 0 });
  assert.equal(blackEdges(pic(160, 90, (x, y) => x < 10 && y < 10), 160, 90), null);
});

test('learning an intro ahead of time only takes small copies that are ready', () => {
  const { smallest, neighbours, sizeIn } = require('../src/main/ahead');
  assert.equal(sizeIn('👤 88 💾 7.61 GB ⚙️'), 7.61e9);
  assert.equal(sizeIn('151.75 MB'), 151.75e6);
  const o = (n, name, text, more) => ({ n, how: 'play', name, text, file: '', size: 0, ...more });
  const pick = smallest([
    o(1, '[TB+] Torrentio 4k', '7.61 GB'), o(2, '[TB download] Torrentio', '150 MB'), o(3, '[TB+] Torrentio', 'Show - [1x02]\n151.75 MB'),
    o(4, '[TB⚡] Comet 720p', '', { size: 400e6, file: 'Show.S01E02.mkv' }), o(5, '[TB⚡] Comet', '', { size: 160e6, file: 'Show.S01E03.mkv' }),
    o(6, 'Direct', '200 MB'), o(7, '[TB⚡] Sample', '20 MB'), o(8, '[TB⏳] Comet', '170 MB'), o(9, '[TB⚡] Comet', 'whole season, no size'), o(10, '[TB+] P2P', '180 MB', { how: '' })
  ], { s: 1, e: 2, minutes: 45 });
  assert.deepEqual(pick.map((x) => x.n), [3, 4]);
  const two = [o(1, '[TB+]', '', { size: 150e6, file: 'Talking.Bad.S01E02.mp4' }), o(2, '[TB+]', '', { size: 160e6, file: "Breaking.Bad.S01E02.mkv" })];
  assert.deepEqual(smallest(two, { title: 'Breaking Bad', s: 1, e: 2, minutes: 45 }).map((x) => x.n), [2, 1]); // the right show first
  const eps = [[1, 1], [1, 2], [1, 3], [2, 1], [2, 2]].map(([s, e]) => ({ id: s + ':' + e, s, e }));
  assert.deepEqual(neighbours(eps, '1:1', 2).map((x) => x.id), ['1:2', '1:3']);
  assert.deepEqual(neighbours(eps, '1:2', 2).map((x) => x.id), ['1:3', '1:1']);
  assert.deepEqual(neighbours(eps, '2:2', 2).map((x) => x.id), ['2:1']);
});

test('Trakt: watching is reported, and the sign-in is renewed once and survives an outage', async () => {
  const seen = []; let down = true;
  const srv = require('http').createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => {
    seen.push([q.url, q.headers.authorization, b && JSON.parse(b)]); r.setHeader('content-type', 'application/json');
    if (q.url === '/oauth/token') { if (down) { r.writeHead(503); return r.end('{}'); } return setTimeout(() => r.end(JSON.stringify({ access_token: 'new', refresh_token: 'r2', expires_in: 86400 })), 50); }
    return r.end(q.url.includes('activities') ? '{"movies":{},"episodes":{}}' : '[]');
  }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  process.env.HOMESTAND_TRAKT_API = 'http://127.0.0.1:' + srv.address().port;
  const store = require('../src/main/store'); const file = require.resolve('../src/main/trakt'); delete require.cache[file]; const trakt = require(file);
  const was = store.load().trakt;
  try {
    store.save({ trakt: { id: 'x'.repeat(30), token: { access: 'old', refresh: 'r1', expires: Date.now() - 1000 } } });
    await assert.rejects(trakt.sync(true)); assert.ok(trakt.status().on, 'still signed in after an outage');
    down = false; seen.length = 0;
    await Promise.all([trakt.sync(true), trakt.sync(true)]);
    assert.equal(seen.filter(([u]) => u === '/oauth/token').length, 1); assert.equal(trakt.status().error, '');
    seen.length = 0;
    const ref = { kind: 'episode', id: 'a|series|tt0903747:2:4', show: 'a|series|tt0903747', s: 2, e: 4 };
    trakt.progress({ ref, pos: 10, dur: 100 }); trakt.progress({ ref, pos: 95, dur: 100 }); trakt.stopped();
    for (let i = 0; i < 50 && seen.length < 2; i++) await new Promise((ok) => setTimeout(ok, 20));
    assert.deepEqual(seen.map(([u, a, b]) => [u, a, b.show.ids.imdb, b.episode, b.progress]), [['/scrobble/start', 'Bearer new', 'tt0903747', { season: 2, number: 4 }, 10], ['/scrobble/stop', 'Bearer new', 'tt0903747', { season: 2, number: 4 }, 95]]);
  } finally { store.save({ trakt: was }); delete process.env.HOMESTAND_TRAKT_API; srv.close(); }
});

test('Trakt: the newest things arrive before the whole history, and a followed show keeps its next episode', async () => {
  const now = Date.now(); const iso = (ago) => new Date(now - ago).toISOString(); const show = { title: 'Followed', year: 2020, ids: { imdb: 'tt7000001' } }; const old = { title: 'Long ago', year: 2001, ids: { imdb: 'tt7000002' } };
  const dune = { title: 'Dune', year: 2021, runtime: 155, ids: { imdb: 'tt1160419' } }; let full = null; const asked = [];
  const answers = { '/sync/last_activities': { movies: { a: 2 }, episodes: {} }, '/sync/playback': [{ type: 'movie', movie: dune, progress: 40, paused_at: iso(60e3) }],
    // as Trakt answers since late 2026: which shows were watched, but not which episodes
    '/sync/watched/shows': [{ show, plays: 2, last_watched_at: iso(30e3) }] };
  const seen2 = { type: 'episode', watched_at: iso(30e3), show, episode: { season: 1, number: 2 } }; const long = { type: 'episode', watched_at: iso(900 * 864e5), show: old, episode: { season: 1, number: 1 } }; let lately = [seen2];
  const srv = require('http').createServer((q, r) => { const u = new URL(q.url, 'http://x'); const p = u.pathname; const whole = p === '/sync/history' && !u.searchParams.get('start_at'); asked.push(whole ? 'whole' : p); const go = () => { r.setHeader('content-type', 'application/json'); if (whole) r.setHeader('x-pagination-page-count', 2); r.end(JSON.stringify(whole ? (u.searchParams.get('page') === '2' ? [long] : [seen2]) : p === '/sync/history' ? lately : answers[p] || [])); }; if (whole && full) full.then(go); else go(); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  process.env.HOMESTAND_TRAKT_API = 'http://127.0.0.1:' + srv.address().port;
  const store = require('../src/main/store'); const vod = require('../src/main/vod'); const file = require.resolve('../src/main/trakt'); delete require.cache[file]; const trakt = require(file);
  const was = store.load().trakt; const st = store.getState(); const kept = JSON.stringify([st.progress, st.hidden, st.titles]);
  const id = vod.uid('series', 'tt7000001'), ep = (n) => vod.uid('series', 'tt7000001:1:' + n), film = vod.uid('movie', 'tt1160419'), gone = vod.uid('series', 'tt7000002');
  try {
    st.progress[ep(1)] = { key: ep(1), ref: { kind: 'episode', id: ep(1), show: id, s: 1, e: 1 }, pos: 1, dur: 1, ts: now - 864e5, done: true };
    store.save({ trakt: { id: 'x'.repeat(30), last: 'older', token: { access: 'a', refresh: 'r', expires: now + 864e5 } } });
    let go; full = new Promise((ok) => { go = ok; }); let told = 0;
    trakt.begin((d) => { told += d.synced || 0; });
    assert.deepEqual(await trakt.fresh, { changed: true }); // while the whole history is still on its way
    assert.equal(st.progress[film].pos, 0.4 * 155 * 60); assert.ok(st.progress[ep(2)].done); assert.ok(!st.progress[vod.uid('series', 'tt7000002:1:1')]); assert.equal(told, 2);
    go(); await trakt.sync();
    assert.ok(st.progress[vod.uid('series', 'tt7000002:1:1')].done); assert.ok(st.hidden[gone], 'old history stays off Continue watching'); assert.ok(!st.hidden[id], 'a followed show stays on it');
    const n = asked.length; await trakt.look(); assert.equal(asked.length, n, 'not again within a minute');
    lately = [{ ...seen2, watched_at: iso(10e3), episode: { season: 1, number: 3 } }]; await trakt.sync(); assert.ok(!asked.slice(n).includes('whole'), 'the whole history once a day at most');
    assert.ok(st.progress[ep(3)].done, 'something missed before comes in even when Trakt says nothing changed');
    const seen = require('../src/main/seen'); const list = [1, 2, 3, 4, 5].map((e) => ({ id: ep(e), s: 1, e, soon: e === 5 ? now + 864e5 : 0 })); assert.equal(seen.unwatched(list), 1); assert.equal(seen.unwatched(list.filter((e) => e.e !== 4)), 0, 'watched elsewhere: not new'); assert.equal(seen.unwatched([{ id: 'none', s: 1, e: 1 }]), 1);
  } finally { [st.progress, st.hidden, st.titles] = JSON.parse(kept); store.save({ trakt: was }); delete process.env.HOMESTAND_TRAKT_API; srv.close(); }
});

test('Continue watching: a show’s episodes are there at once next time, and news about them is noticed', async () => {
  let n = 0; let eps = 2; const video = (e) => ({ id: 'mz1:1:' + e, season: 1, episode: e, name: 'Part ' + e, released: '2021-01-0' + e + 'T00:00:00Z' });
  const srv = require('http').createServer((q, r) => { n++; setTimeout(() => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ meta: { id: 'mz1', type: 'series', name: 'Noted', status: 'Ended', videos: Array.from({ length: eps }, (_, i) => video(i + 1)) } })); }, 80); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const store = require('../src/main/store'); const was = store.load().addons; const f = store.file('lists.json'); fs.rmSync(f, { force: true });
  const opened = () => { for (const x of ['vod', 'addons']) delete require.cache[require.resolve('../src/main/' + x)]; return require('../src/main/vod'); }; const key = 'a|series|mz1';
  try {
    store.save({ addons: [{ id: 'z', url: 'http://127.0.0.1:' + srv.address().port + '/manifest.json', manifest: { id: 'z', name: 'Z', types: ['series'], idPrefixes: ['mz'], resources: ['meta'], catalogs: [] } }] });
    const first = await opened().listedSoon(key); assert.equal(first.eps.length, 2); assert.equal(n, 1);
    for (let i = 0; i < 100 && !fs.existsSync(f); i++) await new Promise((ok) => setTimeout(ok, 50));
    eps = 3; const again = opened(); let told = 0; const heard = new Promise((ok) => again.onNews(() => { told++; ok(); }));
    const t = Date.now(); const quick = await again.listedSoon(key); assert.ok(Date.now() - t < 60); assert.deepEqual(quick, { ...first, eps: first.eps.map((e) => ({ ...e, plot: '', logo: '', streams: [] })) });
    await heard; assert.equal((await again.listedSoon(key)).eps.length, 3); assert.equal(told, 1);
  } finally { store.save({ addons: was }); fs.rmSync(f, { force: true }); srv.close(); opened(); }
});
test('live TV kept for rewinding: reads back what was fed, forgets the oldest, and cleans up', async () => {
  const { spawnSync } = require('child_process'); const fs = require('fs'); const path = require('path');
  const rw = require('../src/main/rewind'); const { initLength } = require('../src/renderer/boxes');
  const r = spawnSync(path.join(__dirname, '..', 'vendor', 'ffmpeg', 'ffmpeg.exe'), ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25', '-f', 'lavfi', '-i', 'sine=440', '-t', '40', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    '-movflags', '+empty_moov+default_base_moof+frag_discont+negative_cts_offsets+frag_keyframe', '-frag_duration', '400000', '-f', 'mp4', 'pipe:1'], { maxBuffer: 1e9 });
  const all = r.stdout; const head = initLength(all); assert.ok(head > 0, String(r.stderr));
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'homestand-rewind-')); rw.setFolder(path.join(dir, 'live')); assert.ok(rw.room() > 0);
  const k = new rw.Rewind({ most: 1e9, seconds: 20, fileSize: 1e5 }); assert.equal(k.begin(), 0);
  for (let i = 0; i < all.length; i += 7919) k.feed(all.subarray(i, i + 7919));
  await k.writing;
  assert.ok(k.to > 38 && k.to - k.from <= 20.5, `${k.from} to ${k.to}`);
  assert.ok(k.pieces.every((p) => !p.data), 'on disk, not in memory');
  assert.ok(fs.readdirSync(path.join(dir, 'live')).length <= k.files.length, 'old files are gone');
  const n = k.find(30); const p = k.pieces.find((x) => x.n === n); assert.ok(p.key && p.t <= 30 && p.t > 27, `starts at ${p.t}`);
  k.end('');
  const got = []; for await (const d of k.read(n, () => false)) got.push(d);
  assert.ok(got[0].equals(all.subarray(0, head)), 'the header comes first');
  const body = Buffer.concat(got.slice(1)); assert.ok(all.includes(body), 'the same bytes, in order');
  assert.ok(k.begin() >= k.to + 0.5, 'a new run carries on after what is there');
  const slow = k.read(0, () => false); await slow.next(); const next = await slow.next(); assert.ok(next.value.length, 'reading from a part that is gone starts at the oldest there is'); await slow.return();
  await k.close(); assert.deepEqual(fs.readdirSync(path.join(dir, 'live')), []);
  rw.clear(); fs.rmSync(dir, { recursive: true });
});

test('an intro is recognised from fingerprints the TV sends a bit at a time', () => {
  const heard = require('../src/main/heard');
  let q = 11;
  const r = () => (q = (q * 48271) % 2147483647);
  const noise = (n) => Array.from({ length: n }, () => (r() * 2) >>> 0);
  const at = (s) => Math.round(s / heard.STEP);
  const theme = noise(at(40));
  const episode = (s) => [...noise(at(s)), ...theme, ...noise(at(200))];
  const file = path.join(os.tmpdir(), 'homestand-heard-test.json'); fs.rmSync(file, { force: true }); heard.setFile(file); // what an earlier run learned would give it away
  heard.learn('tt1|any', [{ id: 'e2', fp: episode(60), intro: { s: 60, e: 100 } }]);
  let found = null;
  heard.start({ sid: 'x', key: 'tt1|any', id: 'e1', tell: (i) => { found = i; } });
  const all = episode(95);
  const piece = { from: 0, fp: [] };
  heard.hand('other', { from: 0, fp: all }); // someone else's
  assert.equal(found, null);
  while (!found && piece.fp.length < all.length) { piece.fp.push(...all.slice(piece.fp.length, piece.fp.length + 32)); heard.hand('x', piece); }
  assert.ok(Math.abs(found.s - 95) < 0.5 && Math.abs(found.e - 135) < 0.5, JSON.stringify(found));
  assert.ok(piece.fp.length * heard.STEP < 95 + 12, 'a few seconds of the theme are enough');
  heard.stop();
});

test('shared code only uses patterns the TV can load', () => {
  // Node on Android has no language data. One \p{...} pattern in a file and the app can't start.
  const dir = path.join(__dirname, '..', 'src', 'main');
  for (const f of fs.readdirSync(dir)) if (f !== 'mine.js') assert.ok(!/\/[^/\n]*\\p\{\w[^/\n]*\/\w*u/.test(fs.readFileSync(path.join(dir, f), 'utf8')), f);
});

test('the Windows app only takes an update that is newer and has a fingerprint', () => {
  const { read, newer } = require('../src/main/update');
  assert.ok(newer('v1.10.0', '1.9.9') && newer('2.0.0', '1.9.9') && !newer('1.7.0', '1.7.0') && !newer('v1.6.9', '1.7.0') && !newer('nightly', '1.7.0'));
  const url = 'https://github.com/Matt-washere/homestand/releases/download/v1.8.0/Homestand-Setup-1.8.0.exe';
  const rel = (asset, more) => ({ tag_name: 'v1.8.0', body: '- One **new** thing\n- Another\n\nDownload it below.', assets: [{ name: 'Homestand-Shield.apk' }, { name: 'Homestand-Setup-1.8.0.exe', size: 2e8, digest: 'sha256:' + 'a'.repeat(64), browser_download_url: url, ...asset }], ...more });
  assert.deepEqual(read(rel(), '1.7.0'), { version: '1.8.0', size: 2e8, sha256: 'a'.repeat(64), url, notes: ['One new thing', 'Another'] });
  assert.equal(read(rel(), '1.8.0'), null); assert.equal(read(rel({ digest: null }), '1.7.0'), null); assert.equal(read(rel({}, { draft: true }), '1.7.0'), null);
  assert.equal(read(rel({ browser_download_url: 'https://example.test/Homestand-Setup-1.8.0.exe' }), '1.7.0'), null); assert.equal(read(null, '1.7.0'), null);
});

test('subtitles come on by themselves only when asked to', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'dom.js'), 'utf8');
  const langName = (l) => ({ en: 'English', eng: 'English', ja: 'Japanese', jpn: 'Japanese', es: 'Spanish' }[l] || l);
  const { wantSubs } = new Function('langName', code.slice(code.indexOf('function wantSubs'), code.indexOf('function h(tag')) + 'return { wantSubs };')(langName);
  const au = (...l) => l.map((lang, index) => ({ index, lang, title: '' })); const s = { subLang: 'en', subLang2: '', subWhen: 'foreign' };
  assert.equal(wantSubs({ audio: au('eng') }, s, -1), false); assert.equal(wantSubs({ audio: au('jpn'), anime: true }, s, -1), true);
  assert.equal(wantSubs({ audio: au('jpn', 'eng'), anime: true }, s, 1), false); assert.equal(wantSubs({ audio: au('jpn', 'eng') }, s, 0), true);
  assert.equal(wantSubs({ audio: au('') }, s, -1), false); assert.equal(wantSubs({ audio: au('und'), anime: true }, s, -1), true); assert.equal(wantSubs({ audio: au(''), anime: true, dub: true }, s, -1), false);
  assert.equal(wantSubs({ audio: au('eng') }, { ...s, subWhen: '' }, -1), true); assert.equal(wantSubs({ audio: au('jpn') }, { ...s, subWhen: 'off' }, -1), false);
});
test('trailers that are not widescreen are enlarged to cover the space', () => {
  const { cover } = require('../src/main/dubs');
  assert.equal(cover(200, 113), 1); assert.equal(cover(200, 150), 1.33); assert.equal(cover(200, 84), 1.34); assert.equal(cover(113, 200), 1); assert.equal(cover(), 1);
});
test('shows with a while to wait go in a row of their own', () => {
  const { split } = require('../src/main/upnext'); const now = Date.now(); const d = 864e5;
  const r = split([{ id: 'half' }, { id: 'stick', wait: true, due: now + d }, { id: 'jackal', wait: true, turn: true, due: now + 68 * d }, { id: 'week', wait: true, turn: true, due: now + 5 * d }, { id: 'far', wait: true, due: now + 20 * d }, { id: 'tomorrow', wait: true, turn: true, season: true, due: now + d / 2 }, { id: 'fallout', wait: true, due: 0 }], now);
  assert.deepEqual(r.next.map((x) => x.id), ['half', 'stick', 'tomorrow']); assert.deepEqual(r.later.map((x) => x.id), ['week', 'far', 'jackal']);
});
test('a season is labelled with the year it started', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'dom.js'), 'utf8'); const seasonYear = new Function(code.slice(code.indexOf('function seasonYear')) + 'return seasonYear;')();
  const eps = [{ s: 1, at: Date.UTC(2015, 11, 20) }, { s: 1, at: Date.UTC(2016, 0, 5) }, { s: 2, at: 0 }, { s: 0, at: Date.UTC(2014, 1, 1) }];
  assert.equal(seasonYear(eps, 1), '2015'); assert.equal(seasonYear(eps, 2), ''); assert.equal(seasonYear(eps, 0), '');
});
test('subtitles kept ready are the full ones in a preferred language', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'dom.js'), 'utf8');
  const langName = (l) => ({ eng: 'English', spa: 'Spanish' }[l] || l);
  const ownSub = new Function('langName', code.slice(code.indexOf('function ownSub')) + 'return ownSub;')(langName);
  const sub = (index, lang, title = '', o = {}) => ({ index, lang, title, type: 'text', forced: false, ...o });
  const l = [sub(3, 'spa'), sub(4, 'eng', 'Signs & Songs'), sub(5, 'eng', 'Full'), sub(6, 'eng', '', { forced: true })];
  assert.equal(ownSub(l, ['English', 'Spanish']).index, 5); assert.equal(ownSub(l, ['French', 'Spanish']).index, 3); assert.equal(ownSub(l, ['French']), null);
  const pics = [sub(3, 'eng', '', { type: 'image' }), sub(4, '')]; assert.equal(ownSub(pics, ['English']), null); assert.equal(ownSub(pics, ['English'], true).index, 3); assert.equal(ownSub(pics, ['Unknown']).index, 4);
});
test('release schedule: dates from two lists become one', () => {
  const { merge, ended } = require('../src/main/schedule'); const now = Date.UTC(2026, 11, 21); const d = 864e5; const ep = (s, e, at, title = '', more) => ({ s, e, at, title, ...more });
  const own = [ep(0, 1, 0, 'Old special'), ep(1, 1, now - 9 * d), ep(1, 2, now - 2 * d), ep(1, 3, now + 5 * d, 'Real name'), ep(1, 4, 0, 'Episode 4'), ep(2, 1, 0, 'TBA')];
  const r = merge(own, [ep(1, 2, now + d, 'late'), ep(1, 3, now + 5 * d - 3 * 36e5, 'TBA', { timed: true }), ep(1, 4, now + 12 * d, 'Four'), ep(1, 5, now + 19 * d)], now);
  assert.deepEqual(r.next.map((e) => [e.s, e.e, e.title]), [[1, 3, 'Real name'], [1, 4, 'Four'], [1, 5, '']]); assert.equal(r.next[0].timed, true); assert.equal(r.next[0].at, now + 5 * d - 3 * 36e5);
  assert.deepEqual(r.later.map((e) => [e.s, e.e, e.title]), [[2, 1, '']]); assert.equal(r.last.e, 2);
  // Numbered by year elsewhere: the same day isn't listed twice, and a new day has no made-up season.
  const y = merge([ep(23, 1, now - d), ep(23, 2, now + 6 * d)], [ep(2026, 9, now + 6 * d + 36e5, 'Episode 1181'), ep(2027, 1, now + 13 * d, 'Episode 1182')], now).next;
  assert.deepEqual(y.map((e) => [e.s, e.e, e.title]), [[23, 2, ''], [0, 0, 'Episode 1182']]);
  // Shown an hour ago according to the exact list: not upcoming, whatever the rough date says.
  assert.equal(merge([ep(1, 1, now + 2 * 36e5)], [ep(1, 1, now - 36e5)], now).next.length, 0);
  assert.ok(ended('Ended') && ended('Canceled') && !ended('Continuing') && !ended(''));
});
test('continue watching: caught-up shows wait for the next episode, and new ones come first', () => {
  const { after, sort } = require('../src/main/upnext'); const now = Date.UTC(2026, 11, 21); const d = 864e5;
  const ep = (n, off, x) => ({ id: 'e' + n, s: 1, e: n, at: off === null ? 0 : now + off * d, soon: off > 0 ? now + off * d : 0, tba: off === null, ...x });
  const eps = [ep(1, -21), ep(2, -14), ep(3, -7), ep(4, 2), ep(5, 9)];
  assert.deepEqual((({ wait, next, due }) => [wait, next.id, due])(after({ eps, id: 'e3', ts: now - d, now })), [true, 'e4', now + 2 * d]);
  const two = after({ eps, id: 'e1', ts: now - 20 * d, now }); assert.deepEqual([two.next.id, two.plus, two.at], ['e2', 2, now - 7 * d]); // finished 1 before 2 and 3 came out
  assert.equal(after({ eps, id: 'e1', ts: now - d, now }).plus, 0); // working through old ones: nothing is new
  assert.equal(after({ eps: [ep(1, -9), ep(2, null)], id: 'e1', ts: now - 400 * d, now }).next.id, 'e2');
  assert.equal(after({ eps: [ep(1, -9)], id: 'e1', ts: now - d, now }).wait, true); assert.equal(after({ eps: [ep(1, -900)], id: 'e1', ts: now - 400 * d, now }), null);
  assert.equal(after({ eps: [ep(1, -9)], id: 'e1', ts: now - d, ended: true, now }), null); assert.equal(after({ eps, id: 'gone', ts: now, now }), null);
  assert.equal(after({ eps: [ep(1, -9), ep(2, -3, { s: 0 })], id: 'e1', ts: now - d, ended: true, now }), null); // a finished show's specials aren't next
  assert.deepEqual(sort([{ id: 'late', wait: true, due: now + 9 * d, ts: 1 }, { id: 'tba', wait: true, due: 0, ts: 9 }, { id: 'half', ts: now - d }, { id: 'soon', wait: true, due: now + d, ts: 1 }, { id: 'new', plus: 1, at: now - 2 * d, ts: 1 }, { id: 'old', plus: 1, at: now - 40 * d, ts: 1 }], now).map((x) => x.id), ['new', 'half', 'old', 'soon', 'late', 'tba']);
});
test('episodes with no date after the last one out are announced, not out', () => {
  const l = require('../src/main/vod').episodesOf({ videos: [{ id: 'a', season: 1, episode: 1, released: '2020-01-01' }, { id: 'b', season: 1, episode: 2 }, { id: 'c', season: 1, episode: 3, released: '2020-02-01' }, { id: 'd', season: 2, episode: 1 }, { id: 'x', season: 0, episode: 1, released: '2020-03-01' }] }, 'series');
  assert.deepEqual(l.map((e) => !!e.tba), [false, false, false, true, false]);
  assert.ok(require('../src/main/vod').episodesOf({ videos: [{ id: 'a', season: 1, episode: 1 }, { id: 'b', season: 1, episode: 2 }] }, 'series').every((e) => !e.tba)); // a list without dates says nothing
});

test('anime trailers: dubbed ones are told apart by their titles', () => {
  const { score } = require('../src/main/dubs');
  const s = (title, by = 'Crunchyroll') => score({ title, by });
  assert.ok(s('Solo Leveling | DUB TRAILER') > s('Solo Leveling | OFFICIAL TRAILER'));
  assert.ok(s('Black Clover – SimulDub™ Trailer') > s('Black Clover CONTINUES | OFFICIAL PREVIEW'));
  assert.ok(s('Official English Dub Trailer') >= s('Official English Trailer 2'));
  assert.ok(s('OFFICIAL English Subtitled Trailer 3', 'Crunchyroll Dubs') < s('Official Trailer'));
  assert.ok(s('2022年10月新番《鏈鋸人》30秒預告') < s('MAIN TRAILER'));
  assert.equal(s('Dublin Nights | Trailer'), 0);
});

test('people: the right person, no loose matches, and each title once', () => {
  const p = require('../src/main/people');
  const rows = [{ who: 'nm1', imdb: 'tt1' }, { who: 'nm2', imdb: 'tt2' }];
  assert.equal(p.whose(rows, ['nm1', 'nm2'], 'tt2')[0].who, 'nm2');
  assert.equal(p.whose(rows, ['nm1', 'nm2'], '')[0].who, 'nm1');
  assert.equal(p.credited({ cast: ['Mariana Treviño'] }, 'Mariana Trevino'), true);
  assert.equal(p.credited({ cast: ['Bard'], director: undefined }, 'Brad Bird'), false);
  const m = p.merge([{ imdb: 'tt1', kind: 'movie', name: 'A', year: '2001' }, { imdb: 'tt2', kind: 'series', name: '', year: '' }], [{ imdb: 'tt1', kind: 'movie', at: 3, name: 'A', year: '' }, { imdb: 'tt9', kind: 'series', at: 0, name: 'New', year: '2026' }]);
  assert.deepEqual(m.map((r) => [r.imdb, r.year]), [['tt1', '2001'], ['tt9', '2026']]);
});

test('people: from a playlist, only the titles it has', () => {
  const info = require('../src/main/info'); const catalog = require('../src/main/catalog'); const was = { all: catalog.all, card: catalog.card };
  const have = { movie: [{ id: 'm1', name: 'EN - Cars 2 (4K)', year: '2011' }, { id: 'm2', name: 'Cars', year: '1999' }, { id: 'm3', name: 'Whatever', imdb: 'tt5' }, { id: 'm4', name: 'Loki', year: '2021' }], series: [{ id: 's1', name: 'Loki', yr: 2021 }] };
  catalog.all = (k) => have[k]; catalog.card = (it) => ({ id: it.id });
  try {
    const l = [{ imdb: 'tt1', kind: 'series', name: 'Loki', year: '2021' }, { imdb: 'tt2', kind: 'movie', name: 'Cars', year: '2006' }, { imdb: 'tt5', kind: 'movie', name: 'Wonder', year: '2017' }, { imdb: 'tt3', kind: 'movie', name: 'Cars 2', year: '2011' }];
    assert.deepEqual(info.inPlaylist(l).map((c) => c.id), ['s1', 'm3', 'm1']);
  } finally { Object.assign(catalog, was); }
});

test('finished titles go to Watched, and a show comes back with a new season', async () => {
  const store = require('../src/main/store'); const seen = require('../src/main/seen'); const now = Date.now(); const d = 864e5;
  const ep = (s, e, at = now - 900 * d, o = {}) => ({ id: `x${s}:${e}`, s, e, at, ...o }); const one = [ep(1, 1), ep(1, 2), ep(2, 1), ep(2, 2), ep(0, 1)];
  const has = (...l) => (id) => l.includes(id); const all = has('x2:1', 'x2:2');
  assert.equal(seen.finished({ eps: one, ended: true, status: 'Ended' }, all), 'yes', 'season 1 may have been watched elsewhere, and specials don’t count');
  assert.equal(seen.finished({ eps: one, ended: true }, has('x2:2')), '', 'only the finale'); assert.equal(seen.finished({ eps: one, ended: true }, has('x1:1', 'x1:2', 'x2:1')), '');
  assert.equal(seen.finished({ eps: one, ended: false, status: 'Continuing' }, all), 'yes', 'between seasons'); assert.equal(seen.finished({ eps: one }, all), 'yes');
  assert.equal(seen.finished({ eps: [...one.slice(0, 4), ep(3, 1, now + 200 * d, { soon: now + 200 * d }), ep(4, 1, 0, { tba: true })], status: 'Continuing' }, all), 'yes', 'the next season is far off');
  assert.equal(seen.finished({ eps: [...one.slice(0, 4), ep(2, 3, now + 200 * d, { soon: now + 200 * d })], status: 'Continuing' }, all), 'up', 'the season isn’t over'); assert.equal(seen.finished({ eps: [...one.slice(0, 4), ep(2, 3, 0, { tba: true })], status: 'Continuing' }, all), 'up');
  assert.equal(seen.finished({ eps: [ep(1, 1, now - 5 * d)] }, has('x1:1')), 'up', 'no status, and just out'); assert.equal(seen.finished({ eps: [...one.slice(0, 4), ep(3, 1, now + d / 2, { soon: now + d / 2 })], ended: true }, all), 'up');
  const st = store.getState(); for (const k of ['progress', 'seen', 'kept', 'looked', 'back', 'hidden']) st[k] = {}; st.fav.movie = ['m1', 'm2']; st.fav.series = ['x', 'y'];
  const saw = (id, show, ts) => { st.progress[id] = { key: id, ref: show ? { kind: 'episode', id, show } : { kind: 'movie', id }, pos: 1, dur: 1, done: true, ts }; };
  saw('m1', '', now - 50 * d); saw('m3', '', now - 60 * d); for (const e of one.slice(0, 4)) saw(e.id, 'x', now - 40 * d); saw('y1:1', 'y', now - 3 * d);
  let l = { x: { eps: one, ended: true, status: 'Ended' }, y: { eps: [{ ...ep(1, 1, now - 5 * d), id: 'y1:1' }], ended: false, status: 'Continuing' } }; const list = async (id) => l[id];
  assert.deepEqual(await seen.sweep(list, () => false), { n: 2, back: [] }); assert.deepEqual(st.fav.movie, ['m2']); assert.deepEqual(st.fav.series, ['y']);
  assert.deepEqual(Object.keys(st.seen).sort(), ['m1', 'm3', 'x']); assert.equal(seen.caughtUp('y'), true);
  assert.ok(seen.over('m1') && !seen.over('m2')); store.toggleFav('movie', 'm1'); assert.equal(seen.movies(), 1, 'one put back among the saved goes to Watched again'); assert.deepEqual(st.fav.movie, ['m2']); store.save({ moveSeen: false }); store.toggleFav('movie', 'm1'); seen.movies(); assert.ok(st.fav.movie.includes('m1'), 'unless that’s turned off'); store.save({ moveSeen: true }); seen.movies();
  l = { ...l, x: { eps: [...one.slice(0, 4), ep(3, 1, now - d), ep(3, 2, now - d), one[4]], ended: false, status: 'Continuing' } };
  assert.deepEqual((await seen.sweep(list, () => false)).back, [], 'looked at a moment ago');
  assert.deepEqual((await seen.sweep(list, () => false, true)).back, ['x'], 'asked to look again'); assert.equal(st.fav.series[0], 'x'); assert.ok(!st.seen.x && st.back.x); assert.equal(st.epCount.x, 5, 'two of seven are new');
  const soon = (n) => since([...one.slice(0, 4), ep(3, 1, now + n * d, { soon: now + n * d })]).length; const since = (eps) => seen.since({ eps }, (id) => !id.startsWith('x3'), now - 40 * d);
  assert.equal(soon(0.9), 1, 'out tomorrow'); assert.equal(soon(1.5), 0); assert.equal(soon(20), 0);
  // The date was known, so it's looked at again the moment that's a day away, even though it was looked at lately.
  st.seen.w = now - 40 * d; saw('w1:1', 'w', now - 40 * d); const due = now + d / 2; st.looked.w = { ts: now - 40 * d, at: now - 0.7 * d, due }; l.w = { eps: [{ ...ep(1, 1), id: 'w1:1' }, { ...ep(2, 1, due, { soon: due }), id: 'w2:1' }], status: 'Continuing' };
  assert.deepEqual((await seen.sweep(list, () => false)).back, ['w']); assert.equal(st.fav.series[0], 'w'); delete st.progress['w1:1']; st.fav.series.shift();
  st.looked.x.at = 0; assert.deepEqual(await seen.sweep(list, () => false), { n: 0, back: [] }); assert.ok(st.fav.series.includes('x'));
  saw('m2', '', now); store.save({ moveSeen: false }); seen.movies(); assert.ok(st.seen.m2 && st.fav.movie.includes('m2')); store.save({ moveSeen: true }); seen.forget('m2'); seen.movies(); assert.ok(!st.seen.m2, 'marked unwatched');
});

test('a TV with add-ons reads only channels, keeps what was watched, and reads the rest when asked to', async () => {
  const { spawnSync } = require('node:child_process'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homestand-slim-'));
  const run = `
    const Module = require('module'); const load = Module._load; Module._load = (r, ...a) => (r === 'electron' ? { app: { getPath: () => ${JSON.stringify(dir)} }, safeStorage: { isEncryptionAvailable: () => false } } : load(r, ...a));
    const store = require('./src/main/store'), catalog = require('./src/main/catalog'), hits = [], out = [];
    const list = { '/live': '#EXTM3U\\n#EXTINF:-1,ESPN\\nhttp://h/live/1.ts\\n', '/movies': '#EXTM3U\\n#EXTINF:-1,Heat (1995)\\nhttp://h/1.mkv\\n#EXTINF:-1,Jaws (1975)\\nhttp://h/2.mkv\\n', '/auto': '#EXTM3U\\n#EXTINF:-1,CNN\\nhttp://h/live/2.ts\\n#EXTINF:-1,Alien (1979)\\nhttp://h/3.mkv\\n' };
    const srv = require('http').createServer((q, s) => { hits.push(q.url); s.end(list[q.url] || ''); }).listen(0, '127.0.0.1', async () => {
      const at = 'http://127.0.0.1:' + srv.address().port; const say = () => { const c = catalog.counts(); out.push([c.live, c.movie, hits.splice(0).filter((x) => list[x]).join()]); };
      store.save({ vodMode: 'playlist', guideBackup: false, fetchInfo: false, sources: [{ id: 'cccc3333', type: 'm3u', name: 'P', urls: [['/live', 'live'], ['/movies', 'movie'], ['/auto', 'auto']].map(([u, kind]) => ({ url: at + u, kind })) }] });
      await catalog.refresh(false); say();
      const heat = catalog.all('movie').find((x) => x.name === 'Heat').id; store.getState().progress[heat] = { ref: { kind: 'movie', id: heat } };
      store.save({ vodMode: 'addons' }); await catalog.refresh(false); say();
      await catalog.refresh(true); say(); out.push(catalog.all('movie').map((x) => x.name).join());
      store.save({ vodMode: 'playlist' }); await catalog.refresh(false); say();
      console.log(JSON.stringify(out)); process.exit();
    });`;
  const r = spawnSync(process.execPath, ['-e', run], { cwd: path.join(__dirname, '..'), env: { ...process.env, HOMESTAND_SLIM: '1' }, encoding: 'utf8', timeout: 20000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(JSON.parse(r.stdout || JSON.stringify(r.stderr)), [[2, 3, '/live,/movies,/auto'], [2, 1, ''], [2, 1, '/live,/auto'], 'Heat', [2, 3, '/live,/movies,/auto']]);
});

test('a playlist that fails with nothing saved is tried again by itself, and what went wrong is noted', async () => {
  const { spawnSync } = require('node:child_process'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homestand-retry-'));
  const run = `
    const Module = require('module'); const load = Module._load; Module._load = (r, ...a) => (r === 'electron' ? { app: { getPath: () => ${JSON.stringify(dir)} }, safeStorage: { isEncryptionAvailable: () => false } } : load(r, ...a));
    const store = require('./src/main/store'), catalog = require('./src/main/catalog'), said = []; let hits = 0; process.on('homestand:trouble', (w) => said.push(w));
    catalog.RETRY.splice(0, 4, 40, 40, 40, 40);
    const srv = require('http').createServer((q, s) => { hits++; if (hits < 3) { s.statusCode = 503; s.end(); } else s.end('#EXTM3U\\n#EXTINF:-1,ESPN\\nhttp://h/live/1.ts\\n'); }).listen(0, '127.0.0.1', async () => {
      store.save({ guideBackup: false, fetchInfo: false, sources: [{ id: 'dddd4444', type: 'm3u', name: 'P', urls: [{ url: 'http://127.0.0.1:' + srv.address().port + '/l', kind: 'live' }] }] });
      require('fs').writeFileSync(store.file('catalog-dddd4444.json.gz'), 'broken');
      await catalog.init(() => {}); await new Promise((ok) => setTimeout(ok, 900));
      console.log(JSON.stringify([hits, catalog.counts().live, Object.keys(catalog.status().errors).length, said.length, /couldn.t be read/.test(said[0]), /503/.test(said[1])])); process.exit();
    });`;
  const r = spawnSync(process.execPath, ['-e', run], { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 20000 });
  fs.rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(JSON.parse(r.stdout || JSON.stringify(r.stderr)), [3, 1, 0, 2, true, true]);
});

test('sources: a good picture that many use in a sensible size comes first when that’s chosen', () => {
  const rank = require('../src/main/rank'); const s = (name, text, o = {}) => ({ how: 'play', name, text, ...o }); const names = (l) => rank.easy(l).map((x) => x.name);
  assert.deepEqual(names([s('A 4K', '👤 90 💾 9 GB'), s('A 1080p', '👤 90 💾 3.4 GB'), s('A 480p', '👤 90 💾 300 MB'), s('A 1080p tiny', '👤 90 💾 90 MB')]).slice(0, 2), ['A 1080p', 'A 4K']);
  assert.deepEqual(names([s('1080p few', '👤 2 💾 2 GB'), s('1080p many', '👤 900 💾 2 GB')]), ['1080p many', '1080p few']);
  assert.deepEqual(names([s('1080p big', '💾 6 GB'), s('1080p small', '💾 2 GB')]), ['1080p small', '1080p big']); assert.equal(names([s('720p', '700 MB'), s('1080p', '1.5 GB')])[0], '1080p');
  assert.equal(names([s('1080p', 'Film.2026.HDCAM.1080p 2 GB'), s('480p', '900 MB')])[0], '480p'); assert.equal(names([s('[RD download] 1080p', '2 GB'), s('[RD+] 720p', '1 GB')])[0], '[RD+] 720p');
  assert.deepEqual(names([s('P2P 1080p', '👤 9999 1 GB', { how: '' }), s('480p', '400 MB'), s('480p b', '400 MB')]), ['480p', '480p b', 'P2P 1080p']);
  assert.deepEqual(names([s('𝟒𝐊 𝐔𝐇𝐃', '8.37 GB'), s('𝐅𝐇𝐃', '3.6 GB'), s('𝐅𝐇𝐃 small', '561.17 MB'), s('𝐅𝐇𝐃 good', '1.91 GB')]).slice(0, 2), ['𝐅𝐇𝐃 good', '𝐅𝐇𝐃'], 'decorative letters are read');
  assert.equal(names([s('1080p', '👤 99 💾 561 MB'), s('1080p b', '👤 624 💾 1.6 GB')])[0], '1080p b', 'not squeezed to bits');
  assert.equal(names([s('1080p', '', { size: 9e9 }), s('1080p b', '', { size: 2e9 })])[0], '1080p b'); assert.equal(rank.users('👤 1,204 💾 2 GB'), 1204); assert.equal(rank.users('Seeders: 12'), 12); assert.equal(rank.users('2 GB'), -1);
});
test('a show heard of before never waits for an answer, however often it’s asked about', async () => {
  const addons = require('../src/main/addons'); const vod = require('../src/main/vod'); const store = require('../src/main/store'); const file = store.file('lists.json'); const key = 'a|series|zzslow'; const real = addons.able; let free; let asked = 0;
  addons.able = () => { asked++; return []; };
  vod.quietly(new Promise((ok) => { free = ok; }));
  try {
    vod.savedLists()[key] = { at: Date.now(), m: { status: '', videos: [{ id: 'zzslow:1:1', season: 1, episode: 1, name: 'One', released: '2020-01-01' }] } };
    for (let i = 0; i < 3; i++) assert.equal((await Promise.race([vod.listedSoon(key), new Promise((ok) => setTimeout(ok, 300, { eps: [] }))])).eps.length, 1);
    assert.equal(asked, 0, 'nothing is asked while the app is opening'); free(); await new Promise((ok) => setTimeout(ok, 20)); assert.equal(asked, 1, 'then once');
  } finally { addons.able = real; delete vod.savedLists()[key]; fs.rmSync(file, { force: true }); }
});
test('Trakt: the source last played on one device is known on the others', async () => {
  let lists = []; let stamp = 1; const calls = []; const json = (r, o, c = 200) => { r.statusCode = c; r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(o)); };
  const srv = require('http').createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => { const p = q.url.split('?')[0]; if (p.includes('/lists')) calls.push(q.method); if (p === '/sync/last_activities') return json(r, { movies: {}, episodes: {}, lists: { updated_at: 't' + stamp } }); if (!p.includes('/lists')) return json(r, []);
    if (q.method === 'GET') return json(r, lists); stamp++; const j = JSON.parse(b); if (q.method === 'POST') { lists.push({ ...j, ids: { trakt: 7 } }); return json(r, lists.at(-1), 201); } Object.assign(lists.find((l) => p.endsWith('/' + l.ids.trakt)), j); json(r, lists[0]); }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); process.env.HOMESTAND_TRAKT_API = 'http://127.0.0.1:' + srv.address().port;
  const store = require('../src/main/store'); const vod = require('../src/main/vod'); const file = require.resolve('../src/main/trakt'); const device = () => { delete require.cache[file]; return require(file); };
  const was = [store.load().trakt, store.load().sharePicks]; const st = store.getState(); const kept = JSON.stringify([st.progress, st.picks]); const film = 'a|movie|tt1160419', show = 'a|series|tt5875444', ep = show + ':5:2'; const key = { id: 'x'.repeat(30), last: 'older', token: { access: 'a', refresh: 'r', expires: Date.now() + 864e5 } };
  const dune = { addon: 'addon001', video: film, file: 'Dune "Part" One {2021} É.mkv', group: 'files|4k' };
  try {
    st.progress = { [ep]: { ts: 5000e3, ref: { id: ep, show } } }; st.picks = { [film]: { ...dune, at: 9000e3 }, [show]: { addon: 'b', video: ep, file: 'E2.mkv', group: 'g' } };
    store.save({ trakt: key, sharePicks: null }); await device().sync(); assert.equal(lists.length, 0, 'no list is made unasked');
    store.save({ trakt: key, sharePicks: true }); await device().sync(); assert.equal(lists.length, 1); assert.equal(lists[0].privacy, 'private'); assert.ok(!/https?:/.test(lists[0].description));
    // the other device: no list setting, an older choice for the show, none for the film
    st.picks = { [show]: { addon: 'b', video: show + ':5:1', file: 'E1.mkv', group: 'g' } }; st.progress = {}; store.save({ trakt: { ...key, lists: '' }, sharePicks: null }); const pc = device(); await pc.sync();
    assert.deepEqual(st.picks[film], { ...dune, at: 9000e3 }); assert.equal(st.picks[show].file, 'E2.mkv'); assert.equal(store.load().sharePicks, true, 'it joins in');
    let n = calls.length; await pc.sync(); await pc.sync(); assert.ok(calls.length - n <= 1, 'the list is read only when it changed');
    st.picks[film] = { ...dune, file: 'Other.mkv', at: 9500e3 }; await pc.sync(); assert.equal(pc.readPicks(lists[0].description).get(film).file, 'Other.mkv'); assert.equal(lists.length, 1);
    store.save({ sharePicks: false }); n = calls.length; st.picks[film].at = 9900e3; await pc.sync(); assert.equal(calls.length, n, 'off is off');
    assert.equal(pc.readPicks('junk {').size, 0); assert.equal(pc.readPicks('{"movie|tt1":[1,2]}').size, 0); assert.ok(pc.writePicks(new Map(Array.from({ length: 90 }, (_, i) => ['a|movie|tt' + i, { ...dune, at: (i + 1) * 1000 }]))).includes('tt89'));
  } finally { [st.progress, st.picks] = JSON.parse(kept); store.save({ trakt: was[0], sharePicks: was[1] }); delete process.env.HOMESTAND_TRAKT_API; srv.close(); }
});
test('a source chosen on another device is found again, even from an add-on set up differently', async () => {
  const addons = require('../src/main/addons'); const vod = require('../src/main/vod'); const store = require('../src/main/store'); const real = [addons.able, addons.all, addons.ask]; const id = 'a|movie|ttpick1'; const st = store.getState(); let end;
  const srv = require('http').createServer((q, r) => { end = q.url; r.writeHead(206, { 'content-range': 'bytes 0-0/99' }); r.end('x'); }); await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); const B = 'http://127.0.0.1:' + srv.address().port;
  const s = (n) => ({ name: '4k', url: B + '/' + n, behaviorHints: { filename: n + '.mkv' } });
  addons.all = addons.able = () => [{ id: 'one', manifest: { name: 'One' } }, { id: 'two', manifest: { name: 'Two' } }]; addons.ask = async (a) => ({ streams: a.id === 'one' ? [s('a'), s('b')] : [s('c'), s('d')] });
  try {
    st.picks[id] = { addon: 'two', video: id, file: 'd.mkv', group: '' }; await vod.resolve({ kind: 'movie', id }); assert.equal(end, '/d');
    st.picks[id] = { addon: 'gone', video: id, file: 'b.mkv', group: '' }; assert.equal((await vod.resolve({ kind: 'movie', id })).pick.addon, 'one'); assert.equal(end, '/b');
    st.picks[id] = { addon: 'gone', video: id, file: 'nowhere.mkv', group: 'x' }; await assert.rejects(vod.resolve({ kind: 'movie', id }), /PICK_SOURCE/);
  } finally { [addons.able, addons.all, addons.ask] = real; delete st.picks[id]; srv.close(); }
});
test('sources: best picture skips squeezed and huge files, and keeps the add-on’s order between good ones', () => {
  const rank = require('../src/main/rank'); const s = (name, gb) => ({ how: 'play', name, text: '', size: gb * 1e9 });
  const l = [s('4k 100', 100), s('4k 4', 4), s('4k 45', 45), s('4k 18', 18), s('4k 30', 30), s('1080p 3', 3), s('1080p 12', 12)];
  assert.deepEqual(rank.best(l, 2).map((x) => x.name), ['4k 45', '4k 18', '4k 30', '1080p 12', '4k 100', '4k 4', '1080p 3']);
  assert.equal(rank.best([s('4k 4', 4), s('1080p 12', 12)], 2)[0].name, '1080p 12', 'a good 1080p looks better than a squeezed 4K');
});
test('sources: poor ones last, and a lighter copy when one stutters', () => {
  const rank = require('../src/main/rank'); const s = (name, text, o = {}) => ({ how: 'play', name, text, ...o }); const l = [
    s('1080p a', '👤 900 💾 2 GB'), s('4k huge', '👤 500 💾 60 GB'), s('4k mid', '👤 40 💾 9 GB'), s('4k good', '👤 700 💾 6 GB'), s('4k good again', '👤 1 💾 6 GB'), s('4k small', '👤 50 💾 5 GB'), s('4k tiny', '👤 9 💾 0.6 GB'), s('720p', '💾 1 GB'),
    s('4k polish', 'Lektor Polish 💾 6 GB'), s('4k cam', 'HDCAM 💾 6 GB'), s('4k trailer', '💾 3 GB ⏱️ 3m:14s'), s('4k p2p', '👤 9999 💾 6 GB', { how: '' })];
  const names = rank.best(l, 2).map((x) => x.name);
  assert.equal(names[0], '4k huge'); assert.ok(names.indexOf('4k good') < names.indexOf('4k polish')); assert.equal(names.at(-1), '4k p2p'); assert.equal(names.length, l.length);
  assert.equal(rank.best([s('4k', 'ʟᴀɴɢ • Multi 🇬🇧 / 🇫🇷 5 GB'), s('1080p', '2 GB')], 2)[0].name, '4k'); assert.deepEqual(rank.best([], 2), []);
  const by = (n) => l.find((x) => x.name === n); assert.equal(rank.lighter(l, by('4k huge'), 2).x.name, '4k good', 'as sharp, but smaller');
  assert.equal(rank.lighter(l, by('4k good'), 2).x.name, '1080p a', 'nothing much smaller in 4K'); assert.equal(rank.lighter(l, by('4k huge'), 2, 0, true).x.name, '1080p a', 'a step down the second time'); assert.equal(rank.lighter([by('720p')], by('720p'), 2), null);
});
test('time watched is counted by month, and skipping isn’t', () => {
  const store = require('../src/main/store'); const st = store.getState(); const was = st.time; const real = Date.now; let now = Date.UTC(2027, 0, 5); Date.now = () => now; const see = (pos, sec, kind = 'movie') => { now += sec * 1000; store.watchedFor({ key: 'm1', ref: { kind, id: 'm1' }, pos }); };
  try { delete st.time; see(0, 0); see(10, 10); see(20, 10); see(3000, 10); see(3010, 10); see(5, 10); see(15, 10); see(25, 10, 'live'); assert.deepEqual(st.time, { '2027-01': { m1: 40 } }); } finally { Date.now = real; if (was) st.time = was; else delete st.time; }
});

test('profiles: each has its own history and Trakt, even when switching in the middle of a sync or a renewed sign-in', async () => {
  const store = require('../src/main/store'); const st0 = store.getState(); const was = { trakt: store.load().trakt, sharePicks: store.load().sharePicks }; const asked = []; let hold = null; let token = null;
  const show = { title: 'Anna’s show', year: 2020, ids: { imdb: 'tt7100001' } };
  const srv = require('http').createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', async () => {
    const u = q.url.split('?')[0]; asked.push([u, q.headers.authorization]); r.setHeader('content-type', 'application/json');
    if (u === '/oauth/token') { if (token) await token; return r.end(JSON.stringify({ access_token: 'renewed', refresh_token: 'r2', expires_in: 864000 })); }
    if (hold && u === '/sync/history') await hold;
    r.end(JSON.stringify(u === '/sync/history' ? [{ type: 'episode', watched_at: new Date(Date.now() - 6e4).toISOString(), show, episode: { season: 1, number: 1 } }] : u.includes('activities') ? { movies: { a: 1 }, episodes: {}, lists: {} } : []));
  }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); process.env.HOMESTAND_TRAKT_API = 'http://127.0.0.1:' + srv.address().port;
  const fresh = (n) => { const f = require.resolve('../src/main/' + n); delete require.cache[f]; return require(f); };
  const trakt = fresh('trakt'); const profiles = fresh('profiles'); const file = (id) => JSON.parse(fs.readFileSync(store.stateFile(id), 'utf8')); const ep = 'a|series|tt7100001:1:1'; const nap = (ms) => new Promise((ok) => setTimeout(ok, ms));
  try {
    const anna = profiles.add('  Anna '); assert.equal(anna.name, 'Anna'); assert.throws(() => profiles.add('anna'), /already/); assert.throws(() => profiles.remove('main'), /first/);
    store.save({ trakt: { id: 'x'.repeat(30), token: { access: 'mine', refresh: 'r', expires: Date.now() + 9e8 }, user: 'Me', last: 'x' } });
    // someone else's turn while Trakt's answer is still on its way
    let go; hold = new Promise((ok) => { go = ok; }); const sync = trakt.sync(true).then(() => 'done', (e) => e.message); await nap(60);
    assert.equal(await profiles.use(anna.id), true); assert.equal(await profiles.use(anna.id), false); assert.ok(!trakt.status().on && trakt.status().keys, 'the app’s codes come along, the sign-in doesn’t');
    go(); hold = null; assert.match(await sync, /else is watching/); assert.ok(!store.getState().progress[ep]); assert.equal(store.load().trakt.error, undefined);
    store.setProgress({ key: 'a|movie|tt7100009', ref: { kind: 'movie', id: 'a|movie|tt7100009' }, title: 'Hers', pos: 5, dur: 100 });
    // her sign-in is being renewed as she leaves: the new one is kept for her
    store.save({ trakt: { ...store.load().trakt, user: 'Anna', token: { access: 'hers', refresh: 'r1', expires: Date.now() - 1000 } } });
    let give; token = new Promise((ok) => { give = ok; }); trakt.sync(true).catch(() => {}); await nap(40); const back = profiles.use('main'); await nap(4300); give(); await back; await nap(150);
    assert.equal(store.load().trakt.token.access, 'mine'); assert.equal(store.load().trakts[anna.id].trakt.token.access, 'renewed'); assert.equal(trakt.status().user, 'Me');
    assert.ok(!store.getState().progress['a|movie|tt7100009']); await trakt.sync(true); assert.ok(store.getState().progress[ep], 'mine comes to me'); assert.equal(asked.at(-1)[1], 'Bearer mine'); store.saveState(true);
    assert.ok(file(anna.id).progress['a|movie|tt7100009'] && !file(anna.id).progress[ep]);
    // a backup holds both, no sign-ins, and goes back to the right ones
    const backup = fresh('backup'); const text = JSON.stringify(backup.make(false)); assert.ok(!/mine|renewed|xxxxxxxx/.test(text)); profiles.remove(anna.id); assert.ok(!fs.existsSync(store.stateFile(anna.id)) && !store.load().trakts[anna.id]);
    backup.restore(backup.parse(text), { history: true }); const again = profiles.all().find((p) => p.name === 'Anna'); assert.ok(file(again.id).progress['a|movie|tt7100009'] && !file(again.id).progress[ep]); assert.ok(!store.getState().progress['a|movie|tt7100009']);
    profiles.remove(again.id);
  } finally { store.save({ ...was, profiles: [], profile: 'main', trakts: {} }); delete process.env.HOMESTAND_TRAKT_API; srv.close(); Object.assign(store.getState(), st0); }
});

test('watch orders: found by name, in both orders, checked off by what was watched, and shared between devices', async () => {
  const orders = require('../src/main/orders'); const store = require('../src/main/store'); const list = require('../src/main/orders.json'); const st = store.getState(); const kept = JSON.stringify([st.progress, st.orders || {}, st.seen]);
  try {
    for (const o of list) { assert.ok(o.items.length > 1, o.id); for (const i of o.items) assert.ok(/^tt\d+$/.test(i.id) && /^\d{4}-\d\d-\d\d$/.test(i.d) && ['movie', 'series'].includes(i.k), o.id + ' ' + i.n); }
    for (const [q, want] of [['star w', 'Star Wars'], ['how to watch Star Wars in order', 'Star Wars'], ['DUNE', 'Dune'], ['zz', undefined], ['cars', undefined]]) assert.equal(orders.find(q).map((o) => o.name)[0], want, q);
    const films = list.find((o) => o.items.every((i) => i.k === 'movie' && i.d < '2026-01-01') && o.items.some((i, n) => n && i.d < o.items[n - 1].d)); const id = films.id; st.progress = {}; st.seen = {}; st.orders = {};
    let o = await orders.get(id); assert.equal(o.next.name, films.items[0].n); o = await orders.set({ id, on: true, by: 'made' }); assert.deepEqual(o.items.map((i) => i.name), [...films.items].sort((a, b) => (a.d < b.d ? -1 : 1)).map((i) => i.n));
    o = await orders.set({ id, by: 'story' }); const uid = 'a|movie|' + films.items[0].id; store.setProgress({ key: uid, ref: { kind: 'movie', id: uid }, pos: 99, dur: 100 }); o = await orders.get(id); assert.deepEqual([o.n, o.next.name], [1, films.items[1].n]);
    o = await orders.set({ id, skip: { key: films.items[1].id, on: true } }); assert.equal(o.of, films.items.length - 1); assert.notEqual(o.next && o.next.name, films.items[1].n);
    const trakt = require('../src/main/trakt'); const sent = trakt.readPicks(trakt.writePicks(new Map(orders.out()))); st.orders = {}; for (const [k, p] of sent) assert.ok(orders.take(k, p)); o = await orders.get(id); assert.ok(o.on && o.items[1].skip);
    const mine = await orders.followed(); assert.deepEqual([mine.length, mine[0].oid, !!mine[0].next], [1, id, true]); assert.equal((await orders.cards())[0].oid, id, 'the ones followed come first');
  } finally { [st.progress, st.orders, st.seen] = JSON.parse(kept); }
});

test('a source that won’t open is followed by one no bigger and no sharper', () => {
  const { after } = require('../src/main/rank'); const s = (n, t, gb) => ({ n, how: 'play', name: t, text: '', file: `Film.2021.${t}.${n}.WEB-DL.mkv`, size: gb * 1e9 });
  const list = [s(1, '2160p', 60), s(2, '2160p', 14), s(3, '1080p', 6)]; const tried = (...n) => new Set(n.map((i) => list[i - 1].file));
  assert.equal(after(list, tried(2), 2).n, 3); assert.equal(after(list, tried(1), 2).n, 2); assert.equal(after(list, tried(2, 3), 2).n, 1, 'better than nothing'); assert.equal(after(list, tried(1, 2, 3), 2), null);
});

test('Jellyfin and Plex: signing in, finding titles, playing the file itself, and never showing a key', async () => {
  const pretend = require('./pretend/servers'); const store = require('../src/main/store'); const was = { addons: store.load().addons, servers: store.load().servers }; const st0 = JSON.stringify(store.getState().picks);
  const movies = [{ id: 'm1', imdb: 'tt1160419', name: 'Dune', year: 2021 }, { id: 'm2', name: 'Holiday 2019', year: 2019 }]; const shows = [{ id: 'n7', imdb: 'tt0903747', name: 'Breaking Bad', year: 2008, eps: [[1, 1], [1, 2, 3], [2, 1]] }];
  const j = await pretend.jellyfin({ movies: [...movies, ...Array.from({ length: 1100 }, (_, n) => ({ id: 'x' + n, imdb: 'tt99' + (10000 + n), name: 'Filler ' + n, year: 2000, added: '2020-01-01T00:00:00Z' }))], shows }); const p = await pretend.plex({ movies, shows: [{ ...shows[0], eps: [[1, 1], [1, 2], [2, 1]] }] });
  Object.assign(process.env, { HOMESTAND_PLEX_API: p.api, HOMESTAND_SERVER_EVERY: '30' }); const names = ['servers', 'addons', 'vod']; const kept = names.map((n) => { const f = require.resolve('../src/main/' + n); const c = require.cache[f]; delete require.cache[f]; return [f, c]; });
  const servers = require('../src/main/servers'); const vod = require('../src/main/vod'); const later = (f, ms) => new Promise((ok) => setTimeout(() => ok(f()), ms));
  try {
    store.save({ addons: [], servers: [] });
    await assert.rejects(servers.start({ type: 'jellyfin', address: 'http://127.0.0.1:9' }), /Couldn’t reach/); await assert.rejects(servers.start({ type: 'jellyfin', address: p.api }), /isn’t a Jellyfin|reach|error/);
    // a wrong password, then the right one; then the same server again with a code, which replaces the first
    let s = await servers.start({ type: 'jellyfin', address: j.url.slice(7) + '/web/#/home' }); assert.deepEqual([s.code, s.name], ['482913', 'Den']); await assert.rejects(servers.password({ user: 'sam', pass: 'no' }), /isn’t right/); assert.deepEqual(await servers.password({ user: 'sam', pass: 'pw1' }), ['Den']); assert.ok(!JSON.stringify(store.load().servers).includes('pw1'));
    await servers.start({ type: 'jellyfin', address: j.url }); const [added] = await Promise.all([servers.wait(), later(() => { j.approve = true; }, 90)]); assert.deepEqual(added, ['Den']);
    s = await servers.start({ type: 'plex' }); assert.deepEqual([s.code, s.url], ['WXYZ', 'plex.tv/link']); const [attic] = await Promise.all([servers.wait(), later(() => { p.approve = true; }, 90)]); assert.deepEqual(attic, ['Attic']);
    await servers.start({ type: 'plex' }); const off = servers.wait(); servers.cancel(); await assert.rejects(off, /cancelled/); assert.equal(servers.all().length, 2); assert.ok(!/SECRET|KEY|http/.test(JSON.stringify(servers.publicList())));
    const [den, at] = servers.all().map((x) => x.id);
    // rows, search, and details for a title nobody else knows
    const cats = vod.catalogs(); assert.deepEqual(cats.map((c) => c.title), ['Den movies', 'Den TV shows', 'Attic movies', 'Attic TV shows']); let r = await vod.browse({ key: cats[0].key, limit: 24 }); assert.equal(r.items[0].name, 'Dune'); r = await vod.browse({ key: cats[0].key, offset: 1090, limit: 24 }); assert.equal(r.items.length, 12, 'past the first thousand');
    r = await vod.search('dune'); assert.deepEqual(r.movie.map((x) => x.id), ['a|movie|tt1160419']); assert.equal((await vod.search('breaking b')).series.length, 1); r = await vod.search('holiday'); assert.equal(r.movie.length, 2); const d = await vod.details(r.movie[0].id); assert.deepEqual([d.name, d.plot, d.runtime], ['Holiday 2019', 'A story.', 120]);
    assert.deepEqual((await vod.episodes('a|series|tt0903747')).map((e) => [e.s, e.e]), [[1, 1], [1, 2], [2, 1]]);
    // the file, with the key in a header; two episodes in one file; subtitles beside it
    const ref = { kind: 'episode', id: 'a|series|tt0903747:1:3', show: 'a|series|tt0903747', s: 1, e: 3 }; assert.deepEqual((await vod.streamers(ref)).map((x) => x.name), ['Den', 'Attic']);
    let l = await vod.ranked({ addon: den, ref }); assert.equal(l.length, 1); assert.match(l[0].name, /Den\n2160p/); assert.match(l[0].text, /Breaking Bad S1E2\.mkv[\s\S]*HDR/); assert.ok(!/SECRET|http/.test(JSON.stringify(l)));
    let t = await vod.resolve({ ...ref, pick: l[0].n }); assert.ok(!/SECRET/.test(t.url) && /JFSECRET1/.test(t.headers.Authorization)); assert.equal(t.video.size, 3000); assert.ok(!/SECRET|http/.test(JSON.stringify(t.pick))); let subs = await vod.findSubs(null, t); assert.equal(subs.list[0].lang, 'eng'); assert.equal((await vod.loadSubs(0))[0].t, 'Hello from Den');
    vod.setPick(ref, t.pick); t = await vod.resolve({ kind: 'episode', id: 'a|series|tt0903747:2:1', show: 'a|series|tt0903747', s: 2, e: 1 }); assert.equal(t.pick.addon, den, 'the next episode comes from there too');
    const film = { kind: 'movie', id: 'a|movie|tt1160419' }; l = await vod.ranked({ addon: at, ref: film }); t = await vod.resolve({ ...film, pick: l[0].n }); assert.ok(t.url.startsWith(p.url) && !/KEY/.test(t.url)); assert.equal(t.headers['X-Plex-Token'], 'SERVERKEY'); subs = await vod.findSubs(null, t); assert.equal((await vod.loadSubs(0))[0].t, 'Hello from Plex');
    assert.equal(p.impostor, 0, 'no key for a machine that isn’t the right one'); assert.ok(!j.log.some((x) => /token|key/i.test(x.q)));
    assert.deepEqual(await vod.ranked({ addon: den, ref: { kind: 'movie', id: 'a|movie|tt0000001' } }), []);
    j.token = 'other'; await assert.rejects(vod.ranked({ addon: den, ref: film, again: true }), /signed this device out/); j.down = true; await assert.rejects(vod.ranked({ addon: den, ref: film, again: true }), (e) => /Couldn’t reach Den/.test(e.message) && !/127\.0/.test(e.message));
    assert.ok(!/JFSECRET|SERVERKEY|ACCOUNTKEY/.test(JSON.stringify(require('../src/main/backup').make(true)))); servers.remove(den); assert.equal(vod.catalogs().length, 2);
  } finally { store.save(was); store.getState().picks = JSON.parse(st0); for (const [f, c] of kept) { if (c) require.cache[f] = c; else delete require.cache[f]; } delete process.env.HOMESTAND_PLEX_API; delete process.env.HOMESTAND_SERVER_EVERY; j.close(); p.close(); }
});

test('an update lists what every skipped version brought, newest first', () => {
  const update = require('../src/main/update'); const rel = (v, body, more) => ({ tag_name: 'v' + v, body, ...more });
  const l = [rel('1.9.0', '- too old'), rel('1.11.0', '* **Second** thing\ntext\n- [Linked](https://x/y) thing'), rel('1.12.0', '- ' + 'long '.repeat(60)), rel('1.12.1', '- not yet'), rel('1.10.0', '- mine'), rel('1.11.5', '- hidden', { draft: true })];
  const got = update.between(l, '1.10.0', '1.12.0'); assert.deepEqual(got.map((x) => x.version), ['1.12.0', '1.11.0']); assert.deepEqual(got[1].notes, ['Second thing', 'Linked thing']); assert.ok(got[0].notes[0].length > 250, 'not cut short');
  assert.deepEqual(update.between(null, '1.10.0', '1.12.0'), []); assert.deepEqual(update.between([rel('1.11.0', 'no list')], '1.10.0', '1.12.0'), []);
});

// ---- anime, skipping and streaming services ----
const anime = require('../src/main/anime'); const skips = require('../src/main/skips'); const services = require('../src/main/services');
test('the anime list is read in pieces of any size', () => {
  const src = '[{"imdb_id":["tt1"],"mal_id":5,"type":"TV","t":"a \\"}{ b","season":{"tvdb":2},"episode_offset":{"tvdb":12}},\n{"mal_id":6,"type":"TV","imdb_id":["tt1"]},{"mal_id":7,"type":"MOVIE","imdb_id":["tt1"]},{"mal_id":8,"type":"SPECIAL","imdb_id":["tt1"],"season":{"tvdb":0}}]';
  for (const n of [1, 3, 7, 1000]) { const map = {}; const read = anime.reader((x) => anime.keep(map, x)); for (let i = 0; i < src.length; i += n) read(src.slice(i, i + n)); assert.deepEqual(map, { tt1: [[5, 2, 12], [6, null, 0]] }, `${n} at a time`); }
});
test('episodes are found on MyAnimeList by season and offset, or counted through', () => {
  const l = [[1, 1, 0], [2, 2, 0], [3, 2, 12]];
  assert.deepEqual(anime.place(l, [], 2, 12), { mal: 2, n: 12 }); assert.deepEqual(anime.place(l, [], 2, 13), { mal: 3, n: 1 }); assert.equal(anime.place(l, [], 0, 1), null); assert.equal(anime.place(l, [], 3, 1), null);
  const eps = [{ s: 1, e: 1 }, { s: 1, e: 2 }, { s: 2, e: 1 }, { s: 0, e: 1 }];
  assert.deepEqual(anime.place([[9, null, 0]], eps, 2, 1), { mal: 9, n: 3 }); assert.equal(anime.place([[9, null, 0], [8, null, 0]], eps, 2, 1), null);
});
test('filler marks need the dates to agree', () => {
  const day = 86400e3; const eps = [[1, 100, ''], [2, 107, 'filler'], [3, 114, 'recap']];
  assert.equal(anime.markOf(eps, 2, 107 * day), 'filler'); assert.equal(anime.markOf(eps, 2, 0), 'filler'); assert.equal(anime.markOf(eps, 2, 114 * day), 'recap'); assert.equal(anime.markOf(eps, 2, 400 * day), '');
});
test('anime timings: exact copies win, and an ending with more after it is skipped, not taken as the end', () => {
  const r = (skipType, s, e, len) => ({ skipType, interval: { startTime: s, endTime: e }, episodeLength: len });
  const p = anime.parts({ found: true, results: [r('op', 60, 150, 1420), r('op', 10, 100, 1300), r('ed', 1300, 1390, 1420)] }, 1420);
  assert.deepEqual(p.intro, { s: 60, e: 150, sure: true }); assert.ok(p.ending && !p.outro);
  assert.ok(anime.parts({ found: true, results: [r('ed', 1325, 1415, 1420)] }, 1420).outro); assert.deepEqual(anime.parts(null, 1420), {});
  const db = { intro: { s: 1, e: 90 }, outro: { s: 1300, e: 1420 } };
  const m = skips.merged({}, db, p); assert.equal(m.intro.s, 60); assert.ok(!m.outro && m.ending); assert.equal(skips.merged({ intro: { s: 5, e: 9 } }, db, p).intro.s, 5);
  assert.equal(skips.merged({}, db, { intro: { s: 60, e: 150, sure: false } }).intro.s, 1); assert.equal(skips.shifted(m, 5).intro.s, 60); assert.equal(skips.shifted(db, 5).intro.s, 6);
});
test('a service page shows each title once', () => {
  const n = (id, title, year = 2020) => ({ objectType: 'MOVIE', content: { title, originalReleaseYear: year, externalIds: { imdbId: id } } });
  assert.deepEqual(services.cards([n('tt1', 'A'), n('tt1', 'A'), n('tt2', 'a'), n(null, 'B'), n('tt3', 'A', 2021)]).map((c) => c.name + c.year), ['A2020', 'A2021']);
  assert.deepEqual(services.once([{ items: [{ id: 1 }, { id: 2 }] }, { items: [{ id: 2 }, { id: 3 }] }]).map((r) => r.items.map((c) => c.id)), [[1, 2], [3]]);
});

test('a dub counts only when a source really says so', () => {
  const { said } = require('../src/main/dubbed'); const now = Date.UTC(2026, 11, 26); const at = now - 7 * 864e5;
  const s = (...l) => said(l.map((text) => ({ name: '', text })), at, now);
  assert.ok(s('[Yameii] Black Clover - S02E10 [English Dub] [CR WEB-DL 1080p]')); assert.ok(s('Black Clover - S02E09 - 2160p Eng/Jp Dub+MultiSub MKV'));
  assert.ok(s('Show S02E10 1080p WEB-DL DUAL (Dual-Audio Multi-Subs) VARYG', '[AnoZu] Show S02E10 1080p Dual-Audio'));
  assert.ok(!s('Show S02E10 1080p (Dual-Audio)')); // one alone may be mislabelled
  assert.ok(!s('📁 Show S02 • E13 🎥 BluRay 🏷️ 8RM 🌐 Dual Audio', '📁 Show S02 • E13 🎥 BluRay 🏷️ iAHD 🌐 Dual Audio')); // no disc is out yet
  assert.ok(!s('🌐 🇷🇺 / 🇺🇦 / 🇯🇵 / Dual Audio📝 🇺🇦', 'Show 🌐 💃🏻 / Dual Audio', '[Erai-raws] Show - 12 [MultiSub] Multi Subs / 🇬🇧'));
  assert.ok(said([{ text: 'Show BluRay Dual Audio A' }, { text: 'Show BDRip Dual Audio B' }], now - 400 * 864e5, now));
});

test('episodes waiting after the one being watched count only while a show is coming out', () => {
  const { ahead } = require('../src/main/upnext'); const now = Date.UTC(2026, 11, 26); const d = 864e5;
  const eps = (last, more = []) => [{ id: 'x', s: 0, e: 1, at: now }, ...[1, 2, 3, 4].map((n) => ({ id: 'e' + n, s: 1, e: n, at: now - (last + (4 - n) * 7) * d })), ...more];
  assert.equal(ahead(eps(0), 'e1', now), 3); assert.equal(ahead(eps(0), 'e4', now), 0);
  assert.equal(ahead(eps(400), 'e1', now), 0); // long over: that's just what's left
  assert.equal(ahead(eps(40, [{ id: 'e5', s: 1, e: 5, soon: now + d }]), 'e2', now), 2); // back from a break
  assert.equal(ahead(eps(400, [{ id: 'f1', s: 2, e: 1, soon: now + 90 * d }]), 'e2', now), 0); // between seasons
});

// ---- Settings, Sources ----
const Looks = require('../src/renderer/looks');
const SRC = {
  comet: { how: 'play', name: '[TB⚡] Comet 1080p', text: '📁 Dune (2021)\n🎥 BluRay REMUX 🎞️ HEVC 🏷️ KITE📡 Stan \n📺 HDR10 🎧 DD+ 🔊 5.1\n📦 8 GB ⏱️ 2h:35m 🔍 DebridAccount|torbox\n🌐 🇬🇧 / 🇮🇹📝 🇬🇧 / 🇷🇺', file: '', size: 0 },
  tio: { how: 'play', name: '[TB+] Torrentio\n4k DV', text: 'Dune.2021.2160p.DV.WEB-DL.DTS-HD.MA.5.1.x265-ABC\n👤 1,250 💾 20.81 GB ⚙️ 1337x\n🇷🇺' },
  wait: { how: 'play', name: '[TB download] Torrentio\n720p', text: 'Dune.2021.720p.HDCAM.x264\n👤 2 💾 900 MB ⚙️ Rutor' },
  pengu: { how: 'play', name: '𝟒𝐊 • 𝐏𝐞𝐧𝐠𝐮𝐏𝐥𝐚𝐲', text: 'The Italian Job\nʟᴀɴɢ • English » Hindi\nꜱɪᴢᴇ • 7.98 GB' }
};
const setupOf = (f, more = {}) => ({ sets: { all: { f, ...more } } });
test('sources: what each add-on writes is read the same way', () => {
  const c = Looks.read(SRC.comet);
  assert.deepEqual([c.res, c.hdr, c.langs, c.gb, c.a, c.q, c.v, c.grp, c.site, c.add, c.ready, c.wait], ['1080p', 'HDR', ['English', 'Italian'], 8, 'DD+ 5.1', 'REMUX', 'H.265', 'KITE', 'DebridAccount', 'Comet', true, false]);
  const t = Looks.read(SRC.tio);
  assert.deepEqual([t.res, t.hdr, t.langs, t.gb, t.n, t.a, t.site, t.add], ['4K', 'Dolby Vision', ['Russian'], 20.81, 1250, 'DTS-HD 5.1', '1337x', 'Torrentio']);
  const w = Looks.read(SRC.wait);
  assert.deepEqual([w.q, w.wait, w.ready, w.langs, w.gb], ['CAM', true, false, [], 0.9]);
  const p = Looks.read(SRC.pengu, { addon: 'PenguPlay' });
  assert.deepEqual([p.res, p.langs, p.gb, p.add, p.ready, p.wait], ['4K', ['English', 'Hindi'], 7.98, 'PenguPlay', false, false]);
  assert.deepEqual(Looks.read({ name: 'X', text: 'The Italian Job\n1 GB' }).langs, []); // a title isn't a language
  assert.deepEqual(Looks.read({ name: 'X', text: 'Show.S01E01.1080p.Dual.Audio' }, { anime: true, dub: true }).langs, ['English', 'Japanese']);
});
test('sources: nothing changes until something is chosen', () => {
  const l = Object.values(SRC);
  for (const raw of [undefined, {}, { sets: {} }, { sets: { all: { look: 'gone' } } }]) assert.deepEqual(Looks.apply(l, raw, 'movie').map((x) => [x.s, x.why, x.look]), l.map((s) => [s, '', null]));
});
test('sources: leaving out, listing first, and separate setups', () => {
  const l = Object.values(SRC);
  const names = (raw, kind = 'movie') => Looks.apply(l, raw, kind).filter((x) => !x.why).map((x) => Object.keys(SRC).find((k) => SRC[k] === x.s));
  assert.deepEqual(names(setupOf({ lang: ['English'] })), ['comet', 'wait', 'pengu']); // one that doesn't say stays
  assert.deepEqual(names(setupOf({ lang: ['English'], hide: ['Language not stated'] })), ['comet', 'pengu']);
  assert.deepEqual(names(setupOf({ res: ['4K'], max: ['10 GB'] })), ['pengu']);
  assert.deepEqual(names(setupOf({ hide: ['Cam recordings'], words: ['kite'] })), ['tio', 'pengu']);
  assert.deepEqual(names(setupOf({ first: ['Smallest files'] })), ['wait', 'pengu', 'comet', 'tio']);
  assert.deepEqual(names(setupOf({}, { rules: { first: ['pop'], hide: ['wait'], only: ['g:7'] } })), ['tio', 'comet', 'pengu']);
  const two = { sets: { all: { f: { res: ['4K'] } }, anime: { f: { res: ['720p'] } } } };
  assert.deepEqual([names(two), names(two, 'show'), names(two, 'anime')], [['tio', 'pengu'], ['tio', 'pengu'], ['wait']]);
  // The one used last always stays, and choosing by itself never ends up with nothing.
  assert.equal(Looks.apply([{ ...SRC.tio, last: true }], setupOf({ lang: ['English'] }), 'movie')[0].why, '');
  assert.deepEqual(Looks.allowed([SRC.tio], setupOf({ lang: ['English'] }), 'movie'), [SRC.tio]);
  assert.deepEqual(Looks.allowed([SRC.tio, SRC.comet], setupOf({ lang: ['English'] }), 'movie'), [SRC.comet]);
});
test('sources: a look says only what a source has, and add-ons can keep their own', () => {
  const said = (s, look, o = {}) => Looks.apply([s], { sets: { all: { look, off: ['keeps'] } } }, 'movie', o)[0].look;
  const text = (s, look, o) => said(s, look, o).map((b) => b.map((line) => line.map((x) => x.t).join('')).join('\n')).join('\n');
  assert.equal(text(SRC.comet, 'Homestand'), 'C 1080p HDR\nEnglish + Italian\n8 GB • Comet');
  assert.equal(text(SRC.pengu, 'Homestand', { addon: 'PenguPlay' }), '🐧 4K\nEnglish + Hindi\n8 GB • PenguPlay');
  assert.equal(said(SRC.comet, 'Badges', { id: 'keeps' }), null);
  for (const n of Object.keys(Looks.LOOKS)) for (const s of Object.values(SRC)) assert.ok(text(s, n).trim(), n);
  assert.deepEqual([Looks.sign('Torrentio TB').t, Looks.sign('Brand New').t, Looks.sign('')], ['T', 'B', null]);
});
test('sources: a code carries choices and looks, nothing else, and bad ones are refused', () => {
  const mine = { Mine: [[{ k: 'res', c: 'gold', v: 'x' }, ' hi ', { k: 'constructor' }], ['é🐧']], Unused: [[], []] };
  const raw = { sets: { all: { look: 'my:Mine', f: { lang: ['English', 'Klingon'], words: ['cam'] }, rules: { hide: ['w:x', 'toString', 'g:5'] }, off: ['id1'], link: 'https://secret' }, anime: { look: 'Fire' } }, mine };
  const code = Looks.pack(raw);
  assert.match(code, /^HS1-/);
  assert.doesNotMatch(Buffer.from(code.slice(4), 'base64').toString(), /secret|id1|Unused/);
  const got = Looks.unpack(` ${code}\n`, { mine: { Mine: [[], ['other']] } });
  assert.deepEqual([got.sets.all.look, got.sets.all.f.lang, got.sets.all.rules.hide, got.sets.anime.look, got.sets.movie], ['my:Mine 2', ['English'], ['w:x', 'g:5'], 'Fire', null]);
  assert.deepEqual(got.mine, { Mine: [[], ['other']], 'Mine 2': [[{ k: 'res', c: 'gold', v: 'x' }, ' hi '], ['é🐧']] });
  for (const bad of ['', 'HS1-', 'HS1-abc', 'https://x', btoa('{}')]) assert.throws(() => Looks.unpack(bad, {}), /doesn’t work/);
});
test('moving a setup to another device: only the code on it works, guessing ends, and nothing readable is sent', async () => {
  const http = require('http'); const transfer = require('../src/main/transfer'); const store = require('../src/main/store');
  store.save({ sources: [{ id: 'movesrc1', type: 'xtream', name: 'Mine', host: 'http://h.example', username: 'bob', password: 'hunter22' }] });
  const near = [{ ip: '127.0.0.9', mask: '255.255.255.0' }]; const all = { history: true, prefs: true, links: true };
  const sent = []; const real = http.request; http.request = (...a) => { const r = real(...a); const end = r.end.bind(r); r.end = (b) => { if (b) sent.push(b); return end(b); }; return r; };
  let got; const told = []; const go = () => transfer.start({ ip: '127.0.0.1', restore: (d, what) => { got = { d, what }; return { saved: 2 }; }, tell: (m) => told.push(m) });
  try {
    let { code } = await go(); assert.match(code, /^001 \d{3} \d{3}$/);
    const off = code.slice(0, -1) + ((+code.slice(-1) + 1) % 10);
    await assert.rejects(transfer.send({ code: off, ...all }, near), /isn't right/); assert.ok(!got);
    await assert.rejects(transfer.send({ code: '123', ...all }, near), /nine digits/);
    const r = await transfer.send({ code, history: true, prefs: false, links: true }, near);
    assert.deepEqual(r.done, { saved: 2 }); assert.deepEqual(got.what, { history: true, prefs: false, links: true });
    assert.ok(got.d.links.sources.some((s) => s.password === 'hunter22')); assert.ok(told[0].done && told[0].from);
    const { gunzipSync } = require('zlib');
    for (const b of sent) { assert.ok(!/hunter22|homestand"/.test(b.toString('latin1'))); assert.throws(() => gunzipSync(b)); assert.ok(!b.includes(code.replace(/ /g, '').slice(3))); }
    await assert.rejects(transfer.send({ code, ...all }, near), /Nothing answered at 127.0.0.1/); // used up
    got = null; ({ code } = await go()); const bad = code.slice(0, -1) + ((+code.slice(-1) + 1) % 10);
    for (let i = 0; i < 8; i++) await assert.rejects(transfer.send({ code: bad, ...all }, near), /isn't right/);
    await assert.rejects(transfer.send({ code, ...all }, near), /too many times/); assert.ok(!got);
    await new Promise((ok) => real({ host: '127.0.0.1', port: 8766, path: '/transfer' }, (res) => { assert.equal(res.statusCode, 404); res.resume(); ok(); }).end()); // a web page can't talk to it
  } finally { http.request = real; transfer.stop(); }
  { const l = transfer.around([{ name: 'wlan0', ip: '192.168.4.9' }, { name: 'tun0', ip: '10.8.0.2' }, { name: 'x', ip: '8.8.8.8' }]); assert.equal(l.length, 253); assert.ok(l.includes('192.168.4.126') && !l.includes('192.168.4.9')); } // never the VPN's or the internet's
  assert.deepEqual(transfer.places(7, [{ ip: '192.168.1.5', mask: '255.255.255.0' }]), ['192.168.1.7']);
  assert.deepEqual(transfer.places(7, [{ ip: '10.0.6.5', mask: '255.255.252.0' }]), ['10.0.4.7', '10.0.5.7', '10.0.6.7', '10.0.7.7']);
});
test('Cinemeta and OpenSubtitles are put in once, whatever was added first, and a removed one stays away', async () => {
  const addons = require('../src/main/addons'); const store = require('../src/main/store'); const was = store.load(); const keep = { addons: was.addons, starters: was.starters }; const real = global.fetch;
  const C = 'https://v3-cinemeta.strem.io/manifest.json'; const O = 'https://opensubtitles-v3.strem.io/manifest.json'; let down = false; let asked = 0;
  const man = (id, ...resources) => ({ id, name: id, version: '1.0.0', types: ['movie', 'series'], resources, catalogs: [] });
  global.fetch = async (u) => { asked++; if (down) throw new Error('offline'); return new Response(JSON.stringify(String(u) === C ? man('cine', 'catalog', 'meta') : man('subs', 'subtitles')), { headers: { 'content-type': 'application/json' } }); };
  const urls = () => store.load().addons.map((a) => a.url); const mine = (...r) => ({ id: 'aaaa1111', url: 'https://x.example/manifest.json', manifest: man('mine', ...r) });
  try {
    store.save({ starters: false, addons: [mine('stream')] }); down = true; await assert.rejects(addons.installStarters()); assert.ok(!store.load().starters); // tried again later
    down = false; await Promise.all([addons.installStarters(), addons.installStarters(true)]); assert.deepEqual(urls(), [C, O, 'https://x.example/manifest.json']); // nothing doubles
    addons.remove(store.load().addons[0].id); await addons.installStarters(); assert.deepEqual(urls(), [O, 'https://x.example/manifest.json']);
    store.save({ starters: false, addons: [mine('stream', 'meta')] }); await addons.installStarters(true); assert.deepEqual(urls(), [O, 'https://x.example/manifest.json']); // someone who uses another for details keeps it that way
    asked = 0; await addons.installStarters(true); assert.equal(asked, 0);
  } finally { global.fetch = real; store.save(keep); }
});
