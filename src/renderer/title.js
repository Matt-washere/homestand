'use strict';
// The page for one movie or show: artwork, what it's about, what to do with it, and a side panel with
// episodes or sources. x is the set of shared page helpers handed over by app.js.
const makeTitle = (x) => {
  const { view, call, go, Addons, More } = x;
  const { playMovie, playEpisode, episode, epLabel, upTo } = x;
  let refresh = null;
  const day = (t) => new Date(t).toLocaleDateString([], { dateStyle: 'medium' });
  const part = (p) => p && !p.done && p.pos > 20;
  const left = (p) => { const m = Math.max(1, Math.round((p.dur - p.pos) / 60)); return m < 60 ? `${m} min left` : `${Math.floor(m / 60)} h ${m % 60} min left`; };

  // When anything was last watched, to tell whether the player got anywhere before it was left.
  const newest = (P) => Math.max(0, ...Object.values(P).map((p) => p.ts || 0));

  // sourceFor: the episode (or movie) to open the list of sources for.
  // since: back from the player. If something newer was watched, show the episode list at that episode instead.
  async function details(kind, id, seasonWas, scroll, sourceFor, since) {
    const back = x.page();
    const close = () => { box.remove(); view.classList.remove('under'); refresh = null; if (More.returned()) return; if (['mylist', 'home', 'vod', 'order'].includes(x.page())) x.refreshPage(); };
    More.behind();
    document.querySelector('.details')?.remove();
    const box = h('div.details', null, h('button.btn.backb', { onclick: close }, icon('left', 16), 'Back'), h('div.spin.inline'));
    view.append(box);
    view.classList.add('under');
    Preview.off();
    let d;
    try { d = await api.call('details', { kind, id }); }
    catch (e) { box.lastChild.replaceWith(h('div.empty', null, e.message)); return; }
    if (!box.isConnected || back !== x.page()) return;
    kind = d.kind || kind;
    const eps = d.eps || [];
    const P = d.progress || {};
    if (since != null && newest(P) > since && eps.length) seasonWas = sourceFor = undefined;
    let at = eps.length ? upTo(d) : 0;
    let on = -1; // the episode whose sources are showing

    const seasons = [...new Set(eps.map((e) => e.s))];
    let season = seasons.includes(seasonWas) ? seasonWas : eps[at]?.s;
    let epQ = '';

    // ---- what to do with it ----
    const toggle = (name, label, isOn, fn, badge) => h('button.act' + (isOn ? '.on' : ''), { title: label, 'aria-label': label, 'aria-pressed': String(!!isOn), onclick: fn }, icon(name, 22), badge && isOn && h('i.badge1', null, icon('check', 10)));
    const setWatched = async (some, want) => {
      const items = kind === 'movie' ? [{ ref: { kind: 'movie', id }, title: d.name, sub: d.year || '', logo: d.logo || '' }]
        : some.map((e) => ({ ref: { kind: 'episode', id: e.id, show: id }, title: d.name, sub: epLabel(e), logo: d.logo || '' }));
      const { moved, over } = await call('watched', { on: want, items });
      if (over) d.fav = 'seen'; else if (d.fav === 'seen') d.fav = false; // finished titles are in the Library too, under Watched
      items.forEach((it, i) => { if (want) P[it.ref.id] = { done: true, pos: 1, dur: 1, ts: Date.now() + i }; else delete P[it.ref.id]; });
      if (eps.length) { at = upTo(d); drawEps(); }
      paint();
      if (moved) toast('Finished. Moved to Watched in your Library');
    };
    const rate = (v) => async () => {
      d.rate = d.rate === v ? '' : v;
      paint();
      await call('rate', { id, v: d.rate });
    };
    const actions = (e) => {
      const key = kind === 'movie' ? id : e?.id;
      const p = key && P[key];
      const i = e ? eps.indexOf(e) : -1;
      const start = (from) => () => (kind === 'movie' ? playMovie(d, from) : playEpisode(d, i, from));
      const can = !d.addon || d.picked; // otherwise a source has to be picked first
      const resume = part(p);
      const main = [];
      if (kind === 'movie' || on >= 0) {
        if (can && !e?.soon) main.push(h('button.btn.primary.gogreen', { onclick: start(resume ? p.pos : 0) }, icon('play', 18), resume ? 'Resume' : 'Play', resume && h('span.left', null, left(p))));
        if (can && resume) main.push(h('button.btn', { onclick: start(0) }, 'Start over'));
      } else if (eps.length) {
        const n = eps[at];
        const np = P[n.id];
        main.push(h('button.btn.primary.gogreen', { onclick: () => (can ? playEpisode(d, at, part(np) ? np.pos : 0) : askSource(at)) }, icon('play', 18),
          `${part(np) ? 'Resume' : np?.done ? 'Watch again:' : eps.some((q) => P[q.id]) ? 'Continue' : 'Play'} S${n.s} E${n.e}`, part(np) && h('span.left', null, left(np))));
      }
      return h('div.row.acts', null, main,
        d.trailer && h('button.btn', { onclick: () => Trailer.open(id, d.name) }, icon('clap', 18), 'Trailer'),
        kind === 'series' && Schedule.has(d) && h('button.btn', { onclick: () => Schedule.open({ ...d, id }) }, icon('calendar', 18), 'Release schedule'),
        h('div.actg', null,
          toggle('lib', d.fav === 'seen' ? 'In your Library, under Watched' : d.fav ? 'Remove from Library' : 'Add to Library', d.fav, async () => { d.fav = await call('fav', { kind, id }); paint(); toast(d.fav === 'seen' ? 'In your Library, under Watched' : d.fav ? 'Added to your Library' : 'Removed from your Library'); }, true),
          key && !e?.soon && toggle('eye', p?.done ? 'Mark unwatched' : 'Mark watched', p?.done, () => setWatched([e], !p?.done), true)),
        h('div.actg', null, toggle('thumb', d.rate === 'like' ? 'Remove like' : 'Like', d.rate === 'like', rate('like')), toggle('heart', d.rate === 'love' ? 'Remove love' : 'Love it', d.rate === 'love', rate('love'))));
    };

    // ---- the left side ----
    const head = h('h1.dhead', null, d.name);
    if (d.titleArt) {
      // Swap in the title's own lettering once it has loaded; the plain name stays if there is none.
      const im = h('img.tart', { src: d.titleArt, alt: d.name, draggable: false });
      im.onload = () => head.replaceChildren(im);
    }
    const known = await More.genres().catch(() => ({}));
    if (!box.isConnected) return;
    const split = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
    const genres = d.genres?.length ? d.genres : split(d.genre);
    // Names in running text. One that leads to more like it can be pressed.
    const names = (list, click, gap) => list.flatMap((n, i) => [i > 0 && gap, click(n) ? h('button.nm', { title: `More with ${n}`, onclick: click(n) }, n) : n]).filter(Boolean);
    const credit = (label, list) => list.length > 0 && h('p.credit', null, label + ' ', names(list, (n) => who(n), ', '));
    const who = (n) => More.people(d) && (() => More.person({ kind, id }, n));
    let fill = {}; // which episodes are filler or a recap, for anime
    const dub = {}; // which are out with English sound
    const text = h('div.dtext');
    const paint = () => {
      const e = on >= 0 ? eps[on] : null;
      const p = e && P[e.id];
      const mp = kind === 'movie' && P[id];
      const facts = e ? [`S${e.s} E${e.e}`, e.at && day(e.at), d.runtime && `${d.runtime} min`, FILLER[fill[e.id]], part(p) && left(p)]
        : [d.runtime && `${d.runtime} min`, d.year, d.rating && `★ ${(+d.rating).toFixed(1)}`, part(mp) && left(mp)];
      text.replaceChildren(...[
        e?.logo && art(e.logo, '', 'estill' + (p?.done || part(p) ? '' : '.fresh')),
        e && h('h2.etitle', null, e.title || `Episode ${e.e}`),
        h('p.facts', null, facts.filter(Boolean).map((f) => h('span', null, f)),
          !e && genres.length > 0 && h('span.kindof', null, names(genres, (n) => known[n] && (() => More.genre({ kind, id }, n, known[n])), ' · '))),
        (e ? e.plot : d.plot) && h('p.plot', null, e ? e.plot : d.plot),
        !e && credit('Starring', split(d.cast)), !e && credit('Directed by', split(d.director)),
        actions(e || (kind === 'movie' ? undefined : null))
      ].filter(Boolean));
    };

    // ---- the right side ----
    const list = h('div.eps');
    const side = h('aside.dside');
    const askSource = (i) => {
      const e = eps[i];
      if (e.soon) { playEpisode(d, i); return; }
      on = i;
      paint();
      const p = P[e.id];
      side.replaceChildren(...Addons.sources(episode(d, i).ref, epLabel(e), (n) => playEpisode(d, i, part(p) ? p.pos : 0, n), () => { on = -1; paint(); showEps(); drawEps(); }, { anime: d.anime, at: e.at }));
    };
    const pickSeason = h('select', { 'aria-label': 'Season', onchange: (e) => { season = +e.target.value; drawEps(); } }, seasons.map((n) => h('option', { value: String(n), selected: n === season }, n ? [`Season ${n}`, seasonYear(eps, n)].filter(Boolean).join(' · ') : 'Specials')));
    const step = (n) => { const s = seasons[seasons.indexOf(season) + n]; if (s !== undefined) { season = s; pickSeason.value = String(s); drawEps(); } };
    const prevB = h('button.arrow', { 'aria-label': 'Previous season', onclick: () => step(-1) }, icon('left', 16));
    const nextB = h('button.arrow', { 'aria-label': 'Next season', onclick: () => step(1) }, icon('right', 16));
    const markB = h('button.link');
    const drawEps = () => {
      const these = eps.filter((e) => e.s === season);
      const all = these.every((e) => P[e.id]?.done);
      prevB.disabled = season === seasons[0];
      nextB.disabled = season === seasons[seasons.length - 1];
      markB.textContent = all ? 'Mark season unwatched' : 'Mark season watched';
      markB.onclick = () => setWatched(all ? these : these.filter((e) => !e.soon && !e.tba), !all);
      const shown = epQ ? eps.filter((e) => `${e.title} e${e.e}`.toLowerCase().includes(epQ)) : these;
      const keep = list.scrollTop;
      list.replaceChildren(...(shown.length ? shown.map((e) => {
        const i = eps.indexOf(e);
        const p = P[e.id];
        return h('div.eprow' + (i === at ? '.cur' : ''), { 'data-ep': String(i) }, h('button.ep' + (p?.done ? '.seen' : ''), { title: e.plot || null, onclick: () => (d.addon ? askSource(i) : playEpisode(d, i, part(p) ? p.pos : 0)) },
          h('div.ethumb' + (p ? '' : '.fresh'), null, art(e.logo, String(e.e), 'eimg'), p && h('div.pbar', null, h('i', { style: `width:${Math.min(100, p.pos / p.dur * 100)}%` }))),
          h('div.etext', null, h('b', null, `${epQ ? `S${e.s} · ` : ''}${e.e}. ${e.title || 'Episode ' + e.e}`), fillerTag(fill[e.id]), dubTag(d.dubs && dub[e.id]), e.soon || e.tba ? h('p', null, e.tba ? 'No release date yet' : `Comes out ${day(e.soon)}`) : e.plot && h('p', null, e.plot))),
        h('button.tick' + (p?.done ? '.on' : ''), { title: p?.done ? 'Mark unwatched' : 'Mark watched', 'aria-label': `${p?.done ? 'Mark unwatched' : 'Mark watched'}: ${epLabel(e)}`, onclick: () => setWatched([e], !p?.done) }, icon('check', 14)));
      }) : [h('div.empty', null, 'No episodes match.')]));
      list.scrollTop = keep;
      lookSoon();
    };
    const findEp = h('div.sbar', null, h('input', { type: 'search', placeholder: 'Find an episode', 'aria-label': 'Find an episode', oninput: (e) => { epQ = e.target.value.trim().toLowerCase(); drawEps(); } }), markB);
    // Only for an anime where it's turned on, and only for the episodes in view, one after another: the add-ons are asked
    // about each, and they shouldn't be asked too much.
    const asked = new Set();
    let finding = false;
    let settleT;
    const inView = () => { const b = list.getBoundingClientRect(); return [...list.children].filter((r) => { const q = r.getBoundingClientRect(); return r.dataset.ep && q.bottom > b.top && q.top < b.bottom; }).map((r) => eps[+r.dataset.ep]); };
    const dubNote = h('small.dim');
    const dubB = h('button.link', { onclick: async () => { d.dubs = await call('dubs', { id, on: !d.dubs }); dubWord(); drawEps(); } });
    const dubWord = () => { dubB.textContent = d.dubs ? 'Hide dub markers' : 'Show dub markers'; dubNote.textContent = d.dubs && finding ? 'Checking your add-ons…' : ''; };
    const dubBar = d.anime && d.addon && h('div.sbar.dubbar', null, dubNote, h('div.grow'), dubB);
    dubWord();
    const findDubs = async () => {
      if (finding || !dubBar) return;
      while (d.dubs && box.isConnected && list.isConnected) {
        const e = inView().find((e) => !e.soon && !e.tba && !asked.has(e.id));
        if (!e) break;
        asked.add(e.id);
        finding = true;
        dubWord();
        dub[e.id] = await api.call('dubbed', { ref: episode(d, eps.indexOf(e)).ref, at: e.at }).catch(() => null);
        const row = d.dubs && dub[e.id] && [...list.children].find((r) => eps[+r.dataset.ep] === e);
        if (row && !row.querySelector('.dubbed')) (row.querySelector('.filler') || row.querySelector('.etext b')).after(dubTag(true));
      }
      finding = false;
      dubWord();
    };
    const lookSoon = () => { clearTimeout(settleT); settleT = setTimeout(findDubs, 250); };
    list.addEventListener('scroll', lookSoon, { passive: true });
    const showEps = () => side.replaceChildren(...(eps.length ? [h('div.sbar', null, prevB, pickSeason, nextB), findEp, dubBar, list].filter(Boolean) : [h('div.empty', null, d.addon ? 'No episodes are listed for this show.' : 'Your provider lists no episodes for this show.')]));
    if (kind === 'series') showEps();
    else if (d.addon) side.replaceChildren(...Addons.sources({ kind: 'movie', id }, 'Sources', (n) => playMovie(d, part(P[id]) ? P[id].pos : 0, n), null, { anime: d.anime }));

    paint();
    const clip = h('div.pview');
    box.replaceChildren(...[
      d.back && h('img.backdrop', { src: d.back, alt: '', onerror: (e) => e.target.remove() }), clip, h('div.shade'),
      h('div.dinfo', null, h('button.btn.backb', { onclick: close }, icon('left', 16), 'Back'), head, text),
      (kind === 'series' || d.addon) && side
    ].filter(Boolean));
    Preview.on(clip, { id, kind });
    if (eps.length) {
      api.call('fillers', id).then((f) => { if (!box.isConnected || !Object.keys(f).length) return; fill = f; drawEps(); if (on >= 0) paint(); }).catch(() => {});
      drawEps();
      if (scroll != null) list.scrollTop = scroll; else { const c = list.querySelector('.cur'); if (c) list.scrollTop = c.offsetTop - list.offsetTop - (list.clientHeight - c.offsetHeight) / 2; } // scrollIntoView would nudge the whole page as well
    }
    if (sourceFor && sourceFor !== id) { const i = eps.findIndex((e) => e.id === sourceFor); if (i >= 0) askSource(i); }
    refresh = (played) => details(kind, id, season, null, on >= 0 ? eps[on].id : undefined, played ? newest(P) : undefined);
    x.onLeave(() => { Schedule.close(); refresh = null; view.classList.remove('under'); });
  }
  const closeIt = () => { const b = document.querySelector('.details .backb'); if (b) b.click(); return !!b; };
  return { details, close: closeIt, refresh: (played) => { if (!refresh || !document.querySelector('.details')) return false; refresh(played); return true; } };
};
