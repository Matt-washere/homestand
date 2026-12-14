'use strict';
// Plays a pretend live channel with the FFmpeg that ships in the app. Run with: npm run test:live
const test = require('node:test'); const assert = require('node:assert/strict'); const http = require('node:http'); const path = require('node:path'); const fs = require('node:fs'); const os = require('node:os');
const Module = require('node:module'); const { spawnSync } = require('node:child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homestand-live-')); const load = Module._load;
Module._load = function (n, ...r) { return n === 'electron' ? { app: { getPath: () => dir }, safeStorage: { isEncryptionAvailable: () => false } } : load.call(this, n, ...r); };
const media = require('../src/main/media'); const FF = path.join(__dirname, '..', 'vendor', 'ffmpeg', 'ffmpeg.exe');
const make = (out, secs, ...a) => { const r = spawnSync(FF, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25', '-f', 'lavfi', '-i', 'sine=440', '-t', String(secs), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-c:a', 'aac', ...a, out]); assert.equal(r.status, 0, String(r.stderr)); return fs.readFileSync(out); };

test('a live channel plays without asking the provider over and over', { timeout: 90000 }, async (t) => {
  const seg = make(path.join(dir, 'seg.ts'), 4); const clip = make(path.join(dir, 'clip.mp4'), 15);
  const asked = {};
  const srv = http.createServer((q, r) => {
    const k = q.url.replace(/seg\d+/, 'seg#'); asked[k] = (asked[k] || 0) + 1;
    if (q.url === '/ch.m3u8') { r.writeHead(301, { location: '/live/ch.m3u8' }); return r.end(); }
    if (q.url === '/full.m3u8') { r.writeHead(301, { location: '/clip.mp4' }); return r.end(); }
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
  await assert.rejects(media.open({ kind: 'live', id: 'two' }, { url: B + '/full.m3u8', userAgent: 'test' }), /too many streams/);
});
