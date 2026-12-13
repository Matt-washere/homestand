'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const CALLS = ['boot', 'list', 'cats', 'search', 'byIds', 'guide', 'details', 'home', 'fav', 'progress', 'hide', 'watched', 'library', 'facets', 'peek', 'restart', 'area', 'places', 'sports:networks',
  'open', 'close', 'subtitle', 'sports', 'sports:channels', 'settings:save', 'source:save', 'source:remove', 'refresh', 'fullscreen', 'pickFfmpeg'];
const EVENTS = ['status', 'subs', 'fullscreen', 'cursor'];
contextBridge.exposeInMainWorld('api', {
  call: async (name, arg) => {
    if (!CALLS.includes(name)) throw new Error('Unknown call ' + name);
    const r = await ipcRenderer.invoke(name, arg);
    if (r && r.__error) throw new Error(r.__error);
    return r;
  },
  on: (name, cb) => { if (EVENTS.includes(name)) ipcRenderer.on(name, (_e, d) => cb(d)); }
});
