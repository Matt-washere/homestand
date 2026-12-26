'use strict';
// Streaming services: a row of their cards on Movies & TV, and a page for each with what's new and popular on it.
// x: shared page helpers from app.js.
const makeServices = (x) => {
  const TV = !!window.HomestandTV;
  const mark = (s) => h('img', { src: `logos/${s.id}.svg`, alt: s.name, draggable: false });
  const tile = (s) => { const el = h('button.svctile.svc-' + s.id, { title: s.name, onclick: () => page(s) }, mark(s)); el.about = { id: 'svc|' + s.id, kind: 'service', service: s }; return el; };
  let all = null;
  const row = async () => { all ??= await api.call('services').catch(() => null); return all && x.row('Streaming services', all.map(tile)); };

  // Everything new, or every movie or show.
  function list(s, first) {
    const of = (kind) => (offset, limit) => api.call('service:list', { id: s.id, kind, offset, limit });
    x.More.open(null, s.name, 'From JustWatch, for the United States', { new: of('new'), movie: of('movie'), series: of('series') }, first, 'Nothing listed right now.');
  }
  function page(s) {
    const SAY = `New and popular on ${s.name} in the US, from JustWatch`;
    const line = h('p.dim', null, SAY);
    const body = h('div.vscroll', null, h('div.spin.inline'));
    const back = () => el.goBack();
    const el = h('div.details.more.svcpage.svc-' + s.id, null, h('div.pane.gpane', null,
      h('header.bar1', null, !TV && h('button.btn.backb', { onclick: back }, icon('left', 16), 'Back'), h('div.svcmark', null, mark(s)), line), body));
    if (TV) el.addEventListener('focusin', (e) => { const it = e.target.closest('.poster')?.about?.it; line.textContent = it ? [it.name, it.year, it.kind === 'series' && 'TV show', it.rating > 0 && `★ ${it.rating.toFixed(1)}`].filter(Boolean).join(' · ') : SAY; });
    x.More.put(null, el, () => window.TV?.returned('svc|' + s.id));
    const load = async () => {
      body.replaceChildren(h('div.spin.inline'));
      let p;
      try { p = await api.call('service', s.id); } catch (e) { if (el.isConnected) body.replaceChildren(h('div.empty', null, h('p', null, e.message), h('button.btn', { onclick: load }, 'Try again'))); return; }
      if (!el.isConnected) return;
      if (!p.rows.length) { body.replaceChildren(h('div.empty', null, `Nothing in your playlist is on ${s.name} right now.`)); return; }
      const banner = TV ? null : h('section.hero');
      // Only titles with a wide picture go in the banner.
      if (banner) Promise.all(p.rows[0].items.slice(0, 14).map(async (it) => ((await x.peek(it)).back ? it : null))).then((l) => { if (!el.isConnected) return; const b = x.hero(l.filter(Boolean).slice(0, 7)); if (b) banner.replaceWith(b); else banner.remove(); });
      body.replaceChildren(h('div.board', null, banner, p.rows.map((r) => x.row(r.title, r.items.slice(0, TV ? 20 : 30).map(x.posterCard), r.more ? () => list(s, r.more) : null))));
    };
    load();
  }
  return { row, page };
};
