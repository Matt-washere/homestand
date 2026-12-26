'use strict';
// Playback engine. ffmpeg reads the stream, repackages it as fragmented MP4 (re-encoding only what
// the window can't decode) and serves it on 127.0.0.1 behind a random token. Only one stream is ever
// open, so the app stays within a provider's connection limit. The exception is Multiview, where the person
// chooses to watch up to four at once: those are "tiles", kept apart from the single stream, and opening
// the single stream closes them all.
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const store = require('./store');
const { redact } = require('./playlist');
const hls = require('./hls');
const { Rewind, room } = require('./rewind');

const TOKEN = crypto.randomBytes(16).toString('hex');
let server = null;
let port = 0;
let cur = null;         // { sid, ref, url, userAgent, info, proc, seq }
const tiles = new Map(); // Multiview: sid -> a session like cur, with tile: true
const MAX_TILES = 4;
let onSubs = () => {};
let onTap = () => null; // a new run of ffmpeg for the single player: somewhere to send its sound, or null
let onRewind = () => {}; // how far back live TV can go, as it changes
let encoder = null;
let opening = 0;
const known = new Map(); // live channel id -> stream info

function tool(name) {
  const exe = name + '.exe';
  const bundled = process.resourcesPath && path.join(process.resourcesPath, 'ffmpeg');
  for (const d of [store.load().ffmpegDir, bundled, path.join(__dirname, '..', '..', 'vendor', 'ffmpeg'), 'C:\\ffmpeg\\bin'].filter(Boolean)) {
    const p = path.join(d, exe);
    if (fs.existsSync(p)) return p;
  }
  return exe; // PATH
}
function check() {
  return spawnSync(tool('ffmpeg'), ['-version'], { windowsHide: true }).status === 0 &&
    spawnSync(tool('ffprobe'), ['-version'], { windowsHide: true }).status === 0;
}
// First encoder that actually works here: NVIDIA, AMD, Intel, then the processor.
const ENCODERS = [
  ['h264_nvenc', ['-preset', 'p4', '-rc', 'vbr', '-cq', '20', '-b:v', '0', '-maxrate', '30M', '-bufsize', '60M']],
  ['h264_amf', ['-quality', 'balanced', '-rc', 'cqp', '-qp_i', '20', '-qp_p', '22']],
  ['h264_qsv', ['-preset', 'medium', '-global_quality', '21']],
  ['libx264', ['-preset', 'veryfast', '-crf', '20']]
];
function encoderArgs() {
  if (!encoder) {
    encoder = ENCODERS.find(([name, opts]) => name === 'libx264' ||
      spawnSync(tool('ffmpeg'), ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=640x360:d=0.2', '-vf', 'format=yuv420p', '-c:v', name, ...opts, '-f', 'null', '-'], { windowsHide: true, timeout: 8000 }).status === 0);
  }
  return ['-c:v', encoder[0], ...encoder[1]];
}

// GPU conversion of HDR video for ordinary screens.
let placebo = null;
function hasPlacebo() {
  if (placebo === null) {
    placebo = spawnSync(tool('ffmpeg'), ['-loglevel', 'error', '-init_hw_device', 'vulkan', '-f', 'lavfi', '-i', 'color=s=320x240:d=0.1', '-vf', 'libplacebo=format=yuv420p', '-f', 'null', '-'], { windowsHide: true, timeout: 10000 }).status === 0;
  }
  return placebo;
}

function start() {
  return new Promise((ok, bad) => {
    server = http.createServer(serve);
    server.on('error', bad);
    server.listen(0, '127.0.0.1', () => { port = server.address().port; ok(); });
  });
}

const isHttp = (u) => /^https?:/i.test(u);
const extraHeaders = (s) => { const h = Object.entries(s.headers || {}); return h.length ? ['-headers', h.map(([k, v]) => `${k}: ${v}\r\n`).join('')] : []; };
function inputArgs(s, live) {
  if (!isHttp(s.url)) return [];
  const a = ['-user_agent', s.userAgent, ...extraHeaders(s), '-rw_timeout', '15000000'];
  // An HLS playlist is supposed to end; only a raw stream ending means the connection dropped. FFmpeg 9 takes a
  // playlist's end for a dropped connection and asks for it again without pause, dozens of times a second, until
  // the provider counts the account as over its limit. So reconnect only once we know it isn't a playlist.
  if (!s.info || s.info.hls) return a;
  a.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '4');
  if (live) a.push('-reconnect_at_eof', '1');
  return a;
}

function kill(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode) return Promise.resolve();
  return new Promise((ok) => { proc.once('close', ok); proc.kill('SIGKILL'); setTimeout(ok, 1500); });
}

