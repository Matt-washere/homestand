'use strict';
// Movies and episodes kept on this PC, to watch without a connection. One is fetched at a time, straight from the link
// that was playing. Links aren't written down (they can hold an account key, and expire); after a restart the same
// source is looked up again and the file carries on from where it was.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { Readable, Transform } = require('stream');

let d = null; // { file, dir(), subs, ffmpeg(), again(entry), busy(), tell(list), redact(text) }
let list = [];
let now = null; // { it, ctl } being fetched
const targets = new Map(); // id -> { url, userAgent, headers }, while the app is open
const pics = new Map(); // id -> { logo, still, art } as data: links, so they show offline
let told = 0;

const save = () => { fs.mkdirSync(path.dirname(d.file), { recursive: true }); fs.writeFileSync(d.file + '.tmp', JSON.stringify(list)); fs.renameSync(d.file + '.tmp', d.file); };
const card = ({ id, ref, title, sub, logo, art, size, got, state, why, error, at, addon, path: p }) => ({ id, ref, title, sub, logo, art, size, got, state, why, error, at, addon, gone: state === 'done' && !fs.existsSync(p), pics: pics.get(id) || {} });
const all = () => list.map(card);
function tell(soon) {
  if (soon && Date.now() - told < 700) return;
  told = Date.now();
  d.tell(all());
}
const set = (it, p) => { Object.assign(it, p); save(); tell(); };

