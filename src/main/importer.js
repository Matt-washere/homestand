'use strict';
// One-time copy of a Stremio account: library, watched episodes, resume points, likes and add-ons.
// Signing in happens on Stremio's own site with a short code, the way TVs do it, so no password passes
// through here. The key it gives us stays in memory, is only used to read, and is dropped afterwards.
// We don't sign out with it, because it may be the same session as the viewer's browser.
const zlib = require('zlib');
const addons = require('./addons');
const vod = require('./vod');
const store = require('./store');
const { list, str } = addons;

const test = process.env.HOMESTAND_IMPORT_API; // a pretend server, for tests
const LINK = test || 'https://link.stremio.com';
const API = test || 'https://api.strem.io';
const LIKES = test || 'https://likes.stremio.com';
const SKIP = ['tv', 'channel', 'events', 'other'];

let turn = 0; // goes up when an import is started or cancelled, which ends any earlier one
let got = null; // { key, items, addons }

async function ask(url, body) {
  let r;
  try { r = await addons.net(url, { ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) }); }
  catch { throw new Error("Couldn't reach Stremio. Check your connection and try again."); }
  const j = await r.json().catch(() => null);
  if (!j) throw new Error('Stremio sent an answer Homestand couldn’t read. Try again later.');
  return j;
}
async function api(name, body) {
  const j = await ask(`${API}/api/${name}`, body);
  if (j.error || !j.result) throw new Error(`Stremio refused the request${j.error && j.error.message ? `: ${str(j.error.message, 120)}` : '.'}`);
  return j.result;
}

let link = '';
async function start() {
  turn++;
  got = null;
  const { result: r } = await ask(`${LINK}/api/v2/create?type=Create`);
  if (!r || !r.code || !r.link) throw new Error("Stremio didn't give a sign-in code. Try again later.");
  link = /^https:\/\/([\w-]+\.)*(stremio\.com|strem\.io)\//.test(r.link) ? r.link : '';
  return { code: str(r.code, 20), qr: /^(data:image\/|https:\/\/link\.stremio\.com\/)/.test(r.qrcode || '') ? r.qrcode : '' };
}
const signInLink = () => link;

