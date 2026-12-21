'use strict';
// Learns a show's theme song before its first episode gets there: while that plays, the start of two neighbouring
// episodes is fetched quietly, and what their sound has in common is the theme (see heard.js, which does the comparing).
// Picture and sound can't be fetched apart, so the smallest copies are used; the theme sounds the same in those. Only
// copies the add-on marks as ready are touched, as asking for another could start a download on the viewer's account.
const { spawn } = require('child_process');
const heard = require('./heard');

const SURE = 25;            // seconds in common that settle it early. Shorter ones (a studio's jingle) wait for the rest.
const MOST = 250e6;         // bytes to spend on one episode, at most
const LEAST = 2.2e6;        // bytes a minute below which a file is a sample or a mistake
const SHORT = 200;          // seconds: what's shorter than this is an add-on's "getting ready" clip
const TRIES = 3;

const READY = /⚡|\[[a-z]{2,4}\+\]|\b(cached|instant)\b/i;
const NOT_READY = /⏳|⬇|\bdownload|\buncached\b|\bnot cached\b/i;
const UNIT = { M: 1e6, G: 1e9 };
const sizeIn = (t) => { const m = /(\d+(?:[.,]\d+)?)\s*([MG])i?B\b/i.exec(t || ''); return m ? parseFloat(m[1].replace(',', '.')) * UNIT[m[2].toUpperCase()] : 0; };
// Whether a file name is about another episode than this one. Names that don't say are fine.
function otherEpisode(file, s, e) {
  const m = /\bs(\d{1,2})[ ._-]*e(\d{1,3})/i.exec(file) || /\b(\d{1,2})x(\d{2,3})\b/i.exec(file);
  return !!m && (+m[1] !== s || +m[2] !== e);
}
// (No \p{…} here: the TV's Node has no language data, and a file with one in it can't even be loaded there.)
const plain = (t) => ` ${String(t || '').normalize('NFD').toLowerCase().replace(/['’\u0300-\u036f]/g, '').replace(/[\u0000-\u002f\u003a-\u0060\u007b-\u00bf\u2000-\u2bff\u3000-\u303f\uff00-\uff0f]+/g, ' ').trim()} `;
// The copies worth fetching: files that carry the show's name first, since add-ons sometimes mix in another show's, then
// the smallest. minutes: how long an episode runs.
function smallest(offers, { title, s, e, minutes }) {
  const named = (o) => !!title && plain(o.file || o.text).includes(plain(title));
  const share = Math.min(1, heard.LISTEN / 60 / minutes);
  return offers.map((o) => ({ ...o, size: o.size || sizeIn(o.text) }))
    .filter((o) => o.how === 'play' && !NOT_READY.test(o.name) && (READY.test(o.name) || READY.test(o.text)))
    .filter((o) => o.size >= LEAST * minutes && o.size * share <= MOST && !otherEpisode(o.file || o.text, s, e))
    .sort((a, b) => named(b) - named(a) || a.size - b.size).slice(0, TRIES);
}
// The episodes to listen to: the next ones of the same season, or else the ones before.
function neighbours(eps, id, n) {
  const i = eps.findIndex((x) => x.id === id);
  if (i < 0) return [];
  const same = eps.map((x, k) => ({ x, d: k - i })).filter(({ x, d }) => d && x.s === eps[i].s);
  return same.sort((a, b) => (a.d < 0) - (b.d < 0) || Math.abs(a.d) - Math.abs(b.d)).slice(0, n).map(({ x }) => x);
}

let job = null;

// what: { sid, key, ref, minutes, ffmpeg, addons: [id], episodes(), name(), offers(addon, ref), link(ref), input(target) }
function start(what) {
  stop();
  const j = { ...what, held: true, off: false, procs: new Set(), state: 'working' };
  job = j;
  work(j).then((ok) => { j.state = ok ? 'found' : 'nothing'; }, (e) => { j.state = 'failed'; if (process.env.HOMESTAND_DEBUG) console.error('ahead:', e.message); })
    .finally(() => { for (const p of j.procs) p.kill(); j.off = true; });
}
function stop() {
  if (!job) return;
  job.off = true;
  for (const p of job.procs) p.kill();
  job = null;
}
// The player says every so often whether it has enough in hand to share the connection. Answers how it's going.
function go(sid, ok) {
  const j = job;
  if (!j || j.sid !== sid) return 'gone';
  if (j.held === ok) { j.held = !ok; for (const p of j.procs) if (ok) p.resume(); else p.pause(); }
  return j.state;
}
const turn = async (j) => { while (j.held && !j.off) await new Promise((r) => setTimeout(r, 300)); if (j.off) throw new Error('stopped'); };

