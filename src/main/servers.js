'use strict';
// The viewer's own media servers: Jellyfin and Plex. Each one acts as an add-on (addons.js): it has rows to browse, can be
// searched, and is a source for any title it holds. Files are played as they are; the server never has to convert.
// settings.servers: [{ id, type, name, user, token, device, url }], and for Plex { machine, account, conns } in place of url.
// Sign-in keys go in a header, never in an address, and like the addresses they never reach the window.
const crypto = require('crypto');
const { app } = require('electron');
const store = require('./store');

const PLEX = process.env.HOMESTAND_PLEX_API || 'https://plex.tv/api/v2'; // another address only for testing against a pretend one
const list = (v) => (Array.isArray(v) ? v : []);
const str = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : '');
const version = () => { try { return app.getVersion(); } catch { return '1'; } };
const TV = process.platform === 'android' || !!process.env.HOMESTAND_SLIM;
const all = () => list(store.load().servers);
const one = (id) => { const s = all().find((x) => x.id === id); if (!s) throw new Error('That server has been removed.'); return s; };
const put = (id, patch) => store.save({ servers: all().map((s) => (s.id === id ? { ...s, ...patch } : s)) });

const headers = (s) => (s.type === 'plex'
  ? { 'X-Plex-Client-Identifier': s.device, 'X-Plex-Product': 'Homestand', 'X-Plex-Version': version(), 'X-Plex-Platform': TV ? 'Android' : 'Windows', 'X-Plex-Device-Name': TV ? 'Homestand on TV' : 'Homestand on PC', ...(s.token ? { 'X-Plex-Token': s.token } : {}) }
  : { Authorization: `MediaBrowser Client="Homestand", Device="${TV ? 'TV' : 'PC'}", DeviceId="${s.device}", Version="${version()}"${s.token ? `, Token="${s.token}"` : ''}` });

async function ask(url, s, { method = 'GET', body, wait = 20000 } = {}) {
  let r;
  try { r = await require('./addons').net(url, { method, headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers(s) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(wait) }); }
  catch (e) { throw Object.assign(new Error(/abort|timeout/i.test(e.name + e.message) ? `${s.name} took too long to answer.` : `Couldn’t reach ${s.name}. Check that it’s on.`), { away: true }); }
  if (r.status === 401) throw Object.assign(new Error(s.token ? `${s.name} signed this device out. Remove it in Settings and connect again.` : 'That name or password isn’t right.'), { status: 401 });
  if (!r.ok) throw Object.assign(new Error(`${s.name} answered with error ${r.status}.`), { status: r.status });
  return r.status === 204 ? null : r.json().catch(() => null);
}

// ---- where a server is ----
// A Plex server can be at several addresses: at home, from outside, or by way of Plex. The nearest that answers, and says
// it's the right one, is used until it stops answering. A key is never sent to one that hasn't said so.
const at = new Map(); // id -> { p, at }
async function reach(s) {
  const near = (c) => (c.relay ? 3 : c.local ? (/^https/.test(c.uri) ? 0 : 1) : 2);
  const tryAll = async (conns) => {
    const got = await Promise.all(conns.map(async (c) => {
      const r = await ask(c.uri + '/identity', { ...s, token: '' }, { wait: 5000 }).catch(() => null);
      return r && r.MediaContainer && r.MediaContainer.machineIdentifier === s.machine ? c : null;
    }));
    return got.filter(Boolean).sort((a, b) => near(a) - near(b))[0];
  };
  let c = await tryAll(list(s.conns));
  if (!c) {
    const now = (await resources(s.account, s.device)).find((x) => x.machine === s.machine); // it may have moved
    if (now) { put(s.id, { conns: now.conns, token: now.token }); c = await tryAll(now.conns); }
  }
  if (!c) throw Object.assign(new Error(`Couldn’t reach ${s.name}. Check that it’s on.`), { away: true });
  return c.uri;
}
function base(s) {
  if (s.type !== 'plex') return Promise.resolve(s.url);
  const have = at.get(s.id);
  if (have && Date.now() - have.at < 10 * 60e3) return have.p;
  const p = reach(s);
  at.set(s.id, { p, at: Date.now() });
  p.catch(() => at.delete(s.id));
  return p;
}
async function get(id, path) {
  const s = one(id);
  try { return await ask((await base(s)) + path, one(id)); } catch (e) {
    if (!e.away || s.type !== 'plex' || !at.delete(id)) throw e;
    return ask((await base(s)) + path, one(id)); // it was somewhere else a moment ago
  }
}

