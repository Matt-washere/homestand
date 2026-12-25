'use strict';
// Watch orders: the cards that lead to them, the page of one, and the page of them all. x: shared page helpers from app.js.
const makeOrders = (x) => {
  const { view, call, go } = x;
  const TV = !!window.HomestandTV;
  const fan = (c) => h('div.ofan', null, [...c.pics].reverse().map((src) => h('img', { src, alt: '', draggable: false, loading: 'lazy', onerror: (e) => e.target.remove() })), h('b.oname', null, c.title));
  const say = (c) => (c.n >= c.of ? 'All watched' : c.n ? `${c.n} of ${c.of} watched` : `${c.of} in order`);
  const card = (c) => {
    const el = h('div.cont.ocard', null,
      h('button.hit', { title: `${c.title}, in order`, onclick: () => go('order', c.oid) }, h('div.cimg', null, fan(c), h('div.pbar', null, h('i', { style: `width:${c.of ? c.n / c.of * 100 : 0}%` }))),
        h('span.badge', null, 'In order'), h('div.pname', null, c.title), h('div.pyear', null, c.on && c.next ? `Next: ${c.next}` : say(c))));
    el.about = { id: c.id, kind: 'order', order: c, it: { name: c.title } };
    return el;
  };
  const found = async (q) => (x.Addons().on() ? api.call('orders', q).catch(() => []) : []);

  // ---- all of them ----
  async function all() {
    const list = await call('orders');
    if (x.page() !== 'orders') return;
    view.replaceChildren(h('div.page.opage', null, h('header.bar1', null, back(), h('h1', null, 'Watch in order')), h('p.dim', null, 'Films and shows that belong together, in the order the story happens or the order they came out.'), h('div.pgrid', null, list.map((c) => card(c)))));
  }
  const from = { order: ['vod'], orders: ['vod'] }; // where each was opened from
  const leave = () => go(...from[x.page()]);
  // The app is about to leave page p for one of these.
  function came(p, to) {
    if (p === to || p === 'settings' || (p === 'order' && to === 'orders')) return;
    from[to] = p === 'vod' && view.querySelector('.vfind') ? ['vod', 'find'] : [p];
  }
  const back = () => (TV ? null : h('button.btn.backb', { onclick: leave }, icon('left', 16), 'Back'));

  // ---- one ----
  let asked = 0;
  async function page(id) {
    const slot = h('div.page.opage', null, h('header.bar1', null, back(), h('h1', null, '')), h('div.spin.inline'));
    view.replaceChildren(slot);
    let o = null;
    const load = async (get) => {
      const n = ++asked;
      const r = await get().catch((e) => { toast(e.message); return null; });
      if (n !== asked || !slot.isConnected || !r) return;
      o = r;
      if (o.next) o.next = o.items.find((it) => it.key === o.next.key); // a TV's copy comes as text, where they aren't the same one
      draw();
    };
    const change = (what) => load(() => api.call('order:set', { id, ...what }));
    const open = (it) => x.details(it.kind, it.id, it.kind === 'series' ? (it.next || {}).s || (it.s || [])[0] : undefined);
    async function start() {
      const it = o.next;
      if (!it) return;
      if (!o.on) { await change({ on: true }); toast(`${o.name} is in your Library now, under Watch orders`); }
      x.watch(it.kind, it.id, it.next && it.next.id);
    }
    function line(it, i) {
      const [from, to] = it.s || [];
      const facts = [it.year, it.kind === 'series' ? (from ? (from === to ? `Season ${from}` : `Seasons ${from} to ${to}`) : 'TV show') : 'Movie',
        it.soon ? `Comes out ${new Date(it.soon + 'T12:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}` : it.eps && !it.done ? (it.seen ? `${it.seen} of ${it.eps} episodes watched` : `${it.eps} episodes`) : it.pos ? `${hms(it.dur - it.pos)} left` : ''].filter(Boolean).join(' · ');
      const is = it.done ? 'Watched' : it.skip ? 'Skipped' : it === o.next ? 'Next' : '';
      return h('div.oline' + (it.done ? '.done' : it.skip ? '.skip' : it === o.next ? '.next' : ''), null,
        h('button.ohit', { 'aria-label': [`${i + 1}. ${it.name}`, facts, is].filter(Boolean).join(', '), onclick: () => open(it) }, h('span.onum', null, it.done ? icon('check', 18) : String(i + 1)), art(it.logo, it.name, 'oimg'),
          h('span.otext', null, h('b', null, it.name), h('small', null, facts)), is && h('span.ois', null, is)),
        !it.done && h('button.btn.oskip', { 'aria-label': `${it.skip ? 'Don’t skip' : 'Skip'} ${it.name}`, onclick: () => change({ skip: { key: it.key, on: !it.skip } }) }, it.skip ? 'Don’t skip' : 'Skip'));
    }
    function draw() {
      const top = slot.scrollTop;
      const at = document.activeElement?.closest?.('.oline, .oacts, .seg');
      const was = at && slot.contains(at) && { box: at.className.split(' ')[0], i: [...slot.querySelectorAll('.oline')].indexOf(at), b: [...at.querySelectorAll('button')].indexOf(document.activeElement) };
      const seg = h('div.seg', { role: 'group', 'aria-label': 'Order' }, [['story', 'Story order'], ['made', 'Release order']].map(([k, t]) => h('button' + (o.by === k ? '.on' : ''), { 'aria-pressed': String(o.by === k), onclick: () => { if (o.by !== k) change({ by: k }); } }, t)));
      const go1 = o.next && h('button.btn.primary', { onclick: start }, icon('play', 18), `${o.n || o.next.pos || o.next.seen ? 'Continue' : 'Start'}: ${o.next.name}${o.next.next ? ` S${o.next.next.s} E${o.next.next.e}` : ''}`);
      const keep = h('button.btn' + (o.on ? '.on' : ''), { onclick: () => change({ on: !o.on }) }, icon(o.on ? 'check' : 'lib', 18), o.on ? 'In your Library' : 'Add to Library');
      slot.replaceChildren(h('header.bar1', null, back(), h('h1', null, o.name), !o.same && seg),
        h('div.ohead', null, h('p.dim', null, [`${o.n} of ${o.of} watched`, o.note].filter(Boolean).join('. ')), h('div.pbar.wide', null, h('i', { style: `width:${o.of ? o.n / o.of * 100 : 0}%` })), h('div.row.oacts', null, go1, keep)),
        h('div.olist', null, o.items.map(line)));
      slot.scrollTop = top;
      if (was) { const el = was.box === 'oline' ? slot.querySelectorAll('.oline')[was.i] : slot.querySelector('.' + was.box); const b = el && ([...el.querySelectorAll('button')][was.b] || el.querySelector('button')); b?.focus({ preventScroll: true }); }
    }
    x.setRefresh(() => load(() => api.call('order', id)));
    await load(() => call('order', id));
  }
  return { card, found, all, page, leave, came };
};
