'use strict';
// Genres, ratings and popularity from IMDb's public data files (free for personal use). The files
// cover every title ever, so a worker streams them once and keeps only what's in your playlist.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const FILES = 'https://datasets.imdbws.com/';

if (!isMainThread && workerData && workerData.imdbIds) {
  const zlib = require('zlib');
  const { Readable } = require('stream');
  const ids = new Set(workerData.imdbIds);
  const out = {};
  // Calls row(id, line) for each wanted title.
  const scan = async (name, row) => {
    const res = await fetch(FILES + name);
    if (!res.ok) throw new Error(`IMDb answered with error ${res.status}`);
    const src = Readable.fromWeb(res.body);
    const un = zlib.createGunzip();
    src.on('error', (e) => un.destroy(e));
    const dec = new TextDecoder();
    let tail = '';
    for await (const chunk of src.pipe(un)) {
      const text = tail + dec.decode(chunk, { stream: true });
      let a = 0;
      for (let b = text.indexOf('\n'); b >= 0; a = b + 1, b = text.indexOf('\n', a)) {
        const id = text.slice(a, text.indexOf('\t', a));
        if (ids.has(id)) row(id, text.slice(a, b).split('\t'));
      }
      tail = text.slice(a);
    }
  };
  (async () => {
    await scan('title.basics.tsv.gz', (id, c) => { out[id] = { g: c[8] && c[8] !== '\\N' ? c[8].trim().split(',') : [], y: c[5] === '\\N' ? '' : c[5], r: 0, v: 0 }; });
    await scan('title.ratings.tsv.gz', (id, c) => { if (out[id]) { out[id].r = +c[1]; out[id].v = +c[2]; } });
    parentPort.postMessage({ out });
  })().catch((e) => parentPort.postMessage({ error: e.message }));
}

const fetchFor = (ids) => new Promise((ok, bad) => {
  const w = new Worker(__filename, { workerData: { imdbIds: ids } });
  w.once('message', (m) => { w.terminate(); if (m.error) bad(new Error(m.error)); else ok(m.out); });
  w.once('error', bad);
});
module.exports = { fetchFor };