async function work(j) {
  const old = heard.others(j.key, j.ref.id);
  if (old.length > 1) return false; // these were compared already, without finding anything
  await turn(j);
  const eps = neighbours(await j.episodes(), j.ref.id, 2 - old.length);
  if (!eps.length) return false;
  j.title = await j.name().catch(() => '');
  const prints = [...old.map((fp) => ({ fp, done: true })), ...eps.map((ep) => ({ ep, fp: [], done: false }))];
  let hit = null;
  const settle = () => {
    if (hit || prints.length < 2) return;
    const [A, B] = prints;
    if (Math.min(A.fp.length, B.fp.length) * heard.STEP < SHORT - 5) return;
    const h = heard.common(A.fp, B.fp)[0];
    if (!h) return;
    const over = (p, at) => p.done || at * heard.STEP < p.fp.length * heard.STEP - 5; // still going on where the sound stops isn't finished
    const all = A.done && B.done;
    if (all || (h.n * heard.STEP >= SURE && over(A, h.a + h.n) && over(B, h.b + h.n))) hit = [{ i: h.a, n: h.n }, { i: h.b, n: h.n }];
  };
  await Promise.all(prints.filter((p) => p.ep).map((p) => listen(j, p, () => { settle(); return !!hit; }).catch((e) => { if (j.off) throw e; p.done = true; })));
  if (j.off) throw new Error('stopped');
  settle();
  // Kept even when nothing matched: the episode playing now is compared with them as it goes.
  heard.learn(j.key, prints.map((p, k) => p.ep && p.fp.length && { id: p.ep.id, fp: p.fp, intro: hit && { s: hit[k].i * heard.STEP, e: (hit[k].i + hit[k].n) * heard.STEP + heard.TAIL } }).filter(Boolean));
  return !!hit;
}

// Fetches one episode's start, from the first copy that works. seen(): called as more is known; true means that's enough.
async function listen(j, p, seen) {
  const ref = { kind: 'episode', id: p.ep.id, show: j.ref.show, s: p.ep.s, e: p.ep.e };
  for (const addon of j.addons) {
    await turn(j);
    const copies = smallest(await j.offers(addon, ref).catch(() => []), { title: j.title, s: p.ep.s, e: p.ep.e, minutes: j.minutes });
    for (const c of copies) {
      await turn(j);
      try {
        const t = await j.link({ ...ref, pick: c.n });
        if (await sound(j, t, p, seen)) return;
      } catch (e) { if (j.off) throw e; }
      p.fp = [];
    }
    if (copies.length) return; // they were there but didn't work: asking everyone else is too much for this
  }
}
async function sound(j, target, p, seen) {
  await turn(j);
  let enough = false;
  const long = () => p.fp.length * heard.STEP >= SHORT - 5; // a fingerprint covers a few seconds less than the sound it's from
  const run = (j.hear || byFfmpeg(j))(target, (fp) => { p.fp = fp; if (!enough && long() && seen()) { enough = true; for (const x of j.procs) x.kill(); } });
  j.procs.add(run);
  if (j.held) run.pause();
  await run.done;
  j.procs.delete(run);
  if (j.off) throw new Error('stopped');
  if (!long()) return false;
  p.done = true;
  return true;
}
// A PC's way of listening to a file: got(fingerprint so far) is called now and then, and once more at the end. The TV has
// its own, which comes with `hear`. Both give { pause, resume, kill, done }.
const byFfmpeg = (j) => (target, got) => {
  const proc = spawn(j.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', ...j.input(target), '-i', target.url, '-map', '0:a:0', '-vn', '-sn', '-t', String(heard.LISTEN), '-ac', '1', '-ar', String(heard.RATE), '-f', 's16le', 'pipe:1'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const chunks = [];
  let bytes = 0, looked = 0, busy = false;
  const seconds = () => bytes / 2 / heard.RATE;
  const look = async () => { const fp = await heard.print(j.ffmpeg, Buffer.concat(chunks)); if (fp) got(fp); };
  proc.stdout.on('data', (d) => {
    chunks.push(d);
    bytes += d.length;
    if (busy || seconds() - looked < 40) return;
    looked = seconds();
    busy = true;
    look().finally(() => { busy = false; });
  });
  return {
    pause: () => proc.stdout.pause(), resume: () => proc.stdout.resume(), // a paused pipe pauses the download
    kill: () => proc.kill('SIGKILL'),
    done: new Promise((ok) => { proc.on('close', ok); proc.on('error', ok); }).then(() => (j.off ? null : look()))
  };
};

module.exports = { start, stop, go, smallest, neighbours, sizeIn };