// ---- what's on it ----
// Neither can be asked for a title by its IMDb number, so the whole list is read once, and again after a while.
const FRESH = 10 * 60e3;
const PAGE = 1000;
const lists = new Map(); // id -> { p, at }
const own = (sid, key) => `srv${sid}:${key}`; // titles the server couldn't put an IMDb number to
const SEC = 1e7; // Jellyfin counts in ten-millionths of a second
const imdbOf = (v) => (/tt\d{5,}/.exec(String(v || '')) || [''])[0];
const poster = (imdb) => (imdb ? `https://images.metahub.space/poster/medium/${imdb}/img` : '');
async function readJellyfin(s) {
  const out = [];
  for (let from = 0; from < 40 * PAGE; from += PAGE) {
    const r = await get(s.id, `/Items?userId=${encodeURIComponent(s.userId)}&recursive=true&includeItemTypes=Movie,Series&fields=ProviderIds,DateCreated,Genres&enableUserData=false&sortBy=DateCreated&sortOrder=Descending&startIndex=${from}&limit=${PAGE}`);
    const l = list(r && r.Items);
    for (const i of l) {
      const imdb = imdbOf((i.ProviderIds || {}).Imdb);
      out.push({ key: i.Id, type: i.Type === 'Series' ? 'series' : 'movie', imdb, name: str(i.Name, 200), year: i.ProductionYear || '', rating: i.CommunityRating || 0, genres: list(i.Genres), poster: poster(imdb) || (i.ImageTags && i.ImageTags.Primary ? `${s.url}/Items/${i.Id}/Images/Primary?maxWidth=400` : ''), added: Date.parse(i.DateCreated) || 0 });
    }
    if (l.length < PAGE) break;
  }
  return out;
}
async function readPlex(s) {
  const out = [];
  const secs = list(((await get(s.id, '/library/sections')) || {}).MediaContainer?.Directory).filter((d) => d.type === 'movie' || d.type === 'show');
  for (const d of secs) {
    for (let from = 0; from < 40 * PAGE; from += PAGE) {
      const r = await get(s.id, `/library/sections/${encodeURIComponent(d.key)}/all?type=${d.type === 'movie' ? 1 : 2}&includeGuids=1&X-Plex-Container-Start=${from}&X-Plex-Container-Size=${PAGE}`);
      const l = list(r && r.MediaContainer && r.MediaContainer.Metadata);
      for (const i of l) {
        const imdb = imdbOf((list(i.Guid).find((g) => /^imdb:/.test(g.id)) || {}).id || (/imdb/.test(i.guid || '') ? i.guid : ''));
        out.push({ key: String(i.ratingKey), type: d.type === 'movie' ? 'movie' : 'series', imdb, name: str(i.title, 200), year: i.year || '', rating: +i.audienceRating || +i.rating || 0, genres: list(i.Genre).map((g) => str(g.tag, 40)), poster: poster(imdb), added: (i.addedAt || 0) * 1000 });
      }
      if (l.length < PAGE) break;
    }
  }
  return out;
}
async function read(s) {
  const l = (await (s.type === 'plex' ? readPlex : readJellyfin)(s)).filter((i) => i.key && i.name).sort((a, b) => b.added - a.added);
  const by = new Map();
  for (const i of l) { i.id = i.imdb || own(s.id, i.key); const k = i.type + i.id; if (by.has(k)) by.get(k).push(i); else by.set(k, [i]); }
  return { l, by };
}
function library(id) {
  const have = lists.get(id);
  if (have && Date.now() - have.at < FRESH) return have.p;
  const p = read(one(id));
  // While it's read again the last one will do, unless there isn't one.
  const now = { p, at: Date.now() };
  if (have) { now.p = have.p; p.then(() => { now.p = p; }, () => { now.at = 0; }); } else p.catch(() => { if (lists.get(id) === now) lists.delete(id); });
  lists.set(id, now);
  return now.p;
}
const held = async (sid, type, id) => (await library(sid)).by.get(type + id) || []; // more than one when it's in two libraries