// Codes providers use for "too many streams at once". Asking again straight away only adds to the count.
const LIMIT = new Set(['429', '449', '458']);
const httpCode = (err) => { const m = [...String(err || '').matchAll(/(?:HTTP error|Server returned) (\d{3}|[45]XX)/gi)]; const exact = m.find((x) => /^\d+$/.test(x[1])); return (exact || m[0] || [])[1] || ''; };
const overLimit = (err) => LIMIT.has(httpCode(err));
function explain(err, addon, tile, local) {
  if (local) return "This download couldn't be opened. The file may have been moved, deleted or damaged.";
  const t = redact(err || '');
  const code = httpCode(err);
  if (tile && !addon && LIMIT.has(code)) return `Your provider says too many streams are open on your account (error ${code}). Your plan may not allow this many at once: remove one, or stop other devices.`;
  if (addon) {
    if (LIMIT.has(code)) return `This source's service says too many streams are open on your account (error ${code}). Wait a minute, then try again.`;
    return code ? `This source failed with error ${code}. Its link may have expired. Try again, or choose another source.` : "This source couldn't be opened. Choose another one.";
  }
  if (LIMIT.has(code)) return `Your provider says too many streams are open on your account (error ${code}). Stop any other devices, wait a minute, then try again.`;
  if (code === '401' || code === '403') return `Your provider refused this stream (error ${code}). Your subscription may have ended, or too many devices may be watching.`;
  if (code === '404') return "Your provider says this stream doesn't exist any more (error 404).";
  if (code) return `Your provider couldn't serve this stream (error ${code}). It may be down for now.`;
  if (/timed out|timeout|refused|resolve|I\/O error|Error number|End of file/i.test(t)) return "The stream didn't respond. It may be offline right now.";
  return "This stream couldn't be opened.";
}

function probe(s, live) {
  return new Promise((ok, bad) => {
    const args = ['-v', 'warning', ...inputArgs(s, false), ...(live ? ['-analyzeduration', '1500000', '-probesize', '3000000'] : []),
      ...(live ? [] : ['-show_chapters']), '-show_streams', '-show_format', '-of', 'json', s.url];
    const p = spawn(tool('ffprobe'), args, { windowsHide: true });
    s.proc = p;
    let out = ''; let err = '';
    const t = setTimeout(() => { err += ' timed out'; p.kill('SIGKILL'); }, 30000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', () => bad(new Error('ffmpeg was not found. Set its folder in Settings.')));
    p.on('close', () => {
      clearTimeout(t);
      let j = null;
      try { j = JSON.parse(out); } catch { /* handled below */ }
      if (!j || !(j.streams || []).length) return bad(new Error(explain(err, s.addon, s.tile, s.local)));
      ok(j);
    });
  });
}

const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);
const IMG_SUBS = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle']);

// Works out what a stream holds (s.info, and s.menu for an HLS menu). gone() says it's no longer wanted.
async function prepare(s, gone) {
  const { ref, url, addon, live } = s;
  const superseded = () => new Error('superseded');
  // Going back to a channel we've already examined skips straight to playing it.
  if (live && known.has(ref.id)) { s.info = known.get(ref.id); return; }
  if (!live && isHttp(url)) {
    let m = null;
    // A Multiview tile always gets stereo sound, so pick the stereo version of a menu.
    try { m = await hls.openMaster(url, webHeaders(s), store.load().surround && !s.tile); }
    catch (e) { if (gone()) throw superseded(); if (e.status) throw new Error(explain(e.message, addon, s.tile)); }
    if (gone()) throw superseded();
    if (m) {
      s.menu = m;
      s.info = {
        video: null, duration: m.duration, hls: true, sidecar: true,
        qualities: m.variants.map((v, i) => ({ i, size: v.label.replace(' HDR', ''), hdr: v.hdr, w: v.w, mbps: v.bandwidth / 1e6 })),
        audio: m.audio.map((x, i) => ({ index: i, codec: '', ch: x.ch, lang: x.lang, title: m.audio.length > 1 ? x.title : '' })),
        subs: m.subs.map((x, i) => ({ index: i, lang: x.lang, title: x.title, forced: x.forced, type: 'text' }))
      };
      return;
    }
  }
  const j = await probe(s, live);
  if (gone()) throw superseded();
  // Some providers answer with a short clip that says what's wrong. Playing it as a channel would ask for it over and over.
  if (live && /mp4/.test((j.format && j.format.format_name) || '') && +j.format.duration > 0 && +j.format.duration < 120) {
    throw new Error('Your provider sent a short message instead of this channel. That usually means too many streams are open on your account. Stop any other devices, wait a minute, then try again.');
  }
  const rate = (r) => { const [a, b] = String(r || '').split('/'); const f = +a / (+b || 1); return f > 5 && f < 250 ? Math.round(f * 100) / 100 : 0; };
  const tag = (x, k) => (x.tags && (x.tags[k] || x.tags[k.toUpperCase()])) || '';
  const v = j.streams.find((x) => x.codec_type === 'video' && !(x.disposition && x.disposition.attached_pic));
  const auds = j.streams.filter((x) => x.codec_type === 'audio' && x.codec_name);
  const subs = j.streams.filter((x) => x.codec_type === 'subtitle');
  s.info = {
    video: v && {
      codec: v.codec_name, w: v.width, h: v.height, index: v.index, pix: v.pix_fmt || '',
      interlaced: /^(tt|bb|tb|bt)$/.test(v.field_order || ''),
      hdr: /smpte2084|arib-std-b67/.test(v.color_transfer || ''), hlg: v.color_transfer === 'arib-std-b67',
      fps: rate(v.avg_frame_rate) || rate(v.r_frame_rate)
    },
    audio: auds.map((x) => ({ index: x.index, codec: x.codec_name, ch: x.channels || 2, lang: tag(x, 'language'), title: tag(x, 'title') })),
    subs: subs.map((x, n) => ({ index: x.index, n, codec: x.codec_name, lang: tag(x, 'language'), title: tag(x, 'title'), forced: !!(x.disposition && x.disposition.forced), type: TEXT_SUBS.has(x.codec_name) ? 'text' : IMG_SUBS.has(x.codec_name) ? 'image' : '' })).filter((x) => x.type),
    duration: live ? 0 : +(j.format && j.format.duration) || 0,
    hls: /hls/.test((j.format && j.format.format_name) || ''),
    chapters: (j.chapters || []).map((c) => ({ s: +c.start_time || 0, e: +c.end_time || 0, title: tag(c, 'title') })).filter((c) => c.title)
  };
  if (live) known.set(ref.id, s.info);
}
const session = (ref, { url, userAgent, headers, addon, local }) => ({ sid: crypto.randomBytes(6).toString('hex'), ref, url, userAgent, headers, addon, local: !!local, live: ref.kind === 'live', seq: 0 });

