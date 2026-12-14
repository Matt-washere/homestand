'use strict';
// Playback engine. ffmpeg reads the stream, repackages it as fragmented MP4 (re-encoding only what
// the window can't decode) and serves it on 127.0.0.1 behind a random token. Only one stream is ever
// open, so the app stays within a provider's connection limit.
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const store = require('./store');
const { redact } = require('./playlist');
const hls = require('./hls');

const TOKEN = crypto.randomBytes(16).toString('hex');
let server = null;
let port = 0;
let cur = null;         // { sid, ref, url, userAgent, info, proc, seq }
let onSubs = () => {};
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
function explain(err, addon) {
  const t = redact(err || '');
  const code = httpCode(err);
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
      '-show_streams', '-show_format', '-of', 'json', s.url];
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
      if (!j || !(j.streams || []).length) return bad(new Error(explain(err, s.addon)));
      ok(j);
    });
  });
}

const TEXT_SUBS = new Set(['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text']);
const IMG_SUBS = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle']);

async function open(ref, { url, userAgent, headers, addon }) {
  const mine = ++opening;
  const live = ref.kind === 'live';
  await close();
  const s = { sid: crypto.randomBytes(6).toString('hex'), ref, url, userAgent, headers, addon, live, seq: 0 };
  cur = s;
  // Going back to a channel we've already examined skips straight to playing it.
  if (live && known.has(ref.id)) { s.info = known.get(ref.id); return reply(s); }
  if (!live && isHttp(url)) {
    let m = null;
    try { m = await hls.openMaster(url, webHeaders(s), store.load().surround); }
    catch (e) { if (mine !== opening) throw new Error('superseded'); if (e.status) { cur = null; throw new Error(explain(e.message, addon)); } }
    if (mine !== opening) throw new Error('superseded');
    if (m) {
      s.menu = m;
      s.info = {
        video: null, duration: m.duration, hls: true, sidecar: true,
        qualities: m.variants.map((v, i) => ({ i, size: v.label.replace(' HDR', ''), hdr: v.hdr, w: v.w, mbps: v.bandwidth / 1e6 })),
        audio: m.audio.map((x, i) => ({ index: i, codec: '', ch: x.ch, lang: x.lang, title: m.audio.length > 1 ? x.title : '' })),
        subs: m.subs.map((x, i) => ({ index: i, lang: x.lang, title: x.title, forced: x.forced, type: 'text' }))
      };
      return reply(s);
    }
  }
  let j;
  try { j = await probe(s, live); }
  catch (e) { if (mine !== opening) throw new Error('superseded'); cur = null; throw e; }
  if (mine !== opening) throw new Error('superseded');
  // Some providers answer with a short clip that says what's wrong. Playing it as a channel would ask for it over and over.
  if (live && /mp4/.test((j.format && j.format.format_name) || '') && +j.format.duration > 0 && +j.format.duration < 120) {
    cur = null;
    throw new Error('Your provider sent a short message instead of this channel. That usually means too many streams are open on your account. Stop any other devices, wait a minute, then try again.');
  }
  const tag = (x, k) => (x.tags && (x.tags[k] || x.tags[k.toUpperCase()])) || '';
  const v = j.streams.find((x) => x.codec_type === 'video' && !(x.disposition && x.disposition.attached_pic));
  const auds = j.streams.filter((x) => x.codec_type === 'audio' && x.codec_name);
  const subs = j.streams.filter((x) => x.codec_type === 'subtitle');
  s.info = {
    video: v && {
      codec: v.codec_name, w: v.width, h: v.height, index: v.index, pix: v.pix_fmt || '',
      interlaced: /^(tt|bb|tb|bt)$/.test(v.field_order || ''),
      hdr: /smpte2084|arib-std-b67/.test(v.color_transfer || '')
    },
    audio: auds.map((x) => ({ index: x.index, codec: x.codec_name, ch: x.channels || 2, lang: tag(x, 'language'), title: tag(x, 'title') })),
    subs: subs.map((x, n) => ({ index: x.index, n, codec: x.codec_name, lang: tag(x, 'language'), title: tag(x, 'title'), forced: !!(x.disposition && x.disposition.forced), type: TEXT_SUBS.has(x.codec_name) ? 'text' : IMG_SUBS.has(x.codec_name) ? 'image' : '' })).filter((x) => x.type),
    duration: live ? 0 : +(j.format && j.format.duration) || 0,
    hls: /hls/.test((j.format && j.format.format_name) || '')
  };
  if (live) known.set(ref.id, s.info);
  return reply(s);
}
const webHeaders = (s) => ({ 'User-Agent': s.userAgent, ...s.headers });
const reply = (s) => ({ sid: s.sid, live: s.live, ...s.info, base: `http://127.0.0.1:${port}/${TOKEN}/${s.sid}` });