// Waits for the viewer to approve the code, then reads what's there to import.
async function wait(code) {
  const my = turn;
  const until = Date.now() + 10 * 60e3;
  let key = '';
  while (!key) {
    if (Date.now() > until) throw new Error('That code has expired. Start again for a new one.');
    await new Promise((ok) => setTimeout(ok, test ? 200 : 2500));
    if (my !== turn) throw new Error('cancelled');
    const j = await ask(`${LINK}/api/v2/read?type=Read&code=${encodeURIComponent(code)}`).catch(() => ({})); // one missed check doesn't matter
    key = (j.result && j.result.authKey) || '';
  }
  const items = list(await api('datastoreGet', { authKey: key, collection: 'libraryItem', ids: [], all: true }));
  const { addons: theirs } = await api('addonCollectionGet', { type: 'AddonCollectionGet', authKey: key, update: true });
  if (my !== turn) throw new Error('cancelled');
  got = { key, items: items.filter(usable), addons: list(theirs).filter(wanted) };
  return {
    saved: got.items.filter((i) => !i.removed).length, watched: got.items.filter((i) => i.state && (i.state.watched || +i.state.timesWatched > 0 || +i.state.timeOffset > 0)).length,
    addons: got.addons.map((a) => str(a.manifest.name, 80))
  };
}
const usable = (i) => i && typeof i._id === 'string' && i._id && typeof i.type === 'string' && !SKIP.includes(i.type);
// Leave out what's already here, the retired format, and the add-on for files shared by Stremio itself.
function wanted(a) {
  if (!a || !a.manifest || !addons.isWeb(a.transportUrl) || /^https?:\/\/(127\.0\.0\.1|localhost):11470\//.test(a.transportUrl)) return false;
  try { const url = addons.manifestUrl(a.transportUrl); return !addons.all().some((b) => b.url === url); } catch { return false; }
}

// Watched episodes are stored as "{last watched id}:{its position}:{zlib bits}", one bit per episode in order.
// When episodes have been added or removed since, that last id shows how far everything has shifted.
function watchedIds(text, ids) {
  const p = String(text || '').split(':');
  if (p.length < 3) return [];
  let bits;
  try { bits = zlib.inflateSync(Buffer.from(p.pop(), 'base64')); } catch { return []; }
  const length = parseInt(p.pop(), 10);
  const anchor = ids.indexOf(p.join(':'));
  if (anchor < 0 || !(length > 0)) return [];
  const shift = length - anchor - 1;
  return ids.filter((_, i) => { const n = i + shift; return n >= 0 && n < bits.length * 8 && (bits[n >> 3] >> (n & 7)) & 1; });
}

// One library entry -> what Homestand keeps for it.
function convert(item, meta) {
  const id = vod.uid(item.type, item._id);
  const s = item.state || {};
  const at = Date.parse(s.lastWatched) || Date.parse(item._mtime) || Date.now();
  const pos = (+s.timeOffset || 0) / 1000;
  const dur = (+s.duration || 0) / 1000;
  const midway = pos > 20 && dur > 0 && pos / dur <= 0.94;
  const progress = [];
  const title = str(item.name, 200);
  if (item.type === 'movie') {
    const ref = { kind: 'movie', id };
    if (midway) progress.push({ ref, title, pos, dur, ts: at, done: false });
    else if (+s.timesWatched > 0 || +s.flaggedWatched > 0) progress.push({ ref, pos: 1, dur: 1, ts: at, done: true });
  } else if (meta) {
    const eps = vod.episodesOf(meta, item.type);
    const ids = eps.map((e) => vod.split(e.id).id);
    const seen = watchedIds(s.watched, ids);
    const here = midway ? eps.find((e) => vod.split(e.id).id === s.video_id) : null;
    // Spaced a moment apart, in order, so the furthest episode counts as the latest.
    seen.forEach((v, i) => { const key = vod.uid(item.type, v); if (!here || key !== here.id) progress.push({ ref: { kind: 'episode', id: key, show: id }, pos: 1, dur: 1, ts: at - seen.length + i, done: true }); });
    if (here) progress.push({ ref: { kind: 'episode', id: here.id, show: id, s: here.s, e: here.e }, title, sub: `S${here.s} E${here.e}${here.title ? ' · ' + here.title : ''}`, pos, dur, ts: at, done: false });
  }
  return { id, at, saved: !item.removed, progress, hide: !(+s.timeOffset > 0), eps: meta && item.type !== 'movie' ? vod.episodesOf(meta, item.type).filter((e) => !e.soon && !e.tba).length : 0 };
}

async function run({ library, likes, addons: withAddons }, tell) {
  if (!got) throw new Error('Sign in again to import.');
  const my = turn;
  const { key, items } = got;
  const out = { saved: 0, watched: 0, liked: 0, addons: 0, missed: 0 };
  await addons.installStarters().catch(() => {});
  if (withAddons) {
    for (const a of got.addons) { try { addons.adopt(a.transportUrl, a.manifest); out.addons++; } catch { out.missed++; } }
  }
  if (library || likes) {
    const todo = [...items].sort((a, b) => (Date.parse(a._ctime) || 0) - (Date.parse(b._ctime) || 0));
    const done = new Array(todo.length);
    let next = 0;
    let n = 0;
    const worker = async () => {
      while (next < todo.length && my === turn) {
        const i = next++;
        const item = todo[i];
        const id = vod.uid(item.type, item._id);
        const meta = await vod.meta(id).catch(() => null);
        const r = convert(item, meta);
        if (!meta && item.type !== 'movie' && item.state && item.state.watched) out.missed++;
        r.card = vod.card(meta ? { ...meta, id: item._id, type: item.type, poster: meta.poster || item.poster } : { id: item._id, type: item.type, name: item.name, poster: item.poster }, item.type);
        if (likes) {
          const j = await ask(`${LIKES}/api/get_status?authToken=${encodeURIComponent(key)}&mediaId=${encodeURIComponent(item._id)}&mediaType=${encodeURIComponent(item.type)}`).catch(() => ({}));
          r.rate = { liked: 'like', loved: 'love' }[j.status] || '';
        }
        done[i] = r;
        tell({ n: ++n, of: todo.length });
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (my !== turn) throw new Error('cancelled');
    const c = store.merge(done.filter(Boolean), { library, likes });
    Object.assign(out, c);
  }
  got = null;
  if (!store.load().vodMode) store.save({ vodMode: 'addons' });
  return out;
}
function cancel() { turn++; got = null; }

module.exports = { start, signInLink, wait, run, cancel, watchedIds, convert };
