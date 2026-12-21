'use strict';
// Finds an episode's intro by its sound, the way Plex and Jellyfin do: the theme song is the stretch of audio that
// episodes of one show share. While the start of an episode plays, ffmpeg hands over a small mono copy of its sound,
// Chromaprint turns it into a fingerprint (about 8 numbers a second), and two episodes' fingerprints are lined up
// to find what they have in common. Once that's known for a show and release, the theme is recognised within a few
// seconds of starting in every later episode, at the right time for that very file.
const fs = require('fs');
const { spawn } = require('child_process');

const RATE = 11025;                 // samples a second handed over by ffmpeg: what Chromaprint works at anyway
const STEP = 4096 / 3 / RATE;       // seconds between fingerprint numbers (Chromaprint's default algorithm)
const LISTEN = 720;                 // only the first 12 minutes: intros come early
const MIN = 15, MAX = 150;          // an intro is longer than a logo and shorter than a scene
const BITS = 6;                     // how many of 32 bits two matching moments may differ by
const GAP = Math.round(3.5 / STEP); // a short break in a match (a quiet beat) doesn't end it
const TAIL = 0.6;                   // each number describes a little over a second of sound, so a match stops that much before the theme does

const bitsSet = (n) => { n -= (n >>> 1) & 0x55555555; n = (n & 0x33333333) + ((n >>> 2) & 0x33333333); return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

// Stretches the two fingerprints share: [{ a, b, n, good }] in fingerprint steps (a: where in A, b: where in B, n: how long,
// good: how many moments in it agree), best first. Candidate alignments come from moments that match exactly, then each
// is checked point by point. Music repeats itself, so a theme shifted by a bar can match for a while too; the true
// alignment is the one where nearly every moment agrees, so that's what decides.
function common(A, B, min = MIN, max = MAX) {
  const at = new Map();
  B.forEach((v, j) => { const l = at.get(v); if (l) { if (l.length < 8) l.push(j); } else at.set(v, [j]); });
  const votes = new Map();
  A.forEach((v, i) => { for (const j of at.get(v) || []) votes.set(j - i, (votes.get(j - i) || 0) + 1); });
  const shifts = [...votes].filter(([, n]) => n >= 4).sort((x, y) => y[1] - x[1]).slice(0, 12).map(([d]) => d);
  const out = [];
  for (const d of shifts) {
    let run = null;
    let miss = 0;
    const close = () => { if (run && run.n * STEP >= min && run.n * STEP <= max) out.push(run); run = null; };
    for (let i = Math.max(0, -d); i < A.length && i + d < B.length; i++) {
      if (bitsSet(A[i] ^ B[i + d]) <= BITS) {
        if (!run) run = { a: i, b: i + d, n: 1, good: 1 }; else { run.n = i - run.a + 1; run.good++; }
        miss = 0;
      } else if (run && ++miss > GAP) close();
    }
    close();
  }
  // One stretch of A lines up with B in one way only: where alignments overlap in A, the better one stands.
  out.sort((x, y) => y.good - x.good);
  const overlap = (x, y) => Math.min(x.a + x.n, y.a + y.n) - Math.max(x.a, y.a);
  return out.filter((r, k) => !out.slice(0, k).some((q) => overlap(q, r) > r.n / 2));
}

// Raw 16-bit mono sound -> fingerprint numbers, by ffmpeg's own Chromaprint.
function print(ffmpeg, pcm) {
  return new Promise((ok) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-f', 'chromaprint', '-fp_format', 'raw', 'pipe:1'], { windowsHide: true });
    const parts = [];
    p.stdout.on('data', (d) => parts.push(d));
    p.on('error', () => ok(null));
    p.on('close', () => { const b = Buffer.concat(parts); ok(b.length >= 4 ? Array.from({ length: b.length >> 2 }, (_, i) => b.readUInt32LE(i * 4)) : null); });
    p.stdin.on('error', () => {});
    p.stdin.end(pcm);
  });
}

