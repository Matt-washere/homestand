'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const CALLS = ['server:start', 'server:wait', 'server:password', 'server:cancel', 'server:remove', 'profile:add', 'profile:rename', 'profile:remove', 'profile:use', 'orders', 'order', 'order:set', 'boot', 'list', 'cats', 'search', 'byIds', 'guide', 'details', 'schedule', 'fillers', 'dubbed', 'dubs', 'services', 'service', 'service:list', 'home', 'pick', 'fav', 'progress', 'hide', 'watched', 'library', 'seen:refresh', 'facets', 'peek', 'restart', 'area', 'places', 'sports:networks',
  'open', 'close', 'film:open', 'film:do', 'film:place', 'film:close', 'window:do', 'subtitle', 'peekAt', 'sports', 'sports:channels', 'sports:fresh', 'sports:teams', 'settings:save', 'source:save', 'source:remove', 'refresh', 'fullscreen', 'pickFfmpeg',
  'vod:mode', 'vod:catalogs', 'vod:browse', 'vod:search', 'vod:suggest', 'vod:streamers', 'vod:streams', 'vod:web', 'addon:add', 'addon:remove', 'addon:move', 'addon:configure', 'subs:find', 'subs:load', 'skips', 'skips:learn', 'skips:ahead', 'vod:trailer', 'vod:trailer:web', 'vod:trailer:auto', 'people', 'vod:because', 'used', 'rate', 'import:start', 'import:open', 'import:wait', 'import:run', 'import:cancel',
  'backup:info', 'backup:save', 'backup:folder', 'backup:open', 'backup:restore', 'transfer:wait', 'transfer:stop', 'transfer:send', 'trakt:keys', 'trakt:start', 'trakt:wait', 'trakt:cancel', 'trakt:off', 'trakt:sync', 'trakt:site', 'multi:open', 'multi:close', 'multi:end', 'multi:limit', 'pip:open', 'pip:close',
  'window:small', 'stream:copy', 'downloads', 'download:add', 'download:do', 'download:folder', 'cast:look', 'cast:connect', 'cast:play', 'cast:do', 'cast:end', 'update:news', 'update:get', 'update:install'];
const EVENTS = ['status', 'opening', 'subs', 'heard', 'film', 'seen', 'rewind', 'fullscreen', 'cursor', 'minimized', 'import', 'transfer', 'trakt', 'window:small', 'downloads', 'cast', 'update'];
contextBridge.exposeInMainWorld('api', {
  call: async (name, arg) => {
    if (!CALLS.includes(name)) throw new Error('Unknown call ' + name);
    const r = await ipcRenderer.invoke(name, arg);
    if (r && r.__error) throw new Error(r.__error);
    return r;
  },
  on: (name, cb) => { if (EVENTS.includes(name)) ipcRenderer.on(name, (_e, d) => cb(d)); }
});