// ---- answers in the shape add-ons give ----
const meta = (i) => ({ id: i.id, type: i.type, name: i.name, poster: i.poster, releaseInfo: String(i.year), imdbRating: i.rating || undefined, genres: i.genres });
async function catalog(sid, type, { skip = 0, search } = {}) {
  let l = (await library(sid)).l.filter((i) => i.type === type);
  const seen = new Set();
  l = l.filter((i) => !seen.has(i.id) && seen.add(i.id));
  if (search) {
    const plain = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9\u0080-\uffff]+/g, ' ').trim();
    const q = plain(String(search)).split(' ').filter(Boolean);
    return { metas: q.length ? l.filter((i) => { const n = ' ' + plain(i.name); return q.every((w) => n.includes(' ' + w)); }).slice(0, 60).map(meta) : [] };
  }
  return { metas: l.slice(+skip || 0, (+skip || 0) + 100).map(meta) };
}
const jfEpisodes = async (s, key, more = '') => list(((await get(s.id, `/Shows/${key}/Episodes?userId=${encodeURIComponent(s.userId)}&isMissing=false&enableUserData=false${more}`)) || {}).Items);
const leaves = async (s, key) => list(((await get(s.id, `/library/metadata/${key}/allLeaves`)) || {}).MediaContainer?.Metadata);
// Details, for titles no add-on knows about.
async function details(sid, type, id) {
  const s = one(sid);
  const [i] = await held(sid, type, id);
  if (!i) return { meta: null };
  if (s.type === 'plex') {
    const m = list((await get(sid, `/library/metadata/${i.key}`)).MediaContainer?.Metadata)[0] || {};
    const eps = type === 'series' ? await leaves(s, i.key) : [];
    return { meta: { ...meta(i), description: str(m.summary, 3000), runtime: m.duration ? `${Math.round(m.duration / 60000)} min` : '', cast: list(m.Role).map((r) => r.tag), director: list(m.Director).map((r) => r.tag),
      ...(type === 'series' ? { videos: eps.filter((e) => e.index >= 0).map((e) => ({ id: `${id}:${e.parentIndex ?? 1}:${e.index}`, season: e.parentIndex ?? 1, episode: e.index, name: e.title, overview: e.summary, released: e.originallyAvailableAt })) } : {}) } };
  }
  const m = (await get(sid, `/Items/${i.key}?userId=${encodeURIComponent(s.userId)}`)) || {};
  const eps = type === 'series' ? await jfEpisodes(s, i.key, '&fields=Overview') : [];
  return { meta: { ...meta(i), description: str(m.Overview, 3000), runtime: m.RunTimeTicks ? `${Math.round(m.RunTimeTicks / SEC / 60)} min` : '', cast: list(m.People).filter((p) => p.Type === 'Actor').map((p) => p.Name), director: list(m.People).filter((p) => p.Type === 'Director').map((p) => p.Name), status: str(m.Status, 40),
    background: list(m.BackdropImageTags).length ? `${s.url}/Items/${i.key}/Images/Backdrop?maxWidth=1600` : '',
    ...(type === 'series' ? { videos: eps.filter((e) => e.IndexNumber >= 0).map((e) => ({ id: `${id}:${e.ParentIndexNumber ?? 1}:${e.IndexNumber}`, season: e.ParentIndexNumber ?? 1, episode: e.IndexNumber, name: e.Name, overview: e.Overview, released: e.PremiereDate, thumbnail: e.ImageTags && e.ImageTags.Primary ? `${s.url}/Items/${e.Id}/Images/Primary?maxWidth=500` : '' })) } : {}) } };
}

