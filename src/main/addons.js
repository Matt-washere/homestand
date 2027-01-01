'use strict';
// Speaks an openly documented add-on protocol: a manifest plus JSON at /{resource}/{type}/{id}.json.
// Nothing here is specific to any add-on. Links often carry account keys, so they're stored encrypted,
// never reach the window, and never appear in error messages.
const crypto = require('crypto');
const store = require('./store');
const servers = require('./servers');

// Information and subtitles only; neither one offers video.
const STARTERS = ['https://v3-cinemeta.strem.io/manifest.json', 'https://opensubtitles-v3.strem.io/manifest.json'];

// The window's own network stack (proxy settings, modern TLS) when running in the app; plain fetch in tests.
function net(url, opts) {
  const { net: n } = require('electron');
  return n && n.fetch ? n.fetch(url, opts) : fetch(url, opts);
}

const isWeb = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };

// Accepts what people actually paste: app links (stremio://), the configure page, or the bare address.
function manifestUrl(text) {
  let s = String(text || '').trim().replace(/^stremio:\/\//i, 'https://');
  if (s && !/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  if (!isWeb(s)) throw new Error("That doesn't look like an add-on link. It should start with https:// and end with manifest.json.");
  const u = new URL(s);
  u.hash = '';
  if (/\/stremio\/v1\/?$/.test(u.pathname)) throw new Error("That link uses an old add-on format, which has been retired. Look for a newer link ending in manifest.json. For OpenSubtitles, that's OpenSubtitles v3.");
  if (!/\/manifest\.json$/.test(u.pathname)) u.pathname = u.pathname.replace(/\/configure\/?$/, '').replace(/\/$/, '') + '/manifest.json';
  return u.href;
}

function resourceUrl(manifest, resource, type, id, extra) {
  const u = new URL(manifest);
  const q = Object.entries(extra || {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const base = u.origin + u.pathname.replace(/\/manifest\.json$/, '');
  return `${base}/${resource}/${encodeURIComponent(type)}/${encodeURIComponent(id)}${q ? '/' + q : ''}.json${u.search}`;
}

async function getJson(url, name, timeout) {
  let res;
  try { res = await net(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { throw new Error(/abort|timeout/i.test(e.name + e.message) ? `${name} took too long to answer.` : `Couldn't reach ${name}.`); }
  if (!res.ok) throw new Error(`${name} answered with error ${res.status}.`);
  try { return await res.json(); } catch { throw new Error(`${name} sent something that isn't add-on data.`); }
}

const list = (v) => (Array.isArray(v) ? v : []);
const str = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');

function checkManifest(m) {
  if (!m || typeof m !== 'object' || !m.id || !m.name || !Array.isArray(m.resources)) throw new Error("That link works, but it isn't an add-on.");
  if (m.behaviorHints && m.behaviorHints.configurationRequired) throw new Error(`${str(m.name, 60)} has to be set up first. Open its website, choose your options, and paste the link it gives you.`);
  const { id, version, name, description, logo, resources, types, idPrefixes, catalogs, behaviorHints } = m;
  return { id, version, name: str(name, 80), description: str(description, 400), logo, resources, types: list(types), idPrefixes, catalogs: list(catalogs), behaviorHints };
}

// The ones added by link, then the viewer's own servers, which answer in the same way.
const added = () => store.load().addons;
const all = () => [...added(), ...servers.asAddons()];

async function install(text) {
  const url = manifestUrl(text);
  const manifest = checkManifest(await getJson(url, new URL(url).hostname, 20000));
  const addons = [...added()];
  const i = addons.findIndex((a) => a.url === url);
  if (i >= 0) addons[i] = { ...addons[i], manifest };
  else addons.push({ id: crypto.randomBytes(4).toString('hex'), url, manifest });
  store.save({ addons });
  cache.clear();
  return manifest.name;
}
// An add-on whose manifest is already in hand, from an imported account.
function adopt(link, manifest) {
  const url = manifestUrl(link);
  if (added().some((a) => a.url === url)) return;
  store.save({ addons: [...added(), { id: crypto.randomBytes(4).toString('hex'), url, manifest: checkManifest(manifest) }] });
  cache.clear();
}
// Put in once for each setup, before whatever else is there, so one that's removed stays away. Without a connection they
// wait for the next start. gaps: for a setup already in use, only what nothing else there does.
let putting = null;
function installStarters(gaps) { return putting || (putting = putIn(gaps).finally(() => { putting = null; })); }
async function putIn(gaps) {
  if (store.load().starters) return;
  const does = (what) => added().some((a) => handles(a.manifest, what, 'movie'));
  const ids = [];
  for (const [i, u] of STARTERS.entries()) {
    const have = () => added().find((a) => a.url === u);
    if (!have()) { if (gaps && does(i ? 'subtitles' : 'meta')) continue; await install(u); ids.push(have().id); }
  }
  const l = added();
  store.save({ starters: true, ...(ids.length ? { addons: [...ids.map((id) => l.find((a) => a.id === id)).filter(Boolean), ...l.filter((a) => !ids.includes(a.id))] } : {}) });
  cache.clear();
}
function remove(id) { store.save({ addons: added().filter((a) => a.id !== id) }); cache.clear(); }
function move(id, by) {
  const a = [...added()];
  const i = a.findIndex((x) => x.id === id);
  const to = i + by;
  if (i < 0 || to < 0 || to >= a.length) return;
  a.splice(to, 0, a.splice(i, 1)[0]);
  store.save({ addons: a });
}

// Does this add-on say it can answer this? Resources are either a name or { name, types, idPrefixes }.
function handles(m, resource, type, id) {
  return m.resources.some((r) => {
    const o = typeof r === 'string' ? { name: r } : r || {};
    if (o.name !== resource) return false;
    const types = o.types || m.types;
    const pre = o.idPrefixes || m.idPrefixes;
    return (!types || !types.length || types.includes(type)) && (!id || !pre || !pre.length || pre.some((p) => id.startsWith(p)));
  });
}
const able = (resource, type, id) => all().filter((a) => handles(a.manifest, resource, type, id));

// Answers are kept for a while, except streams, whose links expire.
const KEEP = { catalog: 30 * 60e3, meta: 60 * 60e3, subtitles: 60 * 60e3 };
const cache = new Map();
function ask(addon, resource, type, id, extra, timeout = 20000) {
  if (addon.server) return servers.answer(addon.id, resource, type, id, extra);
  const url = resourceUrl(addon.url, resource, type, id, extra);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < KEEP[resource]) return hit.p;
  const p = getJson(url, addon.manifest.name, timeout);
  if (KEEP[resource]) {
    cache.set(url, { at: Date.now(), p });
    p.catch(() => cache.delete(url));
    if (cache.size > 600) cache.delete(cache.keys().next().value);
  }
  return p;
}

// What the window may know: never the link.
const publicList = () => store.load().addons.map(({ id, url, manifest: m }) => ({
  id, name: m.name, version: str(m.version, 20), description: m.description, logo: isWeb(m.logo) ? m.logo : '', host: new URL(url).hostname,
  does: ['catalog', 'meta', 'stream', 'subtitles'].filter((r) => m.resources.some((x) => (x.name || x) === r) && (r !== 'catalog' || m.catalogs.length)),
  configurable: !!(m.behaviorHints && m.behaviorHints.configurable)
}));
const configureUrl = (id) => { const a = all().find((x) => x.id === id); return a && a.url.replace(/\/manifest\.json(\?.*)?$/, '/configure'); };

module.exports = { net, isWeb, manifestUrl, resourceUrl, checkManifest, handles, install, adopt, installStarters, remove, move, all, able, ask, publicList, configureUrl, list, str };