function buildArgs(s, o) {
  const { info, live, menu } = s;
  const pick = menu && (menu.variants[o.quality] || menu.variants[0]);
  // Streams are named by ffmpeg's "input:stream"; a menu pick has its sound in a second input.
  const v = pick ? { codec: pick.codec, pix: pick.ten ? 'yuv420p10le' : 'yuv420p', hdr: pick.hdr, interlaced: false, index: 'v:0' } : info.video;
  const sound = menu && (menu.audio[o.audio] || menu.audio[0]);
  const sub = menu ? null : info.subs.find((x) => x.index === o.sub);
  const burn = sub && sub.type === 'image';
  const convert = !!(v && v.hdr && o.sdr); // HDR picture, ordinary screen
  const a = ['-hide_banner', '-loglevel', 'warning', '-nostdin', ...(convert && hasPlacebo() ? ['-init_hw_device', 'vulkan'] : []), ...(menu ? [] : inputArgs(s, live))];
  if (convert && !menu) a.push('-hwaccel', 'd3d11va');
  if (live) a.push('-fflags', '+genpts+discardcorrupt', '-analyzeduration', '1000000', '-probesize', '2000000');
  const from = o.start > 0 ? ['-ss', o.start.toFixed(3)] : [];
  if (menu) {
    // Both inputs run on the stream's own shared clock, so zeroing each separately would break lip sync.
    a.push('-copyts');
    for (const url of [pick.url, sound && sound.url].filter(Boolean)) {
      if (convert && url === pick.url) a.push('-hwaccel', 'd3d11va');
      a.push('-user_agent', s.userAgent, ...extraHeaders(s), '-rw_timeout', '15000000', '-seg_max_retry', '4', '-analyzeduration', '1000000', '-probesize', '2000000', ...from, '-i', url);
    }
  } else {
    if (!live) a.push('-copyts', '-start_at_zero', ...from);
    a.push('-i', s.url);
  }

  if (v) {
    const okCopy = { h264: !/10|422|444/.test(v.pix), hevc: o.hevc, av1: true, vp9: true }[v.codec];
    if (okCopy && !burn && !v.interlaced && !o.tc && !convert) {
      a.push('-map', `0:${v.index}`, '-c:v', 'copy');
      if (v.codec === 'hevc') a.push('-tag:v', 'hvc1');
    } else {
      const f = [];
      if (v.interlaced) f.push('bwdif=mode=send_field:deint=interlaced');
      // The small gamma lift matches studio-made SDR versions of the same scenes.
      if (v.hdr && hasPlacebo()) f.push('libplacebo=tonemapping=bt.2390:gamut_mode=perceptual:gamma=1.06:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:format=yuv420p');
      else if (v.hdr) f.push('zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv');
      f.push('format=yuv420p');
      if (burn) a.push('-filter_complex', `[0:${v.index}]${f.join(',')}[v];[v][0:${sub.index}]overlay[o]`, '-map', '[o]');
      else a.push('-map', `0:${v.index}`, '-vf', f.join(','));
      a.push(...encoderArgs(), '-g', '60', '-bf', '0');
    }
  }
  const au = menu ? { ch: sound ? sound.ch : 2 } : info.audio.find((x) => x.index === o.audio) || info.audio[0];
  if (au) {
    const ch = store.load().surround ? Math.min(au.ch, 6) : Math.min(au.ch, 2);
    a.push('-map', !menu ? `0:${au.index}` : sound ? '1:a:0' : '0:a:0?', '-c:a', 'aac', '-ac', String(ch), '-ar', '48000', '-b:a', ch > 2 ? '448k' : '224k');
    if (live) a.push('-af', 'aresample=async=1000');
  }
  a.push('-max_muxing_queue_size', '4096', '-movflags', '+empty_moov+default_base_moof+frag_discont+negative_cts_offsets',
    '-frag_duration', '400000', '-flush_packets', '1', '-f', 'mp4', 'pipe:1');
  const text = sub && sub.type === 'text';
  if (text) a.push('-map', `0:${sub.index}`, '-c:s', 'webvtt', '-flush_packets', '1', '-f', 'webvtt', 'pipe:3');
  return { args: a, text };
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
const embed = (id, controls) => `${EMBED}/embed/${id}?autoplay=1&rel=0&playsinline=1&iv_load_policy=3&enablejsapi=1&controls=${controls ? 1 : 0}`;
const trailer = (id) => `http://127.0.0.1:${port}/${TOKEN}/trailer/${id}`;
function trailerPage(id, res) {
  if (!/^[\w-]{6,20}$/.test(id || '')) { res.writeHead(404); return res.end(); }
  const n = crypto.randomBytes(12).toString('hex');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': `default-src 'none'; frame-src ${EMBED}; script-src 'nonce-${n}'; style-src 'unsafe-inline'` });
  return res.end(`<!DOCTYPE html><title>Trailer</title><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{width:100%;height:100%;border:0}</style>
<iframe src="${embed(id, true)}&origin=http://127.0.0.1:${port}" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>
<script nonce="${n}">const f=document.querySelector('iframe').contentWindow;addEventListener('message',(e)=>{if(e.source===f)parent.postMessage(e.data,'*');else if(e.source===parent)f.postMessage(e.data,'${EMBED}')})</script>`);
}

async function serve(req, res) {
  const u = new URL(req.url, 'http://x');
  const [, tok, sid, clip] = u.pathname.split('/');
  if (tok === TOKEN && sid === 'trailer') return trailerPage(clip, res);
  const s = cur;
  if (tok !== TOKEN || !s || s.sid !== sid || !s.info) { res.writeHead(404); return res.end(); }
  const q = u.searchParams;
  const seq = ++s.seq;
  await kill(s.proc);
  if (cur !== s || seq !== s.seq || res.destroyed) { res.writeHead(409); return res.end(); }
  const num = (k) => (q.has(k) && Number.isFinite(+q.get(k)) ? +q.get(k) : -1);
  const { args, text } = buildArgs(s, { start: Math.max(0, num('start')), audio: num('audio'), sub: num('sub'), quality: num('quality'), tc: q.get('tc') === '1', sdr: q.get('sdr') === '1', hevc: q.get('hevc') === '1' });
  const p = spawn(tool('ffmpeg'), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', text ? 'pipe' : 'ignore'] });
  s.proc = p;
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
    if (!sent && !res.headersSent) { known.delete(s.ref.id); res.writeHead(overLimit(err) ? 429 : 502, cors); res.end(explain(err, s.addon)); }
    else res.end();
  });
  if (text) {
    let buf = '';
    let t;
    const emit = (cues) => onSubs({ sid, n: q.get('n'), cues });
    // ffmpeg writes the blank line that ends a cue only when the next cue arrives, which can be a
    // minute later, so treat a short silence as the end of the cue too.
    const flush = () => { buf = readCues(buf + '\n\n', emit); };
    p.stdio[3].on('data', (d) => { buf = readCues(buf + d, emit); clearTimeout(t); t = setTimeout(flush, 60); });
    p.stdio[3].on('end', () => { clearTimeout(t); flush(); });
  }
  res.on('close', () => p.kill('SIGKILL'));
}

// Subtitles that come as their own files: fetched only when turned on.
async function subtitle({ sid, index }) {
  const s = cur;
  const t = s && s.sid === sid && s.menu && s.menu.subs[index];
  if (!t) return [];
  try { return await hls.loadSubtitles(t.url, webHeaders(s)); } catch { throw new Error("Those subtitles couldn't be loaded."); }
}

async function close() {
  const s = cur;
  cur = null;
  if (s) await kill(s.proc);
}
function stopNow() { if (cur && cur.proc) cur.proc.kill('SIGKILL'); cur = null; }

module.exports = { trailer, embed, explain, overLimit, subtitle, start, open, close, stopNow, check, readCues, buildArgs, inputArgs, setSubs: (f) => { onSubs = f; } };
