'use strict';
// More from a title's page: press a genre, an actor or a director, and this lists the movies and shows that match.
// Back goes to the title it was pressed on. x is the set of shared page helpers handed over by app.js.
const makeMore = (x) => {
  const { view } = x;
  const TV = !!window.HomestandTV;
  // How we got here, oldest first: titles ({ kind, id }) and the lists opened from them ({ el, end }). Lists stay in
  // the page, out of sight, while a title opened from them is showing, so Back finds them just as they were.
  let trail = [];
  const top = () => { if (trail.some((t) => t.el && !t.el.isConnected)) clear(); return trail[trail.length - 1]; };
  function clear() { for (const t of trail) if (t.el) { t.end(); t.el.remove(); } trail = []; }
  // A title is opening: put the list away.
  function behind() { const t = top(); if (t?.el) t.el.className = t.cls + ' behind'; }
  // A title was closed. True when it had been opened from a list, which is showing again.
  function returned() { const t = top(); if (!t?.el) return false; t.el.className = 'details ' + t.cls; view.classList.add('under'); return true; }

  // Which genres can be listed, for movies and for shows: { Comedy: { movie: fetch, series: fetch } }
  async function genres() {
    const out = {};
    const add = (n, kind, fetch) => { out[n] ??= {}; out[n][kind] ??= fetch; };
    if (x.Addons().on()) {
      for (const c of await api.call('vod:catalogs')) if (c.browse && (c.type === 'movie' || c.type === 'series')) for (const n of c.genres) add(n, c.type, (offset, limit) => api.call('vod:browse', { key: c.key, genre: n, offset, limit }));
    } else for (const kind of ['movie', 'series']) {
      const f = await api.call('facets', kind);
      for (const g of f.genres) add(g.name, kind, (offset, limit) => api.call('list', { kind, genre: g.name, sort: f.votes ? 'hot' : '', offset, limit }));
    }
    return out;
  }
  const NAME = { new: 'New', all: 'All', movie: 'Movies', series: 'TV Shows' };

  // from: the title's { kind, id }. lists: { all?, movie?, series? }, each (offset, limit) => { total, items }.
  function open(from, title, sub, lists, first, empty) {
    let g = null;
    let now = lists[first] ? first : Object.keys(lists)[0];
    const body = h('div.vscroll');
    const seg = h('div.seg', { role: 'group', 'aria-label': 'Show' });
    const line = h('p.dim', null, sub);
    const back = () => el.goBack();
    const draw = () => {
      const kinds = Object.keys(lists);
      seg.hidden = kinds.length < 2;
      seg.replaceChildren(...kinds.map((k) => h('button' + (k === now ? '.on' : ''), { 'aria-pressed': String(k === now), onclick: () => { now = k; draw(); if (TV) seg.querySelector('.on').focus(); } }, NAME[k])));
      g?.destroy();
      body.scrollTop = 0;
      g = new VirtualGrid(body, { ...(TV ? { minW: 140, height: 4 } : { minW: 206, height: 58 }), aspect: 1.5, gap: 26, render: now === 'all' ? x.tagged : x.posterCard, empty, fetch: lists[now] });
    };
    const el = h('div.details.more', null, h('div.pane.gpane', null,
      h('header.bar1', null, !TV && h('button.btn.backb', { onclick: back }, icon('left', 16), 'Back'), h('div.mhead', null, h('h1', null, title), line), seg), body));
    // Posters on the TV carry no names, so the highlighted one's is shown under the heading.
    if (TV) el.addEventListener('focusin', (e) => { const it = e.target.closest('.poster')?.about?.it; line.textContent = it ? [it.name, it.year, it.kind === 'series' && 'TV show'].filter(Boolean).join(' · ') : sub; });
    put(from, el, () => g?.destroy());
    draw();
  }
  // Shows a page of titles over what's there. from: the title it was opened from, or null when it wasn't one.
  function put(from, el, end) {
    behind(); // a list this was opened from
    trail.push(from || {});
    const me = { el, end, cls: el.className.replace(/^details /, '') };
    el.goBack = () => {
      if (top() !== me) return;
      trail.pop();
      me.end();
      me.el.remove();
      view.classList.remove('under');
      const was = trail.pop();
      if (was?.id) x.details(was.kind, was.id); else returned();
    };
    Preview.off(true);
    document.querySelector('.details')?.remove();
    trail.push(me);
    view.append(el);
    view.classList.add('under');
    x.onLeave(clear);
  }

  const genre = (from, name, lists) => open(from, name, '', lists, from.kind, 'Nothing found in this genre.');
  function person(from, name) {
    let got = null;
    const all = () => (got ??= api.call('people', { name, id: from.id }).catch((e) => { got = null; toast(e.message); return []; }));
    const some = (kind) => async (offset, limit) => { const l = (await all()).filter((i) => !kind || i.kind === kind); return { total: l.length, items: l.slice(offset, offset + limit) }; };
    open(from, name, x.Addons().on() ? 'Other movies and shows' : 'Other movies and shows in your playlist', { all: some(''), movie: some('movie'), series: some('series') }, 'all', x.Addons().on() ? `Nothing else found with ${name}.` : `Nothing else in your playlist with ${name}.`);
  }
  // Playlist titles are only looked up online when that's allowed in Settings.
  const people = (d) => d.addon || App.settings?.fetchInfo !== false;
  return { open, put, genres, genre, person, people, behind, returned, clear };
};
