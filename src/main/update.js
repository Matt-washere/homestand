'use strict';
// New versions of the Windows app. GitHub says what the latest release is and gives the fingerprint of its installer.
// When it's newer than this one the viewer is offered it; the download is checked against that fingerprint, then the
// installer runs quietly and opens Homestand again. Nothing about this PC is sent: they're ordinary downloads.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const LATEST = 'https://api.github.com/repos/Matt-washere/homestand/releases/latest';
const FILES = 'https://github.com/Matt-washere/homestand/releases/download/';

const ALL = 'https://api.github.com/repos/Matt-washere/homestand/releases?per_page=40';

let from = LATEST;
let list = ALL;
let files = FILES;
let version = '';
let dir = '';
let tell = () => {};
let found = null; // { version, size, sha256, url, notes }
let looked = 0;
let busy = null;

// test: { latest, files }, where only a test build looks instead
function start(o) {
  ({ version, dir, tell } = o);
  from = o.test ? o.test.latest : LATEST;
  files = o.test ? o.test.files : FILES;
  list = o.test ? o.test.all || '' : ALL;
  found = null;
  fs.rm(dir, { recursive: true, force: true }, () => {}); // the last update's, or half of one
}
const parts = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v)); return m && m.slice(1).map(Number); };
function newer(a, b) {
  const p = parts(a);
  const q = parts(b);
  if (!p || !q) return false;
  const i = p.findIndex((n, k) => n !== q[k]);
  return i >= 0 && p[i] > q[i];
}
// Everything a release's page lists.
const said = (j) => String(j.body || '').split(/\r?\n/).filter((l) => /^[-*] /.test(l)).map((l) => l.slice(2).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').trim().slice(0, 500)).filter(Boolean).slice(0, 40);
// What comes with an update to 'to', newest first: every version after 'now', as skipping some brings those too.
const between = (l, now, to) => (Array.isArray(l) ? l : []).filter((j) => j && !j.draft && !j.prerelease && newer(j.tag_name, now) && !newer(j.tag_name, to))
  .sort((a, b) => (newer(a.tag_name, b.tag_name) ? -1 : 1)).map((j) => ({ version: j.tag_name.replace(/^v/, ''), notes: said(j) })).filter((x) => x.notes.length);
// What a release offers this version, or null.
function read(j, now) {
  if (!j || j.draft || j.prerelease || !newer(j.tag_name, now)) return null;
  const a = (Array.isArray(j.assets) ? j.assets : []).find((x) => x && /^Homestand-Setup-[\d.]+\.exe$/.test(x.name));
  const sha = a && /^sha256:([0-9a-f]{64})$/.exec(a.digest || '');
  if (!sha || !(a.size > 1e5 && a.size < 2e9) || !String(a.browser_download_url).startsWith(files)) return null;
  const notes = said(j);
  return { version: j.tag_name.replace(/^v/, ''), size: a.size, sha256: sha[1], url: a.browser_download_url, notes };
}
async function check() {
  const r = await fetch(from, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Homestand' }, signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!r) throw new Error('Couldn’t look for updates. Check the internet connection.');
  if (!r.ok && r.status !== 404) throw new Error('Couldn’t look for updates. Try again later.');
  looked = Date.now();
  const offer = r.ok ? read(await r.json().catch(() => null), version) : null;
  if (offer) {
    const l = list && await fetch(list, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Homestand' }, signal: AbortSignal.timeout(10000) }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    offer.all = between(l, version, offer.version);
    if (!offer.all.length) offer.all = [{ version: offer.version, notes: offer.notes }];
  }
  return found = offer;
}
// For the page: what's new, looking again when that was a while ago.
async function news(again) { return again || Date.now() - looked > 12 * 3600e3 ? check() : found; }

async function fetchIt(want) {
  const file = path.join(dir, `Homestand-Setup-${want.version}.exe`);
  let out;
  const ctl = new AbortController();
  let quiet = setTimeout(() => ctl.abort(), 30000);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    const r = await fetch(want.url, { signal: ctl.signal });
    if (!r.ok) throw new Error('refused');
    const sum = crypto.createHash('sha256');
    out = await fs.promises.open(file, 'w');
    let got = 0;
    let last = 0;
    for await (const d of r.body) {
      clearTimeout(quiet);
      quiet = setTimeout(() => ctl.abort(), 30000);
      got += d.length;
      if (got > want.size) break;
      sum.update(d);
      await out.write(d);
      if (Date.now() - last > 300) { last = Date.now(); tell({ part: got / want.size }); }
    }
    await out.close();
    out = null;
    if (got !== want.size || sum.digest('hex') !== want.sha256) throw new Error('damaged');
    return file;
  } catch (e) {
    ctl.abort();
    if (out) await out.close().catch(() => {});
    await fs.promises.rm(file, { force: true }).catch(() => {});
    found = null;
    looked = 0;
    throw new Error(e.code === 'ENOSPC' ? 'There isn’t enough free space on this PC for the update.' : 'The update couldn’t be downloaded. Nothing has changed; try again later.');
  } finally { clearTimeout(quiet); }
}
let ready = null; // { file, sha256 }
function get() {
  return busy ||= (async () => {
    const want = found || await check();
    if (!want) throw new Error('This is already the newest version.');
    ready = { file: await fetchIt(want), sha256: want.sha256 };
  })().finally(() => { busy = null; });
}
// Runs the installer, which waits for Homestand to close, replaces it and opens it again.
async function install(quit) {
  if (!ready) throw new Error('The update isn’t downloaded yet.');
  const { file, sha256 } = ready;
  const same = await fs.promises.readFile(file).then((b) => crypto.createHash('sha256').update(b).digest('hex') === sha256, () => false);
  if (!same) { ready = null; throw new Error('The update couldn’t be read. Nothing has changed; try again.'); }
  const p = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' });
  await new Promise((ok, no) => { p.once('spawn', ok); p.once('error', () => no(new Error('Windows didn’t let the update start. Nothing has changed.'))); });
  p.unref();
  quit();
}

module.exports = { start, check, news, get, install, read, newer, between };