// ---- what's been heard, kept between runs ----
// key ('tt123|release') -> { eps: [{ id, from, fp (base64), intro: { s, e } | null, at }] }, a few episodes each
let book = null;
let where = '';
const load = () => { if (!book) { try { book = JSON.parse(fs.readFileSync(where, 'utf8')); } catch { book = {}; } } return book; };
// What's been heard of a show in any release, this one first: the theme sounds the same in all of them, and it's always
// looked for in the copy that's playing, so it needn't be learned again for another.
function heardOf(key) {
  const b = load();
  const show = key.split('|')[0];
  const same = show ? Object.keys(b).filter((k) => k !== key && k.startsWith(show + '|')) : [];
  return [key, ...same].flatMap((k) => (b[k] ? b[k].eps : []));
}
let saveT;
const keep = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(where + '.tmp', JSON.stringify(book)); fs.renameSync(where + '.tmp', where); } catch { /* next time */ } }, 1500); };
const pack = (fp) => Buffer.from(Uint32Array.from(fp).buffer).toString('base64');
const unpack = (s) => { const b = Buffer.from(s, 'base64'); return Array.from({ length: b.length >> 2 }, (_, i) => b.readUInt32LE(i * 4)); };

// ---- listening to one episode ----
// Each run of ffmpeg starts from wherever playback starts, so what's heard comes in pieces: [{ from, chunks, bytes }].
let cur = null; // { sid, key, id, pieces, tell, ffmpeg, found, busy, last }

function start({ sid, key, id, tell, ffmpeg }) {
  cur = { sid, key, id, pieces: [], tell, ffmpeg, found: null, busy: false, last: 0 };
  // Something already known for this show can be passed on straight away for the parts already heard before.
  const ep = (load()[key] || { eps: [] }).eps.find((e) => e.id === id && e.intro);
  if (ep) { cur.found = ep.intro; tell(ep.intro); }
}
function stop() { if (cur) settle(cur, true); cur = null; }

// A new run of ffmpeg from this many seconds in: a sink for its sound, or null when there's nothing more to hear.
function tap(sid, from) {
  const c = cur;
  if (!c || c.sid !== sid || from >= LISTEN - 30) return null;
  const piece = { from, chunks: [], bytes: 0 };
  c.pieces.push(piece);
  return {
    seconds: LISTEN - from,
    write(d) { if (piece.bytes >= (LISTEN - from) * RATE * 2) return; piece.chunks.push(d); piece.bytes += d.length; if (piece.bytes / 2 / RATE - c.last >= 4) { c.last = piece.bytes / 2 / RATE; think(c, piece); } },
    end() { think(c, piece); }
  };
}

// The TV's player works out the fingerprint itself: piece is { from, fp }, and gets longer each time.
function hand(sid, piece) {
  const c = cur;
  if (!c || c.sid !== sid) return;
  if (!c.pieces.includes(piece)) c.pieces.push(piece);
  if (piece.fp.length * STEP > 8) recognise(c, piece);
}

// Every few seconds of new sound: fingerprint what's been heard so far in this piece and look for the theme.
async function think(c, piece) {
  if (c.busy || cur !== c || piece.bytes < RATE * 2 * 10) return;
  c.busy = true;
  try {
    const fp = await print(c.ffmpeg, Buffer.concat(piece.chunks));
    if (!fp || cur !== c) return;
    piece.fp = fp;
    recognise(c, piece);
  } finally { c.busy = false; }
}