async function open(ref, target) {
  const mine = ++opening;
  await Promise.all([close(), closeTiles(true)]); // one stream at a time outside Multiview, besides a picture in picture
  const s = session(ref, target);
  if (s.live && store.load().liveRewind) { const most = room(); if (most) s.keep = new Rewind({ most, tell: (r) => onRewind({ sid: s.sid, ...r }) }); }
  cur = s;
  try { await prepare(s, () => mine !== opening); }
  catch (e) { if (mine !== opening) throw new Error('superseded'); if (cur === s) cur = null; throw e; }
  if (mine !== opening) throw new Error('superseded');
  return reply(s);
}

// ---- Multiview: up to four tiles at once, each with its own ffmpeg ----
async function openTile(ref, target, pip) {
  if (!pip) {
    opening++; // the single player is off while Multiview is on
    await close();
  }
  if (tiles.size >= MAX_TILES) throw new Error('Four is the most at once.');
  const s = { ...session(ref, target), tile: true, pip: !!pip };
  tiles.set(s.sid, s);
  try { await prepare(s, () => tiles.get(s.sid) !== s); }
  catch (e) { if (tiles.get(s.sid) === s) tiles.delete(s.sid); kill(s.proc); throw e; }
  if (tiles.get(s.sid) !== s) throw new Error('superseded');
  return reply(s);
}
async function closeTile(sid) {
  const s = tiles.get(sid);
  tiles.delete(sid);
  if (s) await kill(s.proc);
}
async function closeTiles(keepPip) {
  const all = [...tiles.values()].filter((s) => !(keepPip && s.pip));
  for (const s of all) tiles.delete(s.sid);
  await Promise.all(all.map((s) => kill(s.proc)));
}
const tileCount = () => tiles.size;
const webHeaders = (s) => ({ 'User-Agent': s.userAgent, ...s.headers });
// Memory for video that's loaded and not being shown, in MB: more on PCs that have plenty.
const ROOM = os.totalmem() > 15e9 ? 900 : os.totalmem() > 7.5e9 ? 500 : 300;
const roomNow = () => (store.load().light ? 150 : ROOM); // 'Lower usage' in Settings
const EASY = 250; // enough where going further back can be loaded again; the player takes more, up to most, for very big files
// fill: whether a second short download is fine. A playlist provider may count it as another stream, so only with add-ons.
const reply = (s) => ({ sid: s.sid, live: s.live, room: (s.addon || s.local) && !s.live ? Math.min(EASY, roomNow()) : roomNow(), most: roomNow(), local: s.local, rewind: !!s.keep, fill: (!!s.addon || s.local) && !s.live && !s.tile && !s.menu,
  peek: (!!s.addon || s.local) && !s.live && !s.tile && !s.menu && !!s.info && !!s.info.video && !s.info.hls && s.info.duration > 60 && store.load().peeks !== false, ...s.info, base: `http://127.0.0.1:${port}/${TOKEN}/${s.sid}` });