const size = (n) => (n > 0 ? (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.round(n / 1e6) + ' MB') : '');
const sharp = (w, h) => (w >= 3200 || h >= 1800 ? '2160p' : w >= 2300 || h >= 1300 ? '1440p' : w >= 1700 || h >= 900 ? '1080p' : w >= 1100 || h >= 650 ? '720p' : h ? `${h}p` : '');
const fileOf = (p) => str(String(p || '').split(/[\\/]/).pop(), 300);
const stream = (s, { url, name, file, bytes, w, h, facts, subs }) => ({
  name: [s.name, sharp(w, h)].filter(Boolean).join('\n'), description: [file || name, [size(bytes), ...facts].filter(Boolean).join(' · ')].filter(Boolean).join('\n'), url, subtitles: subs,
  behaviorHints: { filename: file, videoSize: bytes || undefined, bingeGroup: `${s.type}-${s.id}-${sharp(w, h)}`, proxyHeaders: { request: headers(s) } }
});
async function streams(sid, type, id) {
  let s = one(sid);
  const parts = /^(.*):(\d+):(\d+)$/.exec(id);
  const show = type !== 'movie' && parts;
  const got = await held(sid, show ? 'series' : 'movie', show ? parts[1] : id);
  const out = [];
  for (const i of got) {
    let items;
    if (s.type === 'plex') {
      items = show ? (await leaves(s, i.key)).filter((e) => (e.parentIndex ?? 1) === +parts[2] && e.index === +parts[3]) : [{ ratingKey: i.key }];
      for (const { ratingKey } of items) {
        const m = list(((await get(sid, `/library/metadata/${ratingKey}`)) || {}).MediaContainer?.Metadata)[0]; // with its subtitles
        const root = await base(s);
        s = one(sid); // finding it may have brought a new key
        for (const v of list(m && m.Media)) for (const p of list(v.Part).filter((x) => x.key).slice(0, 1)) {
          const st = list(p.Stream);
          const pic = st.find((x) => x.streamType === 1) || {};
          out.push(stream(s, { url: root + p.key, name: m.title, file: fileOf(p.file), bytes: +p.size, w: +v.width, h: +v.height, facts: [pic.DOVIPresent ? 'Dolby Vision' : /smpte2084|arib-std-b67/.test(pic.colorTrc || '') ? 'HDR' : '', str(v.videoCodec, 20).toUpperCase(), str(v.audioCodec, 20).toUpperCase()],
            subs: st.filter((x) => x.streamType === 3 && x.key && /^(srt|subrip|vtt|webvtt)$/i.test(x.codec || '')).map((x) => ({ url: root + x.key, lang: str(x.languageCode || x.language, 20), title: str(x.displayTitle, 100), headers: headers(s) })) }));
        }
      }
      continue;
    }
    // An episode's file can hold two: then its number is the first, and IndexNumberEnd the last.
    items = show ? (await jfEpisodes(s, i.key, `&season=${+parts[2]}&fields=MediaSources`)).filter((e) => (e.ParentIndexNumber ?? 1) === +parts[2] && +parts[3] >= e.IndexNumber && +parts[3] <= (e.IndexNumberEnd || e.IndexNumber)) : [await get(sid, `/Items/${i.key}?userId=${encodeURIComponent(s.userId)}`)];
    for (const m of items) for (const v of list(m && m.MediaSources)) {
      if (v.VideoType && v.VideoType !== 'VideoFile') continue; // a disc's folder isn't one file
      const st = list(v.MediaStreams);
      const pic = st.find((x) => x.Type === 'Video') || {};
      const snd = st.find((x) => x.Type === 'Audio') || {};
      out.push(stream(s, { url: `${s.url}/Videos/${m.Id}/stream?static=true&mediaSourceId=${encodeURIComponent(v.Id)}`, name: v.Name, file: fileOf(v.Path) || (v.Name ? `${v.Name}.${str(v.Container, 10).split(',')[0]}` : ''), bytes: v.Size, w: pic.Width, h: pic.Height,
        facts: [/dovi/i.test(pic.VideoRangeType || '') ? 'Dolby Vision' : pic.VideoRange === 'HDR' ? 'HDR' : '', str(pic.Codec, 20).toUpperCase(), str(snd.Codec, 20).toUpperCase()],
        subs: st.filter((x) => x.Type === 'Subtitle' && x.IsExternal && x.IsTextSubtitleStream).map((x) => ({ url: `${s.url}/Videos/${m.Id}/${encodeURIComponent(v.Id)}/Subtitles/${x.Index}/Stream.vtt`, lang: str(x.Language, 20), title: str(x.DisplayTitle, 100), headers: headers(s) })) }));
    }
  }
  return { streams: out };
}