// The theme, from episodes where it's already been found: a few seconds of it is enough to know where it is here.
function recognise(c, piece) {
  if (c.found) return;
  const eps = heardOf(c.key).filter((e) => e.fp);
  for (const e of eps.filter((x) => x.intro)) {
    const B = unpack(e.fp);
    const i0 = Math.max(0, Math.floor((e.intro.s - e.from) / STEP)), i1 = Math.min(B.length, Math.ceil((e.intro.e - e.from) / STEP));
    if (i1 - i0 < MIN / STEP) continue;
    const hit = common(piece.fp, B.slice(i0, i1), 5, MAX)[0];
    if (!hit || hit.b * STEP > 4) continue; // it has to be the start of their theme, not somewhere in the middle
    const off = piece.from + hit.a * STEP - (e.from + (i0 + hit.b) * STEP);
    found(c, { s: Math.max(0, e.intro.s + off), e: e.intro.e + off });
    return;
  }
  // Not found that way: compare with earlier episodes whole. Only a finished match counts, so the end is right too.
  for (const e of eps) {
    if (e.id === c.id || e.id === c.id + AHEAD) continue; // another copy of this very episode has everything in common with it
    const B = unpack(e.fp);
    const hit = common(piece.fp, B)[0];
    if (!hit || (hit.a + hit.n) * STEP > piece.fp.length * STEP - 5) continue;
    const here = { s: piece.from + hit.a * STEP, e: piece.from + (hit.a + hit.n) * STEP + TAIL };
    e.intro = e.intro || { s: e.from + hit.b * STEP, e: e.from + (hit.b + hit.n) * STEP + TAIL };
    keep();
    found(c, here);
    return;
  }
}
function found(c, intro) {
  c.found = { s: Math.round(intro.s * 10) / 10, e: Math.round(intro.e * 10) / 10 };
  c.tell(c.found);
  settle(c, false);
}

// Keeps this episode's fingerprint (the longest piece heard from near the start) for the episodes after it.
function settle(c, last) {
  const best = c.pieces.filter((p) => p.fp && p.from < 120).sort((x, y) => y.fp.length - x.fp.length)[0];
  if (!best || (last && best.fp.length * STEP < 60)) return;
  const b = load();
  const entry = b[c.key] || { eps: [] };
  const was = entry.eps.find((e) => e.id === c.id);
  const ep = { id: c.id, from: best.from, fp: pack(best.fp), intro: c.found || (was && was.intro) || null, at: Date.now() };
  if (was && was.fp && unpack(was.fp).length > best.fp.length && !c.found) return; // heard more of it last time
  entry.eps = [ep, ...entry.eps.filter((e) => e.id !== c.id)].slice(0, 4);
  b[c.key] = entry;
  // Only the shows watched most recently are kept.
  const keys = Object.keys(b).sort((x, y) => Math.max(...b[y].eps.map((e) => e.at)) - Math.max(...b[x].eps.map((e) => e.at)));
  for (const k of keys.slice(60)) delete b[k];
  keep();
}

// ---- episodes listened to ahead of time (ahead.js) ----
// Kept apart from the same episode when it's really watched, since another copy of it can be timed differently.
const AHEAD = '|ahead';
const theme = (key) => heardOf(key).some((e) => e.intro);
// The fingerprints of a show's other episodes, whole enough to compare with.
const others = (key, id) => heardOf(key).filter((e) => e.id !== id && e.id !== id + AHEAD && e.fp && e.from < 5).map((e) => unpack(e.fp)).filter((fp) => fp.length * STEP > 200);
// list: [{ id, fp, intro }]. The episode being watched is looked at again right away.
function learn(key, list) {
  const b = load();
  const entry = b[key] || { eps: [] };
  const fresh = list.map((x) => ({ id: x.id + AHEAD, from: 0, fp: pack(x.fp), intro: x.intro || null, at: Date.now() }));
  if (!fresh.length) return;
  entry.eps = [...fresh, ...entry.eps.filter((e) => !fresh.some((x) => x.id === e.id))].slice(0, 4);
  b[key] = entry;
  keep();
  if (cur && cur.key === key) for (const p of cur.pieces) if (p.fp) recognise(cur, p);
}

// The intro already found for this episode, if any: for the player when it asks.
const known = (sid) => (cur && cur.sid === sid ? cur.found : null);

module.exports = { setFile: (f) => { where = f; book = null; }, start, stop, tap, hand, known, theme, others, learn, common, print, STEP, RATE, LISTEN, TAIL };