// Tiles: pictures up to 1080p are passed through as they are; anything that has to be re-encoded becomes 720p.
const TILE_COPY = 1080;
const TILE_ENCODE = 1080;
const TILE_CPU = 720; // without a graphics card to do it
// The best version of a menu that's no bigger than a tile needs, else the smallest.
function tilePick(variants) {
  const tall = (v) => v.h || Math.round(v.w * 9 / 16);
  const fit = variants.filter((v) => tall(v) && tall(v) <= TILE_COPY && !v.hdr);
  if (fit.length) return fit.reduce((a, b) => (b.bandwidth > a.bandwidth ? b : a));
  const known = variants.filter((v) => tall(v));
  return known.length ? known.reduce((a, b) => (tall(b) < tall(a) ? b : a)) : null;
}
// How many dots across the screen Homestand is on can show, set by main.js; 0 when that isn't known.
let across = () => 0;
function buildArgs(s, o) {
  const { info, live, menu } = s;
  const pick = menu && (menu.variants[o.quality] || (s.tile && tilePick(menu.variants)) || menu.variants[0]);
  // Streams are named by ffmpeg's "input:stream"; a menu pick has its sound in a second input.
  const v = pick ? { codec: pick.codec, pix: pick.ten ? 'yuv420p10le' : 'yuv420p', hdr: pick.hdr, interlaced: false, index: 'v:0', h: pick.h } : info.video;
  const big = !!(s.tile && v && v.h > TILE_COPY); // a tile is a quarter of the screen at most: 4K is wasted on it
  const sound = menu && (menu.audio[o.audio] || menu.audio[0]);
  const sub = menu ? null : info.subs.find((x) => x.index === o.sub);
  const burn = sub && sub.type === 'image';
  const convert = !!(v && v.hdr && o.sdr); // HDR picture, ordinary screen
  const dots = convert && o.fit ? (s.across ??= across()) : 0; // the same all film long, so that every piece of it fits together
  const a = ['-hide_banner', '-loglevel', 'warning', '-nostdin', ...(convert && hasPlacebo() ? ['-init_hw_device', 'vulkan'] : []), ...(menu ? [] : inputArgs(s, live))];
  if (convert && !menu) a.push('-hwaccel', 'd3d11va');
  // The card does this decoding. Each of ffmpeg's own threads would only hold on to more 4K pictures: 300 MB in use, 1.2 GB set aside.
  if (convert && !menu && v.codec === 'hevc' && hasPlacebo() && encoder && encoder[0] === 'h264_nvenc') a.push('-threads', '1');
  if (live) a.push('-fflags', '+genpts+discardcorrupt', '-analyzeduration', '1000000', '-probesize', '2000000');
  let zero = [];
  const from = o.start > 0 ? ['-ss', o.start.toFixed(3)] : [];
  if (menu) {
    // Both inputs run on the stream's own shared clock, so zeroing each separately would break lip sync.
    a.push('-copyts');
    if (o.zero) zero = ['-output_ts_offset', (-o.start).toFixed(3)];
    for (const url of [pick.url, sound && sound.url].filter(Boolean)) {
      if (convert && url === pick.url) a.push('-hwaccel', 'd3d11va');
      a.push('-user_agent', s.userAgent, ...extraHeaders(s), '-rw_timeout', '15000000', '-seg_max_retry', '4', '-analyzeduration', '1000000', '-probesize', '2000000', ...from, '-i', url);
    }
  } else {
    // After a jump the file's contents are already known, so ffmpeg needn't study it again before sending.
    if (!live && from.length && !burn && isHttp(s.url)) a.push('-analyzeduration', '1000000', '-probesize', '3000000');
    if (!live && !o.zero) a.push('-copyts', '-start_at_zero');
    if (!live) a.push(...from);
    if (o.fill) a.push('-t', (o.fill.end - o.start + 0.5).toFixed(3));
    a.push('-i', s.url);
  }

  if (v) {
    const okCopy = { h264: !/10|422|444/.test(v.pix), hevc: o.hevc, av1: true, vp9: true }[v.codec];
    if (okCopy && !burn && !v.interlaced && !o.tc && !convert && !big) {
      a.push('-map', `0:${v.index}`, '-c:v', 'copy');
      if (v.codec === 'hevc') a.push('-tag:v', 'hvc1');
    } else {
      const f = [];
      // Each field is its own moment: one picture per field gives the full 60 a second. A tile the processor has to encode gets half.
      if (v.interlaced) f.push(`bwdif=mode=${s.tile && s.cpu ? 'send_frame' : 'send_field'}:deint=interlaced`);
      // The small gamma lift matches studio-made SDR versions of the same scenes.
      // A 4K film on a smaller screen is made that size here, as it has to be converted anyway: the same picture for less work and memory.
      const wide = !burn && !s.tile && !menu && dots >= 1280 && v.w > dots * 1.1 ? `w=${dots & ~1}:h=${Math.round(v.h * dots / v.w / 2) * 2}:downscaler=mitchell:` : '';
      if (v.hdr && hasPlacebo()) f.push('libplacebo=' + wide + 'tonemapping=bt.2390:gamut_mode=perceptual:gamma=1.06:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:format=yuv420p');
      else if (v.hdr) f.push('zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv');
      if (s.tile) f.push(`scale=-2:'min(${s.cpu ? TILE_CPU : TILE_ENCODE},ih)'`); // a tile that has to be re-encoded is made smaller first
      f.push('format=yuv420p');
      if (burn) a.push('-filter_complex', `[0:${v.index}]${f.join(',')}[v];[v][0:${sub.index}]overlay[o]`, '-map', '[o]');
      else a.push('-map', `0:${v.index}`, '-vf', f.join(','));
      a.push(...(s.cpu ? ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22'] : encoderArgs()), '-g', '60', '-bf', '0');
    }
    // Filling in behind: stop exactly where the pictures already loaded begin. One too many would knock those out.
    if (o.fill) a.push('-bsf:v', `noise=drop=gte(pts*tb\\,${(o.fill.pts - 0.002).toFixed(4)})+gte(dts*tb\\,${(o.fill.dts - 0.002).toFixed(4)})`);
  }
  const au = menu ? { ch: sound ? sound.ch : 2 } : info.audio.find((x) => x.index === o.audio) || info.audio[0];
  if (au) {
    // Tiles get plain stereo: only one is heard at a time, and it keeps the work for the silent ones small.
    const ch = store.load().surround && !s.tile ? Math.min(au.ch, 6) : Math.min(au.ch, 2);
    a.push('-map', !menu ? `0:${au.index}` : sound ? '1:a:0' : '0:a:0?', '-c:a', 'aac', '-ac', String(ch), '-ar', '48000', '-b:a', ch > 2 ? '448k' : s.tile ? '128k' : '224k');
    if (live) a.push('-af', 'aresample=async=1000');
  }
  if (o.from > 0) zero = ['-output_ts_offset', o.from.toFixed(3)]; // a kept channel, carrying on after a break
  a.push(...zero, '-max_muxing_queue_size', '4096', '-movflags', '+empty_moov+default_base_moof+frag_discont+negative_cts_offsets' + (live && !s.keep ? '' : '+frag_keyframe'),
    '-frag_duration', o.fill ? '20000' : '400000', '-flush_packets', '1', '-f', 'mp4', 'pipe:1'); // filling in behind: picture by picture, so the window sees the last one arrive
  const text = sub && sub.type === 'text';
  if (text) a.push('-map', `0:${sub.index}`, '-c:s', 'webvtt', '-flush_packets', '1', '-f', 'webvtt', 'pipe:3');
  // A small mono copy of the start of an episode's sound, for recognising its intro (heard.js).
  const listen = o.listen > 0 && !!au;
  if (listen) a.push('-map', !menu ? `0:${au.index}` : sound ? '1:a:0' : '0:a:0?', '-vn', '-ac', '1', '-ar', '11025', '-c:a', 'pcm_s16le', '-t', String(Math.round(o.listen)), '-f', 's16le', 'pipe:4');
  return { args: a, text, listen };
}

// WebVTT blocks -> [{ s, e, t }]
function readCues(buf, emit) {
  const blocks = buf.split(/\r?\n\r?\n/);
  const rest = blocks.pop();
  const sec = (t) => t.split(':').reduce((n, x) => n * 60 + parseFloat(x), 0);
  const cues = [];
  for (const b of blocks) {
    const m = b.match(/([\d:.]+) --> ([\d:.]+)[^\n]*\r?\n([\s\S]+)/);
    if (m) cues.push({ s: sec(m[1]), e: sec(m[2]), t: m[3] });
  }
  if (cues.length) emit(cues);
  return rest;
}

// YouTube only plays inside pages that have a web address, which the app's own window doesn't. This small page
// does; it holds the player and passes messages between it and the window.
const EMBED = 'https://www.youtube-nocookie.com';
const embed = (id, controls, quiet) => `${EMBED}/embed/${id}?autoplay=1${quiet ? '&mute=1&disablekb=1' : ''}&rel=0&playsinline=1&iv_load_policy=3&enablejsapi=1&controls=${controls ? 1 : 0}`;
// quiet: the ones that start by themselves, muted and without controls.
const trailer = (id, quiet) => `http://127.0.0.1:${port}/${TOKEN}/trailer/${id}${quiet ? '?quiet' : ''}`;
function trailerPage(id, res, quiet) {
  if (!/^[\w-]{6,20}$/.test(id || '')) { res.writeHead(404); return res.end(); }
  const n = crypto.randomBytes(12).toString('hex');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': `default-src 'none'; frame-src ${EMBED}; script-src 'nonce-${n}'; style-src 'unsafe-inline'` });
  return res.end(`<!DOCTYPE html><title>Trailer</title><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{width:100%;height:100%;border:0}</style>
<iframe src="${embed(id, !quiet, quiet)}&origin=http://127.0.0.1:${port}" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>
<script nonce="${n}">const f=document.querySelector('iframe').contentWindow;addEventListener('message',(e)=>{if(e.source===f)parent.postMessage(e.data,'*');else if(e.source===parent)f.postMessage(e.data,'${EMBED}')})</script>`);
}

function cuesFrom(p, emit) {
  let buf = '';
  let t;
  // ffmpeg writes the blank line that ends a cue only when the next cue arrives, which can be a
  // minute later, so treat a short silence as the end of the cue too.
  const flush = () => { buf = readCues(buf + '\n\n', emit); };
  p.stdio[3].on('data', (d) => { buf = readCues(buf + d, emit); clearTimeout(t); t = setTimeout(flush, 60); });
  p.stdio[3].on('end', () => { clearTimeout(t); flush(); });
}

async function serve(req, res) {
  const u = new URL(req.url, 'http://x');
  const [, tok, sid, clip] = u.pathname.split('/');
  if (tok === TOKEN && sid === 'trailer') return trailerPage(clip, res, u.searchParams.has('quiet'));
  const s = cur && cur.sid === sid ? cur : tiles.get(sid);
  if (tok !== TOKEN || !s || !s.info) { res.writeHead(404); return res.end(); }
  if (s.keep) return serveKept(s, u.searchParams, res);
  const q = u.searchParams;
  const fill = q.get('fill') === '1';
  const seq = fill ? s.seq : ++s.seq;
  if (!fill) { kill(s.filler); await kill(s.proc); }
  if ((cur !== s && tiles.get(s.sid) !== s) || seq !== s.seq || res.destroyed) { res.writeHead(409); return res.end(); }
  const num = (k) => (q.has(k) && Number.isFinite(+q.get(k)) ? +q.get(k) : -1);
  const start = Math.max(0, num('start'));
  const ear = !s.tile && !s.live && !fill ? onTap(s.sid, start) : null;
  const { args, text, listen } = buildArgs(s, { start, audio: num('audio'), sub: num('sub'), quality: num('quality'), tc: q.get('tc') === '1', sdr: q.get('sdr') === '1', fit: true, hevc: q.get('hevc') === '1', listen: ear ? ear.seconds : 0, fill: fill && { end: num('end'), pts: num('pts'), dts: num('dts') } });
  const p = spawn(tool('ffmpeg'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', text ? 'pipe' : 'ignore', listen ? 'pipe' : 'ignore'] });
  if (listen) { p.stdio[4].on('data', (d) => ear.write(d)); p.stdio[4].on('end', () => ear.end()); p.stdio[4].on('error', () => {}); }
  if (fill) s.filler = p; else s.proc = p;
  let err = '';
  let sent = false;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
  p.on('error', () => { if (!res.headersSent) { res.writeHead(500, cors); res.end('ffmpeg was not found. Set its folder in Settings.'); } });
  p.stdout.once('data', (d) => {
    sent = true;
    res.writeHead(200, { ...cors, 'Content-Type': 'video/mp4' });
    res.write(d);
    p.stdout.pipe(res); // piping applies back-pressure: a paused player pauses the download
  });
  p.on('close', (code) => {
    if (code && err && process.env.HOMESTAND_DEBUG) console.error(redact(err));
    // Graphics cards allow only so many encoders at once; a tile that can't get one is encoded by the processor.
    if (!sent && s.tile && !s.cpu && encoder && args.includes(encoder[0]) && /nvenc|amf|qsv|EncodeSession|encoder|device/i.test(err)) s.cpu = true;
    if (!sent && !res.headersSent) { known.delete(s.ref.id); res.writeHead(overLimit(err) ? 429 : 502, cors); res.end(explain(err, s.addon, s.tile, s.local)); }
    else res.end();
  });
  if (text) cuesFrom(p, (cues) => onSubs({ sid, n: q.get('n'), cues }));
  res.on('close', () => p.kill('SIGKILL'));
}

// ---- live TV that can be paused and rewound (rewind.js) ----
// Here ffmpeg isn't tied to whoever is reading: it fills the store for as long as the channel is on, paused or not, and
// each request reads from the store.
function record(s, o) {
  const { keep } = s;
  const run = s.run = { o, tries: 0, sent: false };
  const go = () => {
    if (s.run !== run || cur !== s) return;
    const from = keep.begin();
    const { args, text } = buildArgs(s, { ...o, from, start: 0, listen: 0 });
    const p = spawn(tool('ffmpeg'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', text ? 'pipe' : 'ignore'] });
    s.proc = p;
    const began = Date.now();
    let err = '';
    let got = false;
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', () => { if (s.run === run) { s.run = null; keep.end('ffmpeg was not found. Set its folder in Settings.'); } });
    p.stdout.on('data', (d) => { got = run.sent = true; if (s.run === run) keep.feed(d); });
    p.on('close', (code) => {
      if (code && err && process.env.HOMESTAND_DEBUG) console.error(redact(err));
      if (s.run !== run) return;
      // A channel that drops comes back by itself, so nothing is missed during a pause.
      if (Date.now() - began > 15000) run.tries = 0;
      if (run.sent && !overLimit(err) && ++run.tries <= 5) { setTimeout(go, run.tries * 700); return; }
      s.run = null;
      s.limit = overLimit(err);
      if (!got) known.delete(s.ref.id);
      keep.end(explain(err, s.addon));
    });
    if (text) cuesFrom(p, (cues) => onSubs({ sid: s.sid, n: s.n, cues }));
  };
  go();
}
async function serveKept(s, q, res) {
  const { keep } = s;
  const num = (k) => (q.has(k) && Number.isFinite(+q.get(k)) ? +q.get(k) : -1);
  const o = { audio: num('audio'), sub: num('sub'), quality: num('quality'), tc: q.get('tc') === '1', sdr: q.get('sdr') === '1', hevc: q.get('hevc') === '1' };
  const seq = ++s.seq;
  s.n = q.get('n');
  let n = keep.find(num('at'));
  if (!s.run || JSON.stringify(s.run.o) !== JSON.stringify(o)) {
    const was = s.last;
    s.run = null;
    await kill(s.proc);
    if (cur !== s || seq !== s.seq || res.destroyed) { res.writeHead(409); return res.end(); }
    if (was && (was.tc !== o.tc || was.sdr !== o.sdr || was.hevc !== o.hevc)) keep.empty(); // the window couldn't show those
    if (num('at') < 0) n = keep.next;
    s.last = o;
    s.limit = false;
    record(s, o);
  }
  const gone = () => res.destroyed || cur !== s || seq !== s.seq;
  let ready = () => {};
  res.on('close', () => { keep.wake(); ready(); });
  res.on('drain', () => ready());
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  for await (const d of keep.read(n, gone)) {
    if (gone()) break;
    if (!res.headersSent) res.writeHead(200, { ...cors, 'Content-Type': 'video/mp4' });
    if (!res.write(d)) await new Promise((ok) => { ready = ok; if (res.destroyed) ok(); });
  }
  if (!res.headersSent) { res.writeHead(gone() ? 409 : s.limit ? 429 : 502, cors); res.end(gone() ? '' : keep.error); } else res.end();
}
// Nothing more is recorded: another device is about to play the channel instead.
function stopRecording(s) { if (s.keep) { s.run = null; s.keep.end(); } }

// Subtitles that come as their own files: fetched only when turned on.
async function subtitle({ sid, index }) {
  const s = cur;
  const t = s && s.sid === sid && s.menu && s.menu.subs[index];
  if (!t) return [];
  try { return await hls.loadSubtitles(t.url, webHeaders(s)); } catch { throw new Error("Those subtitles couldn't be loaded."); }
}

// ---- for another device in the house (cast.js) ----
// Such a device plays from nought, so it has to be known exactly where in the video that is. A picture that's passed on
// untouched can only start at one of its full pictures: find the one before the moment asked for.
function fullPictureBefore(s, at) {
  return new Promise((ok) => {
    const p = spawn(tool('ffprobe'), ['-v', 'error', ...inputArgs(s, false), '-select_streams', String(s.info.video.index), '-read_intervals', `${at.toFixed(3)}%+#1`, '-show_entries', 'packet=pts_time:format=start_time', '-of', 'json', s.url], { windowsHide: true });
    s.proc = p;
    let out = '';
    const t = setTimeout(() => p.kill('SIGKILL'), 15000);
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => ok(null));
    p.on('close', () => {
      clearTimeout(t);
      try { const j = JSON.parse(out); const k = +j.packets[0].pts_time - (+(j.format && j.format.start_time) || 0); ok(Number.isFinite(k) && k <= at + 1 ? Math.max(0, k) : null); } catch { ok(null); }
    });
  });
}
const castable = (sid) => (cur && cur.sid === sid && cur.info ? cur : null);
// What to ask ffmpeg for. can: whether the device is known to take more than ordinary H.264.
async function castPlan(sid, { at, audio, sub, quality, can, force }) {
  const s = castable(sid);
  if (!s) throw new Error('superseded');
  s.seq++;
  stopRecording(s);
  await Promise.all([kill(s.filler), kill(s.proc)]);
  const v = s.menu ? s.menu.variants[quality] || s.menu.variants[0] : s.info.video;
  const plain = !v || v.codec === 'h264' || (can && ['hevc', 'vp9', 'av1'].includes(v.codec));
  const tc = !!force || !plain || !!(v && v.hdr && !can);
  const o = { start: s.live ? 0 : Math.max(0, at || 0), audio, sub, quality, tc, sdr: tc, hevc: true, zero: !s.live, listen: 0 };
  const untouched = !tc && v && !v.interlaced && !(sub >= 0);
  if (untouched && !s.live && !s.menu && o.start > 0) { const k = await fullPictureBefore(s, o.start); if (k !== null) o.start = k; else o.tc = o.sdr = true; }
  if (castable(sid) !== s) throw new Error('superseded');
  return { o, live: s.live, duration: s.info.duration, copied: !o.tc };
}
async function castServe(sid, o, req, res) {
  const s = castable(sid);
  if (!s) { res.writeHead(404); return res.end(); }
  const head = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Content-Type': 'video/mp4', 'Accept-Ranges': 'none' };
  if (req.method === 'HEAD') { res.writeHead(200, head); return res.end(); }
  const seq = ++s.seq;
  await Promise.all([kill(s.filler), kill(s.proc)]);
  if (castable(sid) !== s || seq !== s.seq || res.destroyed) { res.writeHead(409); return res.end(); }
  const { args } = buildArgs(s, o);
  const p = spawn(tool('ffmpeg'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  s.proc = p;
  let err = '';
  p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
  p.on('error', () => { if (!res.headersSent) { res.writeHead(500); res.end(); } });
  p.stdout.once('data', (d) => { res.writeHead(200, head); res.write(d); p.stdout.pipe(res); });
  p.on('close', (code) => { if (code && err && process.env.HOMESTAND_DEBUG) console.error(redact(err)); if (!res.headersSent) res.writeHead(502, head); res.end(); });
  res.on('close', () => p.kill('SIGKILL'));
}

// ---- a small picture from anywhere in the video, for the position bar ----
// Made from the full picture nearest before that moment, over a short download of its own. So it's only for files on this PC
// and from add-ons: a playlist provider may count it as another stream. Kept for as long as the video is open.
// ahead: fetched before anyone asked. One of those runs at a time, so what's pointed at never waits behind them.
const STEPS = 240; // how finely a video is divided
const TRIES = 2;
const peekStep = (dur) => Math.max(5, dur / STEPS);
async function peek({ sid, at, ahead }) {
  const s = cur;
  if (!s || s.sid !== sid || !reply(s).peek) return null;
  const step = peekStep(s.info.duration);
  const n = Math.max(0, Math.min(Math.floor(s.info.duration / step), Math.round(at / step)));
  s.peeks = s.peeks || new Map();   // number -> picture
  s.missed = s.missed || new Map(); // number -> times it failed
  s.making = s.making || new Map(); // number -> being made
  const mine = ahead ? 0 : (s.peekSeq = (s.peekSeq || 0) + 1);
  while (!s.peeks.has(n) && !s.making.has(n) && s.making.size >= (ahead ? 1 : 2)) {
    await Promise.race(s.making.values());
    if (cur !== s || (mine && mine !== s.peekSeq)) return null; // the pointer has moved on
  }
  if (!s.peeks.has(n) && !s.making.has(n) && (s.missed.get(n) || 0) < TRIES) {
    s.making.set(n, still(s, Math.min(n * step, s.info.duration - 1)).then((d) => {
      s.making.delete(n);
      if (d) s.peeks.set(n, d); else s.missed.set(n, (s.missed.get(n) || 0) + 1);
    }));
  }
  await s.making.get(n);
  const pic = s.peeks.get(n);
  return cur === s && pic ? { n, step, pic } : null;
}
// Runs ffmpeg for a small picture and answers with what it wrote.
function little(s, args, input) {
  return new Promise((ok) => {
    const p = spawn(tool('ffmpeg'), ['-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'ignore'] });
    s.peekers = (s.peekers || new Set()).add(p);
    const parts = [];
    const t = setTimeout(() => p.kill('SIGKILL'), 15000);
    p.stdout.on('data', (d) => parts.push(d));
    p.on('error', () => { clearTimeout(t); s.peekers.delete(p); ok(Buffer.alloc(0)); });
    p.on('close', () => { clearTimeout(t); s.peekers.delete(p); ok(Buffer.concat(parts)); });
    if (input) { p.stdin.on('error', () => {}); p.stdin.end(input); }
  });
}
async function still(s, at) {
  const v = s.info.video;
  // An HDR picture is brought down to what a small ordinary one can show. Said outright, as not every file says it for each picture.
  const hdr = v.hdr ? `,zscale=tin=${v.hlg ? 'arib-std-b67' : 'smpte2084'}:pin=bt2020:min=bt2020nc:rin=tv:t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p` : ',format=yuv420p';
  const file = [...inputArgs(s, false), ...(isHttp(s.url) ? ['-probesize', '1000000', '-analyzeduration', '0'] : [])];
  const from = ['-ss', Math.max(0, at).toFixed(2), '-i', s.url, '-map', `0:${v.index}`, '-an', '-sn', '-frames:v', '1'];
  const out = ['-vf', `scale=320:-2:flags=fast_bilinear${hdr}`, '-q:v', '5', '-c:v', 'mjpeg', '-strict', 'unofficial', '-f', 'image2pipe', '-'];
  let b = Buffer.alloc(0);
  // Only the one full picture is fetched, then opened here. Opening it straight from the file reads on through several more
  // of them first: 35 MB and 9 seconds for a big 4K film, against 8 MB and 3 seconds.
  if (!s.whole) {
    const one = await little(s, ['-nostdin', ...file, ...from, '-c', 'copy', '-f', 'matroska', '-']);
    if (cur !== s) return '';
    if (one.length > 200) b = await little(s, ['-threads', '2', '-i', '-', '-frames:v', '1', ...out], one);
  }
  // A few kinds of file can't be taken apart like that.
  if (b.length <= 200 && cur === s) {
    b = await little(s, ['-nostdin', ...file, '-noaccurate_seek', '-skip_frame', 'nokey', '-threads', '2', ...from, ...out]);
    if (b.length > 200) s.whole = true;
  }
  return b.length > 200 ? 'data:image/jpeg;base64,' + b.toString('base64') : '';
}

async function close() {
  const s = cur;
  cur = null;
  if (!s) return;
  s.run = null;
  await Promise.all([kill(s.filler), kill(s.proc), ...[...(s.peekers || [])].map(kill)]);
  if (s.keep) s.keep.close().catch(() => {});
}
function stopNow() {
  for (const s of [cur, ...tiles.values()]) for (const p of [s && s.proc, s && s.filler, ...((s && s.peekers) || [])]) if (p) p.kill('SIGKILL');
  if (cur) cur.run = null;
  cur = null;
  tiles.clear();
}

module.exports = { peek, castPlan, castServe, castable, ROOM, trailer, embed, explain, overLimit, subtitle, start, open, close, stopNow, check, readCues, buildArgs, inputArgs, openTile, closeTile, closeTiles, tileCount, tilePick, setAcross: (n) => { across = n; }, setSubs: (f) => { onSubs = f; }, setRewind: (f) => { onRewind = f; }, setTap: (f) => { onTap = f; }, ffmpegPath: () => tool('ffmpeg') };