// As add-ons, for addons.js.
const asAddons = () => all().map((s) => ({ id: s.id, url: 'server:' + s.id, server: true, manifest: {
  id: 'server.' + s.type, name: s.name, types: ['movie', 'series'], resources: ['catalog', { name: 'meta', idPrefixes: ['tt', `srv${s.id}:`] }, { name: 'stream', idPrefixes: ['tt', `srv${s.id}:`] }],
  catalogs: ['movie', 'series'].map((type) => ({ type, id: 'all', name: s.name, extra: [{ name: 'skip' }, { name: 'search' }] })) } }));
const answer = (id, resource, type, what, extra) => (resource === 'catalog' ? catalog(id, type, extra || {}) : resource === 'meta' ? details(id, type, what) : streams(id, type, what));

// ---- connecting ----
let turn = 0; // goes up when signing in starts or is called off, which ends any earlier one
let going = null;
const newDevice = () => crypto.randomBytes(12).toString('hex');
function address(text) {
  let t = String(text || '').trim();
  if (!t) throw new Error('Type the server’s address first.');
  const bare = !/^https?:\/\//i.test(t);
  if (bare) t = 'http://' + t;
  let u;
  try { u = new URL(t); } catch { throw new Error('That doesn’t look like an address. It should be like 192.168.1.20:8096.'); }
  if (!/^https?:$/.test(u.protocol) || !u.hostname) throw new Error('That doesn’t look like an address. It should be like 192.168.1.20:8096.');
  const path = u.pathname.replace(/\/web(\/.*)?$/i, '').replace(/\/+$/, '');
  const at0 = `${u.protocol}//${u.host}${path}`;
  // Typed without http:// or a port, it could be at Jellyfin's usual port or behind https.
  return bare && !u.port ? [`http://${u.hostname}:8096${path}`, `https://${u.host}${path}`, at0] : bare ? [at0, `https://${u.host}${path}`] : [at0];
}
async function look(text) {
  const tries = address(text);
  const name = new URL(tries[0]).hostname;
  let why = null;
  const got = await Promise.all(tries.map((url) => ask(url + '/System/Info/Public', { type: 'jellyfin', name, device: 'x' }, { wait: 8000 }).then((r) => ({ url, r }), (e) => { why = why || e; return null; })));
  const hit = got.find((g) => g && g.r && g.r.Id && /jellyfin/i.test(g.r.ProductName || ''));
  if (!hit) throw new Error(got.some(Boolean) ? 'Something answered there, but it isn’t a Jellyfin server.' : why.away ? `Couldn’t reach a server at ${name}. Check the address, and that this ${TV ? 'TV' : 'PC'} is on the same network.` : why.message);
  return { url: hit.url, name: str(hit.r.ServerName, 60) || 'Jellyfin', machine: hit.r.Id };
}
function keepOne(s) {
  const same = all().find((x) => x.type === s.type && x.machine === s.machine);
  const id = same ? same.id : crypto.randomBytes(4).toString('hex');
  store.save({ servers: [...all().filter((x) => x !== same), { ...s, id }] });
  lists.delete(id);
  at.delete(id);
  return s.name;
}
const signedIn = (s, r) => { if (!r || !r.AccessToken || !r.User) throw new Error(`${s.name} didn’t accept that.`); return keepOne({ type: 'jellyfin', name: s.name, machine: s.machine, url: s.url, device: s.device, token: r.AccessToken, userId: r.User.Id, user: str(r.User.Name, 60) }); };

