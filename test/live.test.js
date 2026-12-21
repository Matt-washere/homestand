'use strict';
// Plays a pretend live channel with the FFmpeg that ships in the app. Run with: npm run test:live
const test = require('node:test'); const assert = require('node:assert/strict'); const http = require('node:http'); const path = require('node:path'); const fs = require('node:fs'); const os = require('node:os');
const Module = require('node:module'); const { spawnSync } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homestand-live-')); const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { app: { getPath: () => dir }, safeStorage: { isEncryptionAvailable: () => false } } : load.call(this, n, ...r); };
const media = require('../src/main/media'); const rewind = require('../src/main/rewind'); const mp4 = require('../src/renderer/boxes'); const FF = path.join(__dirname, '..', 'vendor', 'ffmpeg', 'ffmpeg.exe');
const make = (out, secs, ...a) => { const r = spawnSync(FF, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25', '-f', 'lavfi', '-i', 'sine=440', '-t', String(secs), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac', ...a, out]); assert.equal(r.status, 0, String(r.stderr)); return fs.readFileSync(out); };

test('a live channel plays without asking the provider over and over', { timeout: 90000 }, async (t) => {
  rewind.setFolder(path.join(dir, 'kept')); const seg = make(path.join(dir, 'seg.ts'), 4); const clip = make(path.join(dir, 'clip.mp4'), 15);
  const asked = {};
  const srv = http.createServer((q, r) => {
    const k = q.url.replace(/seg\d+/, 'seg#'); asked[k] = (asked[k] || 0) + 1;
    if (q.url === '/ch.m3u8') { r.writeHead(301, { location: '/live/ch.m3u8' }); return r.end(); }
    if (q.url === '/full.m3u8') { r.writeHead(301, { location: '/clip.mp4' }); return r.end(); }
    if (q.url === '/drops.m3u8') { r.setHeader('content-type', 'application/vnd.apple.mpegurl'); return r.end('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:4,\nseg0.ts\n#EXTINF:4,\nseg1.ts\n#EXT-X-ENDLIST\n'); }
    if (q.url === '/clip.mp4') { r.writeHead(200, { 'content-type': 'video/mp4', 'content-length': clip.length }); return r.end(clip); }
    if (q.url === '/live/ch.m3u8') { // sent in pieces with no length, the way real providers do
      const n = Math.floor(Date.now() / 4000); r.setHeader('content-type', 'application/vnd.apple.mpegurl');
      r.write('#EXTM3U\n#EXT-X-VERSION:3\n'); return setTimeout(() => r.end(`#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:${n}\n` + [0, 1, 2, 3].map((i) => `#EXT-X-DISCONTINUITY\n#EXTINF:4,\nseg${n + i}.ts\n`).join('')), 10);
    }
    r.writeHead(200, { 'content-type': 'video/MP2T' }); r.end(seg);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); const B = `http://127.0.0.1:${srv.address().port}`;
  await media.start(); t.after(() => { media.stopNow(); srv.closeAllConnections(); srv.close(); setTimeout(() => process.exit(), 500).unref(); });
  const info = await media.open({ kind: 'live', id: 'one' }, { url: B + '/ch.m3u8', userAgent: 'test' });
  assert.equal(info.video.codec, 'h264'); assert.equal(info.hls, true);
  const ctl = new AbortController(); const res = await fetch(info.base + '/v', { signal: ctl.signal }); assert.equal(res.status, 200);
  let got = 0; const stop = Date.now() + 9000;
  for await (const c of res.body) { got += c.length; if (Date.now() > stop) break; }
  ctl.abort();
  assert.ok(got > 200000, `only ${got} bytes of video`);
  assert.ok(asked['/ch.m3u8'] + asked['/live/ch.m3u8'] < 14, JSON.stringify(asked));
  // A channel that ends is opened again by itself, and what's kept for rewinding carries on from where it stopped.
  const drop = await media.open({ kind: 'live', id: 'three' }, { url: B + '/drops.m3u8', userAgent: 'test' }); assert.equal(drop.rewind, true);
  const again = asked['/drops.m3u8']; const c2 = new AbortController(); const cut = new mp4.Fragments(); const times = []; let head = null; let first = new Uint8Array(0);
  const late = setTimeout(() => c2.abort(), 25000);
  try { for await (const c of (await fetch(drop.base + '/v', { signal: c2.signal })).body) { let d = c; if (!head) { first = Buffer.concat([first, c]); const n = mp4.initLength(first); if (!n) continue; head = mp4.pictureTrack(first.subarray(0, n)); d = first.subarray(n); }
    for (const f of cut.push(d)) { const p = mp4.firstPicture(f, head); if (p) times.push(p.pts); } if (times.at(-1) > 13) break; } } catch (e) { if (e.name !== 'AbortError') throw e; }
  clearTimeout(late); c2.abort();
  assert.ok(asked['/drops.m3u8'] > again, 'it was asked for again'); assert.ok(times.at(-1) > 13, `stopped at ${times.at(-1)}`);
  assert.ok(times.every((x, i) => !i || (x > times[i - 1] && x - times[i - 1] < 4.5)), times.join());
  await assert.rejects(media.open({ kind: 'live', id: 'two' }, { url: B + '/full.m3u8', userAgent: 'test' }), /too many streams/);
});