function start(o) {
  d = o;
  try { list = JSON.parse(fs.readFileSync(d.file, 'utf8')); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  for (const it of list) {
    if (it.state === 'going') it.state = 'waiting';
    it.retryAt = 0;
    try { pics.set(it.id, JSON.parse(fs.readFileSync(path.join(d.subs, it.id + '.pics.json'), 'utf8'))); } catch { /* shows the online ones */ }
  }
  setInterval(next, 3000).unref?.();
}

// Windows won't take some characters, some whole names, or a dot at the end.
function fileName(title, sub) {
  const s = [title, sub].filter(Boolean).join(' - ').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140).replace(/[. ]+$/, '');
  return !s || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? `Video ${s}`.trim() : s;
}
const KINDS = { 'video/x-matroska': 'mkv', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-msvideo': 'avi', 'video/quicktime': 'mov', 'video/mp2t': 'ts' };
function kindOf(...names) {
  for (const n of names) { const m = /\.(mkv|mp4|m4v|avi|mov|webm|ts|m2ts|wmv|mpg|mpeg)(?:$|[?#])/i.exec(n || ''); if (m) return m[1].toLowerCase(); }
  return '';
}

// target: as playing. hls: its link is a menu of pieces rather than a file. cues: [{ lang, title, from, cues }]
async function add(ref, meta, target, { hls, cues, duration }) {
  const old = list.find((x) => x.ref.id === ref.id);
  if (old && old.state !== 'failed' && !(old.state === 'done' && !fs.existsSync(old.path))) { if (old.state === 'paused') await act(old.id, 'resume'); return card(old); }
  if (old) await remove(old.id);
  const id = crypto.randomBytes(6).toString('hex');
  const { pick, ...clean } = ref;
  const it = { id, ref: clean, ...meta, addon: !!target.addon, pick: target.pick || null, hls: !!hls, duration: duration || 0, dir: d.dir(), ext: kindOf(target.url.split('?')[0], target.video && target.video.file), path: '', size: 0, got: 0, state: 'waiting', why: '', error: '', at: Date.now(), subs: [] };
  fs.mkdirSync(d.subs, { recursive: true });
  cues.forEach((c, n) => { fs.writeFileSync(path.join(d.subs, `${id}.${n}.json`), JSON.stringify(c.cues)); it.subs.push({ lang: c.lang, title: c.title, from: c.from }); });
  targets.set(id, target);
  list.unshift(it);
  save();
  pictures(it).catch(() => {});
  next();
  tell();
  return card(it);
}
async function pictures(it) {
  const out = {};
  for (const k of ['logo', 'still', 'art']) {
    if (!/^https?:/.test(it[k] || '')) continue;
    try {
      const r = await fetch(it[k], { signal: AbortSignal.timeout(15000) });
      const type = (r.headers.get('content-type') || '').split(';')[0];
      if (!r.ok || !/^image\/(png|jpe?g|webp|gif|avif)$/.test(type)) continue;
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length < 3e6) out[k] = `data:${type};base64,${b.toString('base64')}`;
    } catch { /* goes without */ }
  }
  if (!list.includes(it)) return;
  pics.set(it.id, out);
  fs.writeFileSync(path.join(d.subs, it.id + '.pics.json'), JSON.stringify(out));
  tell();
}

const HOLD = 'Starts when you stop watching, so your provider sees one stream at a time';
async function next() {
  if (now) return;
  const queue = list.filter((x) => x.state === 'waiting' && !(x.retryAt > Date.now())).sort((a, b) => a.at - b.at);
  const busy = d.busy();
  const it = queue.find((x) => x.addon || !busy);
  let changed = false;
  for (const x of queue) { const why = x === it ? '' : !x.addon && busy ? HOLD : 'Waiting its turn'; if (x.why !== why) { x.why = why; changed = true; } }
  if (!it) { if (changed) tell(); return; }
  const job = now = { it, ctl: new AbortController() };
  try {
    set(it, { state: 'going', why: '', error: '' });
    await fetchOne(it, job.ctl.signal);
    if (job.ctl.signal.aborted) throw new Error('stopped');
    set(it, { state: 'done', got: it.size, fails: 0 });
    targets.delete(it.id);
  } catch (e) {
    try {
      if (job.ctl.signal.aborted) set(it, { state: job.to || 'waiting' });
      else if (e.final || (it.fails = (it.fails || 0) + 1) > 8) set(it, { state: 'failed', error: e.final ? e.message : 'The connection kept failing. Try again later.' });
      else set(it, { state: 'waiting', why: 'Connection lost. Trying again shortly', retryAt: Date.now() + Math.min(60, 3 * it.fails ** 2) * 1000 });
    } catch { it.state = 'failed'; it.error = 'This drive is full.'; } // even the list couldn't be saved
    if (process.env.HOMESTAND_DEBUG) console.error('download:', d.redact(String((e && e.message) || e)));
  }
  now = null;
  if (job.done) job.done();
  setImmediate(next);
}
const final = (m) => Object.assign(new Error(m), { final: true });
// Lets go of the one being fetched: to is what it becomes.
function halt(to) {
  const job = now;
  if (!job) return Promise.resolve();
  job.to = to;
  return new Promise((ok) => { job.done = ok; job.ctl.abort(); setTimeout(ok, 3000); });
}
// The provider is about to be asked for something to watch: a playlist download steps aside.
const giveWay = () => (now && !now.it.addon ? halt('waiting') : Promise.resolve());

function room(dir, need) {
  let free = Infinity;
  try { const s = fs.statfsSync(dir); free = s.bavail * s.bsize; } catch { /* some network drives won't say */ }
  if (free < need + 500e6) throw final(`There isn't enough room on this drive. It needs ${(need / 1e9).toFixed(1)} GB.`);
}
function place(it) {
  try { fs.mkdirSync(it.dir, { recursive: true }); } catch { throw final("The download folder couldn't be made. Choose another one in Library, under Downloaded."); }
  if (it.path) return;
  if (!it.ext) it.ext = 'mkv';
  const base = path.join(it.dir, fileName(it.title, it.sub));
  for (let n = 1; ; n++) {
    const p = `${base}${n > 1 ? ` (${n})` : ''}.${it.ext}`;
    if (!fs.existsSync(p) && !fs.existsSync(p + '.part') && !list.some((x) => x !== it && x.path === p)) { it.path = p; break; }
  }
  save();
}
async function link(it, fresh) {
  if (!fresh && targets.has(it.id)) return targets.get(it.id);
  let t;
  try { t = await d.again(it); } catch (e) { if (e.message === 'PICK_SOURCE') throw final('The source you chose is no longer offered. Open the title, choose another, and download that.'); throw e; }
  targets.set(it.id, t);
  return t;
}
async function fetchOne(it, signal) {
  let t = await link(it);
  if (it.hls) { await copyPieces(it, t, signal); return; }
  for (let go = 0; go < 6; go++) {
    if (signal.aborted) return;
    const part = it.path && it.path + '.part';
    let have = part && fs.existsSync(part) ? fs.statSync(part).size : 0;
    if (have && it.size && have === it.size) { fs.renameSync(part, it.path); return; }
    if (it.size && have > it.size) have = 0;
    const quiet = new AbortController(); // a server that stops sending without hanging up
    let timer = setTimeout(() => quiet.abort(), 45000);
    let body = null;
    try {
      const r = await fetch(t.url, { headers: { 'User-Agent': t.userAgent || 'Homestand', ...t.headers, ...(have ? { Range: `bytes=${have}-` } : {}) }, signal: AbortSignal.any([signal, quiet.signal]) });
      body = r.body;
      if (!r.ok) {
        if (r.status === 416 && have) { fs.rmSync(part); it.size = 0; continue; }
        if (go) throw [401, 403, 404, 410].includes(r.status) ? final(`This source failed with error ${r.status}. Try again later, or download another one.`) : new Error('status ' + r.status);
        t = await link(it, true); // the link has most likely expired
        continue;
      }
      const type = (r.headers.get('content-type') || '').split(';')[0].toLowerCase();
      if (/mpegurl/.test(type)) { it.hls = true; await copyPieces(it, t, signal); return; }
      if (/^text\/html/.test(type)) throw final('This source sent a web page instead of the video.');
      const range = r.status === 206 && /bytes (\d+)-\d+\/(\d+)/.exec(r.headers.get('content-range') || '');
      const size = range ? +range[2] : +r.headers.get('content-length') || 0;
      if (have && (!range || +range[1] !== have || (it.size && size !== it.size))) { // can't be continued, or it's a different file now
        fs.rmSync(part);
        it.size = it.got = 0;
        if (range) continue;
        have = 0; // the whole file is on its way already
      }
      if (!it.ext) it.ext = kindOf((/filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(r.headers.get('content-disposition') || '') || [])[1]) || KINDS[type] || 'mkv';
      place(it);
      room(it.dir, size - have);
      Object.assign(it, { size, got: have });
      save();
      const count = new Transform({ transform(b, _e, ok) { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), 45000); it.got += b.length; tell(true); ok(null, b); } });
      body = null;
      await pipeline(Readable.fromWeb(r.body), count, fs.createWriteStream(it.path + '.part', { flags: have ? 'a' : 'w' }));
      if (it.size && it.got < it.size) throw new Error('cut short');
      it.size = it.got;
      fs.renameSync(it.path + '.part', it.path);
      return;
    } catch (e) {
      if (e.code === 'ENOSPC') throw final('This drive is full.');
      if (e.code === 'EACCES' || e.code === 'EPERM') throw final("Homestand isn't allowed to write to the download folder.");
      if (it.got > have + 1e6) it.fails = 0; // it was getting somewhere
      throw e;
    } finally { clearTimeout(timer); if (body) body.cancel().catch(() => {}); }
  }
  throw new Error('no luck');
}
// A menu of pieces is put together into one file by ffmpeg. It can't be continued part-way.
function copyPieces(it, t, signal) {
  it.hls = true;
  it.ext = 'mkv';
  place(it);
  room(it.dir, 1e9);
  const extra = Object.entries(t.headers || {});
  const inputs = (t.parts || [t.url]).flatMap((u) => ['-user_agent', t.userAgent || 'Homestand', ...(extra.length ? ['-headers', extra.map(([k, v]) => `${k}: ${v}\r\n`).join('')] : []), '-rw_timeout', '30000000', '-i', u]);
  const maps = (t.parts || []).length > 1 ? ['-map', '0:v:0', '-map', '1:a:0'] : ['-map', '0:v:0', '-map', '0:a?'];
  return new Promise((ok, bad) => {
    if (signal.aborted) { bad(new Error('stopped')); return; }
    const part = it.path + '.part';
    const p = spawn(d.ffmpeg(), ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-progress', 'pipe:1', ...inputs, ...maps, '-c', 'copy', '-f', 'matroska', part], { windowsHide: true });
    signal.addEventListener('abort', () => p.kill('SIGKILL'), { once: true });
    let err = '';
    p.stderr.on('data', (x) => { err = (err + x).slice(-1000); });
    p.stdout.on('data', (x) => {
      const time = /out_time_us=(\d+)/.exec(x);
      const size = /total_size=(\d+)/.exec(x);
      if (!size) return;
      it.got = +size[1];
      if (time && it.duration && +time[1] > 0) it.size = Math.max(it.got + 1, Math.round(it.got / Math.min(1, +time[1] / 1e6 / it.duration)));
      tell(true);
    });
    p.on('error', () => bad(final("ffmpeg was not found, so this can't be downloaded.")));
    p.on('close', (code) => {
      if (signal.aborted) return bad(new Error('stopped'));
      if (code) return bad(new Error(err || 'ffmpeg failed'));
      try { fs.renameSync(part, it.path); it.size = it.got = fs.statSync(it.path).size; ok(); } catch (e) { bad(e); }
    });
  });
}

function wipe(it) {
  const gone = [it.path && it.path + '.part', it.path, path.join(d.subs, it.id + '.pics.json'), ...it.subs.map((_s, n) => path.join(d.subs, `${it.id}.${n}.json`))].filter(Boolean);
  for (const p of gone) try { fs.rmSync(p, { force: true, maxRetries: 3, retryDelay: 150 }); } catch { if (p === it.path) throw new Error("The file is in use, so it couldn't be deleted. Close it and try again."); }
}
async function remove(id) {
  const it = list.find((x) => x.id === id);
  if (!it) return;
  if (now && now.it === it) await halt('paused');
  wipe(it);
  list = list.filter((x) => x !== it);
  targets.delete(id);
  pics.delete(id);
  save();
  tell();
}
async function act(id, what) {
  const it = list.find((x) => x.id === id);
  if (!it) return;
  if (what === 'remove') { await remove(id); return; }
  if (what === 'pause' && (it.state === 'waiting' || it.state === 'going')) { if (now && now.it === it) await halt('paused'); else set(it, { state: 'paused', why: '' }); }
  if (what === 'resume' && (it.state === 'paused' || it.state === 'failed')) { set(it, { state: 'waiting', why: '', error: '', fails: 0, retryAt: 0 }); next(); }
}

// The finished file for a title, as something to play. null when there's none.
function forRef(ref) {
  const it = list.find((x) => x.ref.id === ref.id && x.state === 'done');
  if (!it) return null;
  if (!fs.existsSync(it.path)) return { missing: true };
  return { url: it.path, userAgent: '', headers: {}, addon: false, local: true, pick: it.pick, video: {}, id: it.id };
}
const subsOf = (id) => ((list.find((x) => x.id === id) || {}).subs || []).map((s, n) => ({ ...s, n }));
const loadSub = (id, n) => { try { return JSON.parse(fs.readFileSync(path.join(d.subs, `${id}.${+n}.json`), 'utf8')); } catch { throw new Error("Those subtitles couldn't be loaded. Try another one."); } };
const pathOf = (id) => (list.find((x) => x.id === id) || {}).path || '';
function stop() { if (now) { now.to = 'waiting'; now.ctl.abort(); now.it.state = 'waiting'; } if (d) try { save(); } catch { /* closing anyway */ } }

module.exports = { start, add, all, act, forRef, subsOf, loadSub, pathOf, giveWay, stop, fileName, kindOf };