// A code to approve somewhere already signed in: in Jellyfin's own settings, or at plex.tv/link. { code, url } or { password: true }.
async function start({ type, address: text }) {
  const my = ++turn;
  if (type === 'plex') {
    const s = { type: 'plex', name: 'Plex', device: newDevice() };
    const r = await ask(PLEX + '/pins', s, { method: 'POST' });
    if (my !== turn) throw new Error('cancelled');
    going = { my, s, id: r.id, until: Date.now() + Math.min(1800, r.expiresIn || 900) * 1000 };
    return { code: r.code, url: 'plex.tv/link' };
  }
  const s = { type: 'jellyfin', ...(await look(text)), device: newDevice() };
  const quick = await ask(s.url + '/QuickConnect/Enabled', s).catch(() => false);
  const r = quick ? await ask(s.url + '/QuickConnect/Initiate', s, { method: 'POST' }).catch(() => null) : null;
  if (my !== turn) throw new Error('cancelled');
  going = { my, s, secret: r && r.Secret, until: Date.now() + 10 * 60e3 };
  return r && r.Code ? { code: r.Code, name: s.name, password: true } : { name: s.name, password: true };
}
const EVERY = +process.env.HOMESTAND_SERVER_EVERY || 3000;
async function wait() {
  const g = going;
  while (g && g.my === turn && Date.now() < g.until) {
    await new Promise((ok) => setTimeout(ok, EVERY));
    if (g.my !== turn) break;
    if (g.s.type === 'plex') {
      const r = await ask(`${PLEX}/pins/${g.id}`, g.s).catch((e) => { if (e.status === 404) throw new Error('The code ran out. Try again.'); return null; });
      if (!r || !r.authToken || g.my !== turn) continue;
      const found = await resources(r.authToken, g.s.device);
      if (g.my !== turn) break;
      turn++;
      if (!found.length) throw new Error('You’re signed in, but there’s no Plex server on that account.');
      return found.map((x) => keepOne({ type: 'plex', ...x, account: r.authToken, device: g.s.device }));
    }
    const r = await ask(`${g.s.url}/QuickConnect/Connect?secret=${encodeURIComponent(g.secret)}`, g.s).catch((e) => { if (e.status === 404) throw new Error('The code ran out. Try again.'); return null; });
    if (!r || !r.Authenticated || g.my !== turn) continue;
    const u = await ask(g.s.url + '/Users/AuthenticateWithQuickConnect', g.s, { method: 'POST', body: { Secret: g.secret } });
    if (g.my !== turn) break;
    turn++;
    return [signedIn(g.s, u)];
  }
  if (g && g.my === turn) { turn++; throw new Error('The code ran out. Try again.'); }
  throw new Error('cancelled');
}
// The password goes to their own server once, and isn't kept.
async function password({ user, pass }) {
  const g = going;
  if (!g || g.my !== turn || g.s.type !== 'jellyfin') throw new Error('Type the server’s address again.');
  const u = await ask(g.s.url + '/Users/AuthenticateByName', g.s, { method: 'POST', body: { Username: String(user || ''), Pw: String(pass || '') } });
  if (g.my !== turn) throw new Error('cancelled');
  turn++;
  return [signedIn(g.s, u)];
}
function cancel() { turn++; going = null; }
async function resources(token, device) {
  const r = await ask(PLEX + '/resources?includeHttps=1&includeRelay=1&includeIPv6=1', { type: 'plex', name: 'Plex', device, token });
  return list(r).filter((x) => x && String(x.provides || '').split(',').includes('server') && x.accessToken && x.clientIdentifier).map((x) => ({
    name: str(x.name, 60) || 'Plex', machine: x.clientIdentifier, token: x.accessToken, user: x.owned === false ? str(x.sourceTitle, 60) : '',
    conns: list(x.connections).flatMap((c) => [{ uri: c.uri, local: !!c.local, relay: !!c.relay }, ...(c.local && c.address && !String(c.address).includes(':') ? [{ uri: `http://${c.address}:${c.port}`, local: true, relay: false }] : [])]).filter((c, i, l) => /^https?:\/\//.test(c.uri || '') && l.findIndex((y) => y.uri === c.uri) === i)
  }));
}
function remove(id) {
  const s = all().find((x) => x.id === id);
  if (!s) return;
  if (s.type === 'jellyfin') ask(s.url + '/Sessions/Logout', s, { method: 'POST' }).catch(() => {});
  store.save({ servers: all().filter((x) => x.id !== id) });
  lists.delete(id);
  at.delete(id);
}
const publicList = () => all().map(({ id, type, name, user }) => ({ id, type, name, user }));

module.exports = { all, asAddons, answer, start, wait, password, cancel, remove, publicList, look };
