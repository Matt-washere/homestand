'use strict';
// When a show's next episodes come out: the next one large at the top, the rest by month below. Used on the PC and the TV.
const Schedule = (() => {
  ICONS.calendar = 'M4 5.500h16V20H4zM4 10h16M8 3v4.500M16 3v4.500M8 14h.1M12 14h.1M16 14h.1';
  const box = document.body.appendChild(h('dialog.sched', { 'aria-label': 'Release schedule' }));
  box.addEventListener('click', (e) => { if (e.target === box) box.close(); }); // beside the window
  let turn = 0;
  // Only the day is known for some: that day wherever you are, not a time that could fall on the day before.
  const when = (e) => (e.date ? new Date(e.date + 'T12:00:00') : new Date(e.at));
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  function away(d) {
    const n = Math.max(0, Math.round((midnight(d) - midnight(new Date())) / 864e5));
    if (n < 14) return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`;
    return n < 60 ? `In ${Math.round(n / 7)} weeks` : `In ${Math.round(n / 30.4)} months`;
  }
  const part = (d, o) => d.toLocaleDateString([], o);
  const number = (e) => (e.s > 0 ? `S${e.s} E${e.e}` : e.s === 0 && e.e ? 'Special' : '');
  const name = (e) => e.title || (e.e ? `Episode ${e.e}` : 'New episode');
  const time = (e) => e.timed && clock(e.at);

  function row(e) {
    const d = when(e);
    return h('li.srow', null, h('div.sdate', null, h('small', null, part(d, { weekday: 'short' })), h('b', null, String(d.getDate()))),
      h('div.sname', null, h('b', null, name(e)), h('small', null, [number(e), time(e)].filter(Boolean).join(' · '))), h('span.saway', null, away(d)));
  }
  // Episodes that are known about but have no day yet, a line for each season.
  function undated(later) {
    const by = new Map();
    for (const e of later) by.set(e.s, [...(by.get(e.s) || []), e]);
    return [...by].map(([s, l]) => h('li.srow.tba', null, h('div.sdate', null, icon('calendar', 20)),
      h('div.sname', null, h('b', null, l.length > 1 ? `Season ${s} · ${l.length} episodes` : `Season ${s} · ${l[0].title || `Episode ${l[0].e}`}`), h('small', null, 'Date not announced yet'))));
  }
  function body(r, d) {
    const [first, ...rest] = r.next;
    const out = [];
    if (first) {
      const t = when(first);
      out.push(h('div.snext', null, d.back && h('img', { src: d.back, alt: '', onerror: (e) => e.target.remove() }),
        h('div', null, h('span.spill', null, away(t)), h('b', null, name(first)), h('p', null, [number(first), part(t, { weekday: 'long', month: 'long', day: 'numeric', ...(t.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }), time(first)].filter(Boolean).join(' · ')))));
    } else {
      out.push(h('div.snone', null, icon('calendar', 34), h('b', null, r.ended ? 'This show has ended' : r.later.length ? 'More is coming, but there’s no date yet' : 'No new episodes announced yet'),
        r.last && h('p', null, `The last episode, ${number(r.last) || name(r.last)}, came out ${part(when(r.last), { month: 'long', day: 'numeric', year: 'numeric' })}.`)));
    }
    let month = '';
    let list;
    for (const e of rest) {
      const m = part(when(e), { month: 'long', year: 'numeric' });
      if (m !== month) { month = m; list = h('ul'); out.push(h('h3', null, m), list); }
      list.append(row(e));
    }
    if (r.later.length) out.push(h('h3', null, 'Later'), h('ul', null, undated(r.later)));
    return out;
  }

  async function open(d) {
    const my = ++turn;
    const main = h('div.sbody2', null, h('div.spin.inline'));
    box.replaceChildren(h('header', null, h('div', null, h('h2', null, 'Release schedule'), h('p', null, d.name)), h('button.arrow.schedx', { 'aria-label': 'Close', onclick: () => box.close() }, icon('close', 18))), main);
    if (!box.open) box.showModal();
    try {
      const r = await api.call('schedule', { kind: 'series', id: d.id });
      if (my === turn) main.replaceChildren(...body(r, d));
    } catch (e) { if (my === turn) main.replaceChildren(h('div.snone', null, h('b', null, 'Couldn’t get the schedule'), h('p', null, e.message))); }
  }
  // Nothing to look up for a show that's over.
  const has = (d) => (d.eps || []).length > 0 && (!d.ended || d.eps.some((e) => e.soon || e.tba));
  return { open, has, close: () => box.close() };
})();
