'use strict';
const App = (() => {
  const $ = (id) => document.getElementById(id);
  const TV = !!window.HomestandTV;
  const view = $('view');
  const sheet = $('sheet');
  const LABEL = { home: 'Home', sports: 'Sports', guide: TV ? 'Live TV' : 'TV Guide', live: 'Channels', vod: 'Movies & TV', mylist: 'Library', search: 'Search', settings: 'Settings' };
  const KIDS = TV ? { vod: 'mylist' } : { guide: 'live', vod: 'mylist' }; // shown indented under their parent, and move with it, unless separated in Settings
  const MOVABLE = TV ? ['guide', 'vod', 'sports'] : ['home', 'sports', 'guide', 'vod', 'search'];
  const loose = () => (S.settings.navLoose || []).filter((x) => Object.values(KIDS).includes(x));
  const child = (id) => (KIDS[id] && !loose().includes(KIDS[id]) ? KIDS[id] : null);
  const parentOf = (c) => Object.keys(KIDS).find((p) => KIDS[p] === c);
  const NAV_ICON = { settings: 'cog', vod: 'movies', mylist: 'lib' };
  let S = { settings: { sources: [], leagues: [], nav: MOVABLE, navHidden: [] }, status: {}, counts: {}, leagues: [], ffmpeg: true };
  let page = 'home';
  let cleanup = []; // run when leaving a page
  let refreshPage = null; // current page's "data changed" hook
  const last = JSON.parse(localStorage.last || '{}'); // last category and sort per section
  // Android writes the page's own memory down late, and not at all when the app is force stopped. So on a TV, how the
  // channels are listed is kept with the settings, which are saved at once.
  const KEPT = TV ? ['gsort', 'guide'] : [];
  const remember = (k, v) => {
    const same = last[k] === v;
    last[k] = v;
    localStorage.last = JSON.stringify(last);
    if (KEPT.includes(k) && !same) api.call('settings:save', { view: Object.fromEntries(KEPT.map((x) => [x, last[x] || ''])) }).catch(() => {});
  };
  const call = (n, a) => api.call(n, a).catch((e) => { toast(e.message); throw e; });

  // ---- navigation ----
  // Saved order, plus anything the saved order doesn't know about yet.
  // Saved order, plus anything it doesn't know about yet. A button just separated from its parent goes right below it.
  const navOrder = () => {
    const all = [...MOVABLE, ...loose()];
    const out = S.settings.nav.filter((x) => all.includes(x));
    for (const x of all) if (!out.includes(x)) { const p = out.indexOf(parentOf(x)); if (p >= 0) out.splice(p + 1, 0, x); else out.push(x); }
    return out;
  };
  const saveNav = async (nav) => { S.settings.nav = nav; drawNav(); await call('settings:save', { nav }); };
  let dragged = null;
  const Profiles = makeProfiles({ call: api.call, state: () => S, apply: (b) => apply(b), sheet, openSheet: (...a) => openSheet(...a) });
  function drawNav() {
    const b = (id, cls = '') => h('button.navb' + cls + (id === page ? '.on' : ''), { 'aria-current': id === page ? 'page' : null, onclick: () => go(id) }, icon(NAV_ICON[id] || id, cls === '.sub' ? 18 : 26), h('span', null, LABEL[id]));
    const list = h('div.navlist', {
      ondragover: (e) => {
        if (!dragged) return;
        e.preventDefault();
        const after = [...list.children].find((g) => g !== dragged && e.clientY < g.getBoundingClientRect().top + g.offsetHeight / 2);
        if (after !== dragged.nextSibling) list.insertBefore(dragged, after || null);
      },
      ondrop: (e) => e.preventDefault()
    }, navOrder().filter((id) => !S.settings.navHidden.includes(id)).map((id) => {
      const g = h('div.navg', {
        draggable: true, 'data-id': id, title: '',
        ondragstart: (e) => { dragged = g; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); requestAnimationFrame(() => g.classList.add('moving')); },
        ondragend: () => {
          dragged = null;
          const shown = [...list.children].map((x) => x.dataset.id);
          saveNav([...shown, ...navOrder().filter((x) => !shown.includes(x))]);
        }
      }, b(id), child(id) && b(child(id), '.sub'));
      return g;
    }));
    $('nav').replaceChildren(h('div.brand', null, h('img', { src: 'logo.png', alt: '' }), h('span', null, 'Homestand')), list, b('settings'), Profiles.button() || '', h('div.grow.dragwin'), h('div.navstatus', null, S.status.text || ''));
  }
  function go(id, arg) {
    if (TV && ['home', 'live', 'search'].includes(id)) id = 'guide'; // the TV has no such pages
    for (const f of cleanup) f();
    cleanup = [];
    refreshPage = null;
    document.querySelector('.details')?.remove();
    if (id === 'order' || id === 'orders') Orders.came(page, id);
    page = id;
    if (id !== 'search' && id !== 'order') searchBox.value = lastSearch = '';
    if (sheet.open) sheet.close();
    drawNav();
    if (id === 'vod' && !S.settings.vodMode) { Addons.choice(); return; }
    const needsList = !S.counts.live && !S.counts.movie && !S.counts.series && (Addons.on() ? ['live', 'guide'] : ['home', 'live', 'guide', 'vod', 'mylist', 'search']).includes(id);
    if (needsList && id !== 'order' && id !== 'orders') welcome(); else PAGES[id](arg);
  }
  const every = (ms, fn) => { const t = setInterval(fn, ms); cleanup.push(() => clearInterval(t)); };
  const grid = (host, o) => { const g = new VirtualGrid(host, o); cleanup.push(() => g.destroy()); return g; };

  function welcome() {
    const loading = S.status.loading;
    const err = Object.values(S.status.errors || {})[0];
    const has = S.settings.sources.length > 0;
    view.replaceChildren(h('div.welcome', null,
      h('h1', null, loading ? 'Loading your playlist' : has ? "Your playlist didn't load" : 'Add your playlist'),
      h('p', null, loading ? S.status.text || 'This can take a minute the first time.' : has ? err || 'Nothing has loaded yet.' : 'Homestand comes with no channels, movies or shows. Add the M3U link or server login from your own TV provider, and everything sorts itself into sections.'),
      loading ? h('div.spin.inline') : h('div.row', null,
        TV && !has && h('button.btn.primary', { onclick: () => Settings.phoneSetup() }, 'Set up from your phone'),
        h('button.btn' + (TV && !has ? '' : '.primary'), { onclick: () => { go('settings', 'lists'); if (!has) editSource(); } }, has ? 'Check playlist settings' : TV ? 'Type it in with the remote' : 'Add playlist'),
        has && h('button.btn', { onclick: () => call('refresh') }, 'Try again'),
        !has && !S.settings.vodMode && h('button.btn', { onclick: () => go('vod') }, 'Set up movies and shows'),
        !has && h('button.btn', { onclick: () => Settings.getSetup() }, 'Copy from another device'),
        !has && h('button.btn', { onclick: () => go('settings', 'backup') }, 'Restore a backup'))));
    refreshPage = () => go(page);
  }

  // ---- cards ----
  const prog = (c) => { const e = c.epg; if (!e) return null; const t = Date.now(); if (e.now && e.now.e > t) return e.now; return e.next && e.next.s <= t ? e.next : null; };
  const pct = (p) => Math.min(100, Math.max(0, (Date.now() - p.s) / (p.e - p.s) * 100)) + '%';

  function star(it) {
    const b = h('button.star' + (it.fav ? '.on' : ''), {
      title: 'Favorite', 'aria-label': `Favorite ${it.name}`, 'aria-pressed': String(!!it.fav),
      onclick: async (e) => {
        e.stopPropagation();
        it.fav = await call('fav', { kind: it.kind, id: it.id });
        b.classList.toggle('on', it.fav);
        b.setAttribute('aria-pressed', String(!!it.fav));
      }
    }, icon('star', 18));
    return b;
  }
  // The TV shows whatever is highlighted in large at the top, so each card says what it is.
  const about = (el, what) => { el.about = what; return el; };
  function channelCard(c, cat) {
    const p = prog(c);
    return about(h('div.chan', null,
      h('button.hit', { 'aria-label': `Watch ${c.name}`, title: c.name, onclick: () => playLive(c, cat) },
        art(c.logo, c.name, 'clogo'),
        h('div.cname', null, c.name),
        h('div.cprog', null, p ? p.t : c.why || 'No guide info'),
        h('div.ctime', null, p ? `${clock(p.s)} – ${clock(p.e)}` : ''),
        p && h('div.pbar', null, h('i', { style: `width:${pct(p)}` }))),
      star(c)), { chan: c, prog: p });
  }
  // opts.tag: say whether it's a movie or a show, for mixed lists
  const posterCard = (it, opts = {}) => about(h('div.poster', null,
    h('button.hit', { title: it.name, onclick: () => details(it.kind, it.id) },
      h('div.pwrap', null, art(it.logo, it.name, 'pimg'), h('span.pplay', null, icon('play', 22))), (it.fresh > 0 || it.coming > 0) && h('span.badge.plus', { 'aria-label': it.fresh > 0 ? `${it.fresh} new` : 'New season' }, it.fresh > 0 ? `+${it.fresh}` : 'New season'), h('div.pname', null, it.name),
      h('div.pyear', null, it.next ? `Next: ${it.next}` : it.coming > 0 ? `Starts ${new Date(it.coming).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : [it.year, opts.tag && it.kind === 'series' ? 'TV show' : '', it.rating ? `★ ${it.rating.toFixed(1)}` : '', it.watched ? 'Watched' : it.caught ? 'Caught up' : ''].filter(Boolean).join(' · '))),
    star(it)), { kind: it.kind, id: it.id, it });
  const posterCard1 = (it) => posterCard(it);
  const tagged = (it) => posterCard(it, { tag: true });
  // Opens the title's page, where Resume is one press away, so there's an episode list to come back to.
  // Caught up, with more to come (wait): grayed out, with the day of the next episode. plus: how many came out since.
  const dueOn = (p) => { if (!p.due) return p.sub ? `${p.sub} · No date yet` : 'No new episode yet'; const d = new Date(p.due); const far = p.due - Date.now() > 300 * 864e5; return `${p.sub} · ${d.toLocaleDateString([], { ...(far ? { year: 'numeric' } : { weekday: 'short' }), month: 'short', day: 'numeric' })}`; };
  const contLine = (p) => (p.wait ? dueOn(p) : p.ref.show ? (p.pos ? p.sub : `Next: ${p.sub}`) : `${hms(p.dur - p.pos)} left`);
  // later: in the row of upcoming shows, where nothing can be played yet, so there's no need to gray them all out.
  const contCard = (p, redraw, later) => about(h('div.cont' + (p.wait && !p.season && !later ? '.wait' : ''), null,
    h('button.hit', { title: p.title, onclick: () => details(p.ref.show ? 'series' : 'movie', p.ref.show || p.ref.id) }, art(p.logo, p.title, 'cimg'),
      p.wait ? h('span.cdue', null, p.due ? dueOn(p).split(' · ').pop() : 'No date yet') : [h('span.cplay', null, icon('play', 24)), h('div.pbar', null, h('i', { style: `width:${p.dur ? p.pos / p.dur * 100 : 0}%` }))],
      (p.season || p.plus > 0) && h('span.badge.plus', { 'aria-label': [p.season && 'New season', p.plus > 0 && `${p.plus} new`].filter(Boolean).join(', ') }, p.season ? 'New season' : `+${p.plus}`), h('div.pname', null, p.title),
      h('div.pyear', null, contLine(p))),
    h('button.star.x', { title: 'Remove from this row. Your place is kept.', 'aria-label': `Remove ${p.title} from this row`, onclick: async () => { await call('hide', p.id); redraw(); } }, icon('close', 14))), { kind: p.kind, id: p.id, it: { name: p.title, logo: p.logo }, note: contLine(p) });

  // Channels opened from a game or the Sports page count as watching sports, for Home's benefit.
  function playLive(c, cat, docked) {
    if (TV) remember('chan', c.id);
    Player.play({ kind: 'live', id: c.id }, { use: page === 'sports' || gameOpen ? 'sports' : 'live', docked, title: c.name, sub: prog(c)?.t || '', logo: c.logo, cat, fav: c.fav, prog: () => prog(c) });
  }
  // pick: the source chosen from an add-on. Left out, the last choice for that title is matched again.
  const playMovie = (m, at, pick) => Player.play({ kind: 'movie', id: m.id, pick, runtime: m.runtime }, { title: m.name, sub: m.year || '', logo: m.logo, art: m.titleArt }, at);
  const epLabel = (e) => `S${e.s} E${e.e}${e.title ? ' · ' + e.title : ''}`;
  function episode(show, i, pick) {
    const e = show.eps[i];
    return e && !e.soon && (pick || !e.tba) && {
      ref: { kind: 'episode', id: e.id, show: show.id, s: e.s, e: e.e, pick, runtime: show.runtime },
      meta: { title: show.name, sub: epLabel(e), logo: show.logo, still: e.logo, art: show.titleArt, next: () => episode(show, i + 1) }
    };
  }
  const playEpisode = (show, i, at, pick) => { const x = episode(show, i, pick); if (x) Player.play(x.ref, x.meta, at); else if (show.eps[i].tba) toast('This episode doesn’t have a release date yet.'); else toast(`This episode comes out ${new Date(show.eps[i].soon).toLocaleDateString([], { dateStyle: 'medium' })}.`); };

  // ---- search box, on every page ----
  let lastSearch = '';
  const searchBox = h('input', {
    type: 'text', placeholder: 'Search movies, shows and channels', 'aria-label': 'Search movies, shows and channels', spellcheck: 'false',
    oninput: debounce(() => { lastSearch = searchBox.value; if (page !== 'search') go('search'); else refreshPage?.(); }, 160),
    onkeydown: (e) => { if (e.key === 'Escape') { searchBox.value = lastSearch = ''; searchBox.blur(); if (page === 'search') go('home'); } }
  });
  $('topbar').append(h('label.pillbox', null, searchBox, icon('search', 20)));

  // ---- banner ----
  // ep: that episode of a show, rather than the one they're up to.
  async function watch(kind, id, ep) {
    const d = await call('details', { kind, id });
    const want = ep ? d.eps.findIndex((e) => e.id === ep) : -1;
    details(kind, id, want >= 0 ? d.eps[want].s : undefined, null, want >= 0 && d.addon && !d.picked ? ep : undefined); // underneath, so leaving the player lands on the title
    if (d.addon && !d.picked) return; // nothing chosen before, so choose now
    if (kind === 'movie') { const p = d.progress[id]; playMovie(d, p && !p.done && p.pos > 20 ? p.pos : 0); return; }
    if (!d.eps.length) { toast('Your provider lists no episodes for this show.'); return; }
    const i = want >= 0 ? want : upTo(d);
    const p = d.progress[d.eps[i].id];
    playEpisode(d, i, p && !p.done && p.pos > 20 ? p.pos : 0);
  }
  // Carry on from the most recent episode, or the one after it if that was finished.
  function upTo(d) {
    const seen = d.eps.map((e, i) => [d.progress[e.id]?.ts || 0, i]).filter((x) => x[0]).sort((a, b) => b[0] - a[0])[0];
    if (!seen) return 0;
    const next = d.eps[seen[1] + 1];
    return d.progress[d.eps[seen[1]].id].done && next && !next.soon && !next.tba ? seen[1] + 1 : seen[1];
  }
  const peeked = new Map();
  const peek = (it) => { if (!peeked.has(it.id)) peeked.set(it.id, api.call('peek', { kind: it.kind, id: it.id }).catch(() => { peeked.delete(it.id); return it; })); return peeked.get(it.id); };
  function hero(items) {
    if (TV) { window.TV?.hero(items); return null; } // the TV's top card shows them
    if (!items.length) return null;
    let at = 0;
    let turn = 0;
    let paused = false;
    const pic = h('div.hpic');
    const clip = h('div.pview'); // a trailer, if those start by themselves
    const text = h('div.htext');
    const segs = items.map((_, i) => h('button.hseg', { 'aria-label': `Show title ${i + 1} of ${items.length}`, onclick: () => show(i) }, h('i')));
    const pauseB = h('button.arrow', { onclick: () => { paused = !paused; paint(); } });
    const el = h('section.hero', { 'aria-label': 'Featured' }, pic, clip, text, h('div.hnav', null,
      h('button.arrow', { 'aria-label': 'Previous title', onclick: () => show(at - 1) }, icon('left', 16)), h('div.hsegs', null, segs),
      h('button.arrow', { 'aria-label': 'Next title', onclick: () => show(at + 1) }, icon('right', 16)), pauseB));
    const paint = () => {
      el.classList.toggle('paused', paused);
      pauseB.replaceChildren(icon(paused ? 'play' : 'pause', 14));
      pauseB.setAttribute('aria-label', paused ? 'Resume slideshow' : 'Pause slideshow');
    };
    // The filling bar is the timer, so pausing it pauses the slideshow.
    for (const s of segs) s.firstChild.addEventListener('animationend', () => show(at + 1));
    async function show(i) {
      at = (i + items.length) % items.length;
      const my = ++turn;
      const it = items[at];
      const d = await peek(it);
      if (my !== turn) return;
      segs.forEach((s) => s.classList.remove('on'));
      void el.offsetWidth; // restart the bar even when only one title is shown
      segs[at].classList.add('on');
      Preview.on(clip, it, (on) => { el.classList.toggle('clipping', on); trailerTurn(segs[at], on); });
      const img = d.back ? h('img' + (turn % 2 ? '' : '.away'), { src: d.back, alt: '', draggable: false }) : h('span');
      img.onerror = () => img.remove();
      img.onload = () => { img.classList.add('in'); setTimeout(() => { while (pic.children.length > 1 && pic.lastChild === img) pic.firstChild.remove(); }, 1500); };
      pic.append(img);
      const name = h('h1', null, d.name);
      if (d.titleArt) { const a = h('img.tart', { src: d.titleArt, alt: d.name, draggable: false }); a.onload = () => name.replaceChildren(a); }
      const list = h('button.round' + (it.fav ? '.on' : ''), { title: 'Library', 'aria-label': 'In your Library', onclick: async () => { it.fav = await call('fav', { kind: it.kind, id: it.id }); list.classList.toggle('on', it.fav); toast(it.fav === 'seen' ? 'In your Library, under Watched' : it.fav ? 'Added to your Library' : 'Removed from your Library'); } }, icon('lib', 22));
      text.replaceChildren(name,
        h('p.facts', null, [d.year, d.runtime && `${d.runtime} min`, d.rating && `★ ${(+d.rating).toFixed(1)}`].filter(Boolean).map((x) => h('span', null, x)), h('span.dim', null, (d.genres || []).slice(0, 3).join(', '))),
        h('p.plot', null, d.plot || ''),
        h('div.row.acts', null, h('button.btn.primary', { onclick: () => watch(it.kind, it.id) }, icon('play', 18), 'Watch'), list,
          h('button.round', { title: 'Details', 'aria-label': `Details for ${d.name}`, onclick: () => details(it.kind, it.id) }, icon('info', 22))));
      peek(items[(at + 1) % items.length]).then((n) => { if (n.back) new Image().src = n.back; });
    }
    paint();
    show(0);
    return el;
  }
  // Recommended titles of one kind, for the card on its own tab: picked from what's been watched, or popular ones when
  // there's nothing to go on or that takes too long (it's then ready for the next visit).
  const recs = new Map();
  async function recommended(kind, popular) {
    let r = recs.get(kind);
    if (!r || Date.now() - r.at > 3600e3) {
      r = { at: Date.now(), list: api.call('pick', { kind, n: 7 }).then((l) => l.map((d) => ({ ...d, fav: d.saved }))).catch(() => []) };
      recs.set(kind, r);
      r.list.then((l) => { if (l.length < 3) recs.delete(kind); });
    }
    const l = await Promise.race([r.list, new Promise((ok) => setTimeout(ok, 4000, []))]);
    return l.length < 3 ? (await popular().catch(() => [])).slice(0, 7) : l;
  }
  // The TV's card keeps its titles between visits, so it's emptied when another tab's are on the way.
  let heroFor = '';
  const heroIs = (k) => { if (TV && heroFor !== k) window.TV?.hero([]); heroFor = k; };
  // Puts that card on a tab. Gives back what goes above the grid: on a PC, the card and the filters under it.
  function recCard(pane, body, bar, kind, popular) {
    const on = !!kind;
    pane.classList.toggle('recs', on);
    pane.classList.toggle('onboard', on && !TV);
    if (!TV && !on) body.before(bar);
    if (!on) return null;
    heroIs(kind);
    const slot = h('div', null, h('section.hero'));
    const above = TV ? null : h('div.recbar', null, slot, bar);
    recommended(kind, popular).then((items) => {
      if (!pane.isConnected || !pane.classList.contains('recs') || (TV ? heroFor !== kind : !above.isConnected)) return;
      const el = hero(items);
      if (!items.length) { pane.classList.remove('recs', 'onboard'); slot.remove(); } else if (el) slot.replaceChildren(el);
      body.dispatchEvent(new Event('scroll'));
    });
    return above;
  }
  const mix = (a, b, from, n) => { const out = []; for (let i = from; out.length < n && (a[i] || b[i]); i++) { if (a[i]) out.push(a[i]); if (b[i] && out.length < n) out.push(b[i]); } return out; };

  // ---- home ----
  function row(name, cards, more) {
    if (!cards.length) return null;
    const strip = h('div.strip', null, cards, TV && more && h('button.morecard', { onclick: more }, icon('right', 26), 'See all'));
    const by = (d) => strip.scrollBy({ left: d * strip.clientWidth * 0.8, behavior: 'smooth' });
    return h('section.hrow', null,
      h('header', null, h('h2', null, name), h('div.grow'),
        h('button.arrow', { 'aria-label': `Scroll ${name} left`, onclick: () => by(-1) }, icon('left', 18)),
        h('button.arrow', { 'aria-label': `Scroll ${name} right`, onclick: () => by(1) }, icon('right', 18)),
        more && h('button.seeall', { onclick: more }, 'See all', icon('right', 16))), strip);
  }
  async function home() {
    if (Now) { Now.page(); return; }
    const games = h('div');
    let banner = null;
    let showGames = false;
    const draw = async () => {
      const d = await call('home');
      const vodOn = d.order.includes('vod');
      if (d.addons && vodOn) { const r = await Addons.homeRows(); d.extra = r; for (const x of r) d[x.c.type === 'movie' ? 'movies' : 'series'] = x.items; }
      if (page !== 'home' || document.querySelector('.details')) return; // closing a title draws this again
      // Groups come in the order this viewer uses them; ones they never touch are left out.
      const groups = { sports: [games], live: [
        row('Favorite channels', d.favLive.map((c) => channelCard(c, '★')), () => { remember('live', '★'); go('live'); }),
        row('Recent channels', d.recent.map((c) => channelCard(c, c.cat)))],
      vod: !vodOn ? [] : [
        row('Your Library', d.favs.map(tagged), () => go('mylist')),
        ...(d.extra ? d.extra.map((x) => row(x.c.title, x.items.map(posterCard1), x.more)) : [
          row(d.votes ? 'Popular movies' : 'Movies', d.movies.map(posterCard1), () => go('vod', 'movie')),
          row(d.votes ? 'Popular TV shows' : 'TV shows', d.series.map(posterCard1), () => go('vod', 'series'))])
      ] };
      showGames = d.order.includes('sports');
      const rows = [row('Continue watching', d.cont.map((p) => contCard(p, draw))), ...d.order.flatMap((k) => groups[k]), row('Upcoming shows', d.later.map((p) => contCard(p, draw, true)))].filter(Boolean);
      if (!rows.length) rows.push(h('div.empty', null, 'Watch something and it shows up here.'));
      const top = view.querySelector('.home')?.scrollTop || 0;
      banner = banner || hero(d.votes && vodOn ? mix(d.movies, d.series, 0, 7) : []);
      view.replaceChildren(h('div.page.home' + (banner ? '.flush' : ''), null, banner, rows));
      view.firstChild.scrollTop = top;
    };
    const live = async () => {
      if (!showGames) return;
      const [list, nets] = await Promise.all([api.call('sports', ymd(new Date())).catch(() => []), api.call('sports:networks').catch(() => ({ redzone: [] }))]);
      const t = Date.now();
      const on = list.filter((g) => g.state === 'in' || (g.state === 'pre' && g.start - t < 3 * 3600e3 && g.start > t - 3600e3)).sort(byState);
      games.replaceChildren(row('Games on now and next', [...(nets.redzone.length && on.some((g) => g.league === 'nfl' && g.state === 'in') ? [redzoneCard(nets.redzone)] : []), ...on.slice(0, 30).map(gameCard)], () => go('sports')) || '');
    };
    refreshPage = draw;
    await draw();
    live();
    every(45000, live);
  }

  // ---- live, movies, shows ----
  function channels() {
    const cats = h('div.catlist');
    const body = h('div.vscroll');
    const heading = h('h1');
    const count = h('span.count');
    let cat = last.live ?? '';
    let q = '';
    let all = [];
    let catQ = '';
    let g = null;
    const show = () => {
      g?.destroy();
      body.scrollTop = 0;
      heading.textContent = cat === '★' ? 'Favorites' : cat || 'All channels';
      g = new VirtualGrid(body, {
        ...(TV ? { minW: 168, height: 128, gap: 12 } : { minW: 200, height: 182, gap: 16 }), render: (c) => channelCard(c, cat || undefined),
        empty: q ? `No channels match “${q}”.` : cat === '★' ? 'Star channels to keep them here.' : 'Your playlist has no channels.',
        fetch: async (offset, limit) => { const r = await api.call('list', { kind: 'live', cat: cat || undefined, q, offset, limit }); count.textContent = r.total.toLocaleString(); return r; }
      });
    };
    const drawCats = () => {
      const item = (name, text, n) => h('button.cat' + (cat === name ? '.on' : ''), { title: text, onclick: () => { cat = name; remember('live', name); drawCats(); show(); } }, h('span', null, text), n != null && h('small', null, n.toLocaleString()));
      const top = cats.scrollTop;
      cats.replaceChildren(item('★', 'Favorites'), item('', 'All channels', S.counts.shown), ...all.filter((c) => c.name.toLowerCase().includes(catQ)).map((c) => item(c.name, c.name, c.count)));
      cats.scrollTop = top;
    };
    const load = async () => {
      all = await call('cats', 'live');
      if (cat && cat !== '★' && !all.some((c) => c.name === cat)) { cat = ''; remember('live', ''); }
      drawCats();
    };
    view.replaceChildren(h('div.split', null,
      h('aside.cats', null, h('input', { type: 'search', placeholder: 'Find a category', 'aria-label': 'Find a category', oninput: (e) => { catQ = e.target.value.toLowerCase(); drawCats(); } }), cats),
      h('div.pane', null, h('header.bar1', null, heading, count, h('div.grow'), areaButton(),
        h('input', { type: 'search', placeholder: 'Filter channels', 'aria-label': 'Filter channels', oninput: debounce((e) => { q = e.target.value.trim(); show(); }, 180) })), body)));
    cleanup.push(() => g?.destroy());
    load().then(show);
    refreshPage = async () => { await load(); g?.refresh(); };
    every(60000, () => g?.refresh());
  }

  // ---- movies and TV ----
  function vod(section) {
    if (Addons.on()) { Addons.page(section); return; }
    const f = { kind: 'board', genre: '', year: '', min: '', cat: '', sort: '', ...last.vod };
    if (f.kind === 'find') f.kind = 'board';
    if (section) Object.assign(f, { genre: '', year: '', min: '', cat: '' }, typeof section === 'string' ? { kind: section } : section);
    const NAME = { vod: 'titles', movie: 'movies', series: 'shows' };
    const body = h('div.vscroll');
    const count = h('span.count');
    const bar = h('div.filters');
    const seg = h('div.seg', { role: 'group', 'aria-label': 'Show' });
    let q = '';
    const title = h('input', { type: 'search', placeholder: 'Filter by title', 'aria-label': 'Filter by title', oninput: debounce((e) => { q = e.target.value.trim(); show(); }, 180) });
    let facets = null;
    let g = null;
    const show = () => {
      remember('vod', f);
      g?.destroy();
      body.scrollTop = 0;
      const sort = f.sort || (facets.votes ? 'hot' : '');
      const plain = facets.votes && ['movie', 'series'].includes(f.kind) && sort === 'hot' && !q && !f.genre && !f.year && !f.min && !f.cat;
      const above = recCard(body.parentElement, body, bar, plain && f.kind, () => api.call('list', { kind: f.kind, sort: 'hot', limit: 7 }).then((r) => r.items));
      g = new VirtualGrid(body, { above,
        ...(TV ? { minW: 140, height: 4 } : { minW: 206, height: 58 }), aspect: 1.5, gap: 26, render: f.kind === 'vod' ? tagged : posterCard1, empty: `No ${NAME[f.kind]} match these filters.`,
        fetch: async (offset, limit) => { const r = await api.call('list', { ...f, sort, q, offset, limit }); count.textContent = `${r.total.toLocaleString()} ${NAME[f.kind]}`; return r; }
      });
    };
    const menu = (key, label, groups) => h('select' + (f[key] && key !== 'sort' ? '.set1' : ''), { 'aria-label': label, onchange: (e) => { f[key] = e.target.value; draw(); show(); } },
      groups.map(([name, opts]) => { const o = opts.map(([v, t]) => h('option', { value: v, selected: v === f[key] }, t)); return name ? h('optgroup', { label: name }, o) : o; }));
    const draw = () => {
      seg.replaceChildren(...[['board', 'Browse'], ['movie', 'Movies'], ['series', 'TV Shows'], ['vod', 'Both'], ...(TV ? [['find', 'Search']] : [])].map(([k, t]) => h('button' + (f.kind === k ? '.on' : ''), { 'aria-pressed': String(f.kind === k), onclick: () => { f.kind = k; load(); } }, t)));
      title.hidden = bar.hidden = f.kind === 'board' || f.kind === 'find';
      if (f.kind === 'board' || f.kind === 'find') { recCard(body.parentElement, body, bar, ''); body.parentElement.classList.toggle('onboard', f.kind === 'board'); heroIs(f.kind); }
      if (f.kind === 'board' || f.kind === 'find') return;
      const n = (x) => `${x.name} (${x.count.toLocaleString()})`;
      const decades = [...new Set(facets.years.map((y) => Math.floor(y.name / 10) * 10))];
      const sorts = [facets.votes && ['hot', 'Popular now'], facets.votes && ['pop', 'Most popular ever'], facets.added && ['new', 'Recently added'], ['year', 'Newest release'], facets.rated && ['top', 'Highest rated'], ['az', 'A to Z'], ['list', 'Playlist order']].filter(Boolean);
      if (!f.sort) f.sort = sorts[0][0];
      const on = f.genre || f.year || f.min || f.cat;
      bar.replaceChildren(...[
        facets.genres.length > 0 && menu('genre', 'Genre', [['', [['', 'Any genre']]], ['', facets.genres.map((x) => [x.name, n(x)])]]),
        facets.years.length > 0 && menu('year', 'Year', [['', [['', 'Any year']]], ['Decades', decades.map((d) => [`${d}s`, `${d}s`])], ['Years', facets.years.map((x) => [String(x.name), n(x)])]]),
        facets.rated && menu('min', 'Rating', [['', [['', 'Any rating'], ['9', '★ 9 and up'], ['8', '★ 8 and up'], ['7', '★ 7 and up'], ['6', '★ 6 and up']]]]),
        facets.cats.length > 1 && menu('cat', 'Category', [['', [['', 'Any category'], ...facets.cats.map((x) => [x.name, n(x)])]]]),
        on && h('button.link', { onclick: () => { Object.assign(f, { genre: '', year: '', min: '', cat: '' }); draw(); show(); } }, 'Clear filters'),
        h('div.grow'), h('label.sortby', null, 'Sort by', menu('sort', 'Sort by', [['', sorts]]))].filter(Boolean));
    };
    // Rows to wander through: what you're on, what's popular, then a row per genre.
    let banner = null;
    const board = async () => {
      g?.destroy();
      g = null;
      count.textContent = '';
      const [fm, fs, lib] = await Promise.all([call('facets', 'movie'), call('facets', 'series'), call('library')]);
      const has = (fc, n) => fc.genres.some((x) => x.name === n && x.count >= 12);
      const hot = fm.votes || fs.votes ? 'hot' : 'new';
      const yr = String(new Date().getFullYear());
      const plan = [['Popular movies', { kind: 'movie' }], ['Popular TV shows', { kind: 'series' }], [`New movies of ${yr}`, { kind: 'movie', year: yr }], [`New shows of ${yr}`, { kind: 'series', year: yr }], ['Top rated shows', { kind: 'series', min: '8', sort: 'pop' }]];
      for (const [k, n, t] of [['movie', 'Action', 'Action movies'], ['series', 'Comedy', 'Comedy shows'], ['movie', 'Thriller', 'Thrillers'], ['series', 'Crime', 'Crime shows'], ['movie', 'Comedy', 'Comedy movies'], ['series', 'Drama', 'Drama shows'], ['movie', 'Horror', 'Horror movies'], ['movie', 'Sci-Fi', 'Sci-fi movies'], ['series', 'Animation', 'Animated shows'], ['movie', 'Animation', 'Animated movies'], ['series', 'Reality-TV', 'Reality TV'], ['movie', 'Documentary', 'Documentaries']]) {
        if (has(k === 'movie' ? fm : fs, n)) plan.push([t, { kind: k, genre: n }]);
      }
      if (!fm.genres.length && !fs.genres.length) for (const c of fm.cats.slice(0, 10)) plan.push([c.name, { kind: 'movie', cat: c.name }]);
      const lists = await Promise.all(plan.map(([, x]) => call('list', { sort: hot, ...x, limit: 24 })));
      if (page !== 'vod' || f.kind !== 'board') return;
      const top = body.scrollTop;
      const svc = S.settings.fetchInfo !== false && await Services.row();
      if (page !== 'vod' || f.kind !== 'board') return;
      banner = banner || (hot === 'hot' ? hero(mix(lists[0].items, lists[1].items, 4, 7)) : null);
      body.replaceChildren(h('div.board', null, banner, row('Continue watching', lib.next.map((p) => contCard(p, board))), svc,
        plan.flatMap(([t, x], i) => [i === 2 && row('Upcoming shows', lib.later.map((p) => contCard(p, board, true))), row(t, lists[i].items.map(posterCard1), () => { Object.assign(f, { genre: '', year: '', min: '', cat: '', sort: '' }, x); load(); })])));
      body.scrollTop = top;
    };
    const load = async (keep) => {
      if (f.kind === 'find') { if (keep) return; g?.destroy(); g = null; count.textContent = ''; draw(); body.parentElement.classList.remove('onboard'); bar.hidden = false; finder(bar, body); return; }
      if (f.kind === 'board') { remember('vod', f); draw(); await board(); return; }
      facets = await call('facets', f.kind);
      if (!facets.genres.some((x) => x.name === f.genre)) f.genre = '';
      if (!facets.cats.some((x) => x.name === f.cat)) f.cat = '';
      if (!facets.rated) f.min = '';
      if (!facets.votes && ['hot', 'pop'].includes(f.sort)) f.sort = '';
      if (!facets.added && f.sort === 'new') f.sort = '';
      draw();
      if (keep && g) g.refresh(); else show();
    };
    view.replaceChildren(h('div.pane.gpane', null,
      h('header.bar1', null, h('h1', null, 'Movies & TV'), seg, count, h('div.grow'),
        title,
        !TV && h('button.btn', { onclick: () => go('mylist') }, icon('lib', 16), 'Library')), bar, body));
    cleanup.push(() => g?.destroy());
    load();
    refreshPage = () => load(true);
  }

  // ---- recent searches, kept on this device; saved once the typing has settled ----
  const recentSearches = () => { try { return JSON.parse(localStorage['searches' + Profiles.own] || '[]').filter((x) => typeof x === 'string'); } catch { return []; } };
  const keepSearch = debounce((q) => {
    q = q.trim();
    const f = q.toLowerCase();
    if (f.length < 2) return;
    const l = recentSearches().filter((x) => { const y = x.toLowerCase(); return y !== f && !f.startsWith(y); }); // "fan" goes once "fantastic" is searched
    localStorage['searches' + Profiles.own] = JSON.stringify([q, ...l].slice(0, 10));
  }, 2500);
  const recentRow = (use) => {
    const l = recentSearches();
    if (!l.length) return null;
    const box = h('section.recentq', null, h('h2', null, 'Recent searches'), h('div.chips', null, l.map((q) => h('button.chip', { onclick: () => use(q) }, icon('search', 14), q)),
      h('button.chip.clearq', { onclick: () => { localStorage['searches' + Profiles.own] = '[]'; box.remove(); } }, 'Clear')));
    return box;
  };
  // Popular titles that match what's typed so far ("fan" finds Fantastic Four), shown first.
  const suggestions = (q) => (Addons.on() ? api.call('vod:suggest', q).catch(() => []) : Promise.resolve([]));

  // The TV's search for movies, shows and anime, inside Movies & TV.
  let lastFind = '';
  let findJump = false; // a voice search: go straight to what it found
  function finder(bar, body) {
    const out = h('div.results');
    let my = 0;
    const use = (q) => { box.value = q; findJump = true; run(); };
    const run = async () => {
      const q = lastFind = box.value.trim();
      const turn = ++my;
      if (q.length < 2) { out.replaceChildren(...[h('div.empty', null, 'Search movies, shows and anime.'), recentRow(use)].filter(Boolean)); return; }
      out.replaceChildren(h('div.spin.inline'));
      const top = suggestions(q);
      // Suggestions come back quickly; show them while the add-ons are still being asked.
      top.then((l) => { if (turn === my && out.isConnected && l.length && out.querySelector(':scope > .spin')) out.replaceChildren(row('Top matches', l.map(posterCard1)), h('div.spin.inline')); });
      const r = await api.call(Addons.on() ? 'vod:search' : 'search', q).catch((e) => ({ movie: [], series: [], errors: [e.message] }));
      const tops = await top;
      const inOrder = await Orders.found(q);
      if (turn !== my || !out.isConnected) return;
      const shown = new Set(tops.map((c) => c.id));
      const plain = (l) => l.filter((i) => !i.anime && !shown.has(i.id)).map(posterCard1);
      const rows = [row('Top matches', tops.map(posterCard1)), row('Watch in order', inOrder.map((c) => Orders.card(c))), row('Movies', plain(r.movie)), row('TV shows', plain(r.series)), row('Anime', [...r.series, ...r.movie].filter((i) => i.anime && !shown.has(i.id)).map(posterCard1))].filter(Boolean);
      out.replaceChildren(...(rows.length ? rows : [h('div.empty', null, r.errors?.length ? `Nothing found. ${r.errors[0]}` : `Nothing matches “${q}”.`)]));
      if (rows.length) keepSearch(q);
      if (findJump) { findJump = false; setTimeout(() => { const hit = out.querySelector('.hit'); if (hit) window.TV?.start(hit); }, 0); }
    };
    const box = h('input.vfind', { type: 'text', placeholder: 'Search movies, shows and anime', 'aria-label': 'Search movies, shows and anime', spellcheck: 'false', oninput: debounce(run, 400) });
    box.value = lastFind;
    bar.replaceChildren(box);
    body.replaceChildren(h('div.board', null, out));
    run();
    if (!findJump) window.TV?.type(box); // a voice search already has its words
  }

  // ---- downloaded, in the Library on the PC ----
  const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(0, Math.round(n / 1e6))} MB`);
  const order = (a, b) => (a.ref.show && a.ref.show === b.ref.show ? a.ref.s - b.ref.s || a.ref.e - b.ref.e : 0);
  let savedList = [];
  // Everything here comes from the PC itself, so it works without a connection. The next episode is the next one downloaded.
  function savedItem(x) {
    return { ref: x.ref, meta: { title: x.title, sub: x.sub, logo: x.pics.logo || x.logo, still: x.pics.still, art: x.pics.art || x.art, next: () => {
      const n = savedList.filter((y) => y.state === 'done' && !y.gone && y.ref.show && y.ref.show === x.ref.show && order(x, y) < 0).sort(order)[0];
      return n ? savedItem(n) : null;
    } } };
  }
  function savedPlay(x) {
    const { ref, meta } = savedItem(x);
    Player.play(ref, meta, x.seen && !x.seen.done && x.seen.pos > 20 ? x.seen.pos : 0);
  }
  const savedWords = (x) => (x.gone ? 'The file is missing. It may have been moved or deleted.' : x.state === 'failed' ? x.error
    : x.state === 'done' ? [bytes(x.size), x.seen && (x.seen.done ? 'Watched' : x.seen.pos > 20 && `${hms(x.seen.dur - x.seen.pos)} left`)].filter(Boolean).join(' · ')
      : [x.state === 'paused' ? 'Paused' : x.state === 'waiting' ? x.why || 'Waiting its turn' : 'Downloading', x.got > 0 && (x.size ? `${bytes(x.got)} of ${bytes(x.size)}` : bytes(x.got))].filter(Boolean).join(' · '));
  function savedView() {
    const el = h('div.dlist');
    const does = (x, what) => api.call('download:do', { id: x.id, what }).catch((e) => toast(e.message));
    const tool = (name, label, fn) => h('button.dbtn', { title: label, 'aria-label': label, onclick: fn }, icon(name, 18));
    let shape = '';
    const show = (list) => {
      savedList = list;
      // Groups a show's episodes, in order, where its newest download is.
      const seen = new Set();
      const rows = list.flatMap((x) => { const k = x.ref.show || x.ref.id; if (seen.has(k)) return []; seen.add(k); return list.filter((y) => (y.ref.show || y.ref.id) === k).sort(order); });
      const now = JSON.stringify(rows.map((x) => [x.id, x.state, x.gone, x.error, Object.keys(x.pics).length, x.seen?.done]));
      if (now !== shape) {
        shape = now;
        el.replaceChildren(...(rows.length ? rows.map((x) => {
          const ready = x.state === 'done' && !x.gone;
          const row = h('div.drow', null,
            h('button.dhit', { disabled: !ready, onclick: () => savedPlay(savedList.find((y) => y.id === x.id) || x) },
              h('span.dart' + (x.pics.still ? '.wide' : ''), null, art(x.pics.still || x.pics.logo || x.logo, x.title, 'dimg'), ready && h('span.pplay', null, icon('play', 20))),
              h('span.dltext', null, h('b', null, x.title), x.sub && h('span', null, x.sub), h('small'), x.state !== 'done' && h('span.pbar', null, h('i')))),
            (x.state === 'going' || x.state === 'waiting') && tool('pause', 'Pause this download', () => does(x, 'pause')),
            x.state === 'paused' && tool('play', 'Carry on downloading', () => does(x, 'resume')),
            x.state === 'failed' && h('button.btn', { onclick: () => does(x, 'resume') }, 'Try again'),
            ready && tool('list', 'Show the file in its folder', () => api.call('download:folder', { id: x.id })),
            tool('close', x.state === 'done' ? 'Delete this download' : 'Cancel this download', () => remove(x)));
          row.dataset.id = x.id;
          return row;
        }) : [h('div.empty', null, 'Movies and episodes you download play here without a connection. While one is playing, open the ⋮ menu and choose “Download this video”.')]));
      }
      for (const row of el.children) {
        const x = list.find((y) => y.id === row.dataset.id);
        if (!x) continue;
        row.querySelector('small').textContent = savedWords(x);
        const bar = row.querySelector('.dltext .pbar i');
        if (bar) bar.style.width = `${x.size ? x.got / x.size * 100 : 0}%`;
      }
    };
    function remove(x) {
      const close = () => sheet.close();
      sheet.replaceChildren(h('h2', null, x.state === 'done' ? 'Delete this download?' : 'Cancel this download?'), h('p', null, `${[x.title, x.sub].filter(Boolean).join(', ')} will be deleted from this PC.`),
        h('div.row', null, h('button.btn.primary', { onclick: () => { close(); does(x, 'remove'); } }, x.state === 'done' ? 'Delete' : 'Cancel download'), h('button.btn', { onclick: close }, 'Keep it')));
      sheet.showModal();
    }
    el.show = show;
    return el;
  }
  let savedOn = null; // the list on screen
  api.on('downloads', (list) => { if (savedOn?.isConnected) savedOn.show(list.map((x) => ({ ...x, seen: savedList.find((y) => y.id === x.id)?.seen }))); });

  // ---- library ----
  const seenWords = (d) => {
    if (d.back?.length) return (d.back.length === 1 ? `${d.back[0]} is back in Saved: there’s more to watch` : `${d.back.length} shows you finished are back in Saved: there’s more to watch`);
    return (d.name ? `Finished ${d.name}. Moved to Watched` : `${d.n} finished title${d.n === 1 ? '' : 's'} moved to Watched in your Library`);
  };
  const SHARP = ['', '720p', '1080p', '1440p', '4K'];
  api.on('opening', ({ copy }) => toast(`That source didn’t open. Trying another${[SHARP[Math.floor(copy.tier)], copy.bytes > 0 && `${(copy.bytes / 1e9).toFixed(1)} GB`].filter(Boolean).map((x, i) => (i ? ', ' : ': ') + x).join('')}`));
  api.on('seen', (d) => {
    toast(seenWords(d));
    if ((page === 'mylist' || (page === 'home' && d.back?.length)) && !document.querySelector('.details') && document.getElementById('player').hidden) refreshPage?.();
  });
  // One row: where to look (Saved, Watched, and what they have of watch orders and downloads), and at the end the one
  // thing that goes with it.
  async function mylist() {
    let shelf = last.shelf || ''; // the starred ones (empty), 'seen': finished, 'orders': the watch orders they follow, or 'down': downloaded
    let only = last.mylist || ''; // of the first two: 'series', 'movie', 'anime' or 'liked'
    if (only === 'saved') { only = ''; if (!last.shelf) shelf = 'down'; } // where downloads were until 1.13
    let more = null;
    const draw = async () => {
      savedList = TV ? [] : await api.call('downloads').catch(() => []);
      if (page !== 'mylist' || document.querySelector('.details')) return;
      const none = { fav: [], liked: [] };
      const d = shelf === 'down' ? await Promise.race([api.call('library').catch(() => none), new Promise((ok) => setTimeout(ok, 1500, none))]) : await call('library');
      if (page !== 'mylist' || document.querySelector('.details')) return;
      const top = view.firstChild?.scrollTop || 0;
      const orders = Addons.on() ? d.orders || [] : [];
      if ((shelf === 'orders' && !orders.length) || (shelf === 'down' && !savedList.length)) shelf = '';
      const grid = h('div.pgrid');
      const down = TV ? null : savedView();
      const tabs = [['', 'Saved'], ['seen', 'Watched'], orders.length > 0 && ['orders', 'Watch orders'], savedList.length > 0 && ['down', 'Downloaded']].filter(Boolean);
      const seg = h('div.seg', { role: 'group', 'aria-label': 'Show' }, tabs.map(([k, t]) => h('button' + (shelf === k ? '.on' : ''), { 'aria-pressed': String(shelf === k), onclick: (e) => {
        if (shelf === k) return;
        shelf = k;
        remember('shelf', k);
        for (const b of seg.children) { b.classList.toggle('on', b === e.currentTarget); b.setAttribute('aria-pressed', String(b === e.currentTarget)); }
        paint();
      } }, t)));
      const kind = h('div.kinds', { role: 'group', 'aria-label': 'Show only' });
      const kindB = ([k, t]) => h('button', { value: k, onclick: () => { if (only === k) return; only = k; remember('mylist', k); paint(); } }, t);
      const every = h('button.btn', { onclick: () => go('orders') }, 'See all');
      const folder = h('button.btn', { title: 'Where new downloads are kept', onclick: async () => { const p = await call('download:folder', { choose: true }); toast(`New downloads go to ${p}`); } }, 'Change folder');
      const againB = h('button.round.again', { title: 'Look for finished titles, and for new seasons, now', 'aria-label': 'Refresh', onclick: async () => {
        againB.disabled = true;
        againB.classList.add('busy');
        const r = await call('seen:refresh').catch(() => null);
        if (r) toast(r.n || r.back.length ? seenWords(r) : 'Everything is up to date');
        if (!againB.isConnected) return;
        const mine = !document.activeElement || document.activeElement === document.body || document.activeElement === againB;
        await draw();
        if (TV && mine) window.TV?.start(view.querySelector('.again'));
      } }, icon('again', 20));
      const all = { '': d.fav, seen: d.seen || [] };
      const paint = () => {
        const here = all[shelf]; // only the first two hold titles
        againB.hidden = shelf !== 'seen';
        kind.hidden = !here;
        every.hidden = shelf !== 'orders';
        folder.hidden = shelf !== 'down';
        if (down) down.hidden = shelf !== 'down'; // the TV has no downloads
        grid.hidden = shelf === 'down';
        savedOn = shelf === 'down' ? down : null;
        more?.disconnect();
        if (savedOn) { down.show(savedList); return; }
        if (!here) { grid.replaceChildren(...orders.map((c) => Orders.card(c))); return; }
        const kinds = [['', 'All'], ['series', 'TV shows'], ['movie', 'Movies'], (here.some((q) => q.anime) || only === 'anime') && ['anime', 'Anime'], (d.liked.length > 0 || only === 'liked') && ['liked', 'Liked']].filter(Boolean);
        if (kinds.map((x) => x[0]).join() !== [...kind.children].map((b) => b.value).join()) kind.replaceChildren(...kinds.map(kindB)); // otherwise the same buttons stay, with the remote's highlight on them
        for (const b of kind.children) { b.classList.toggle('on', b.value === only); b.setAttribute('aria-pressed', String(b.value === only)); }
        const list = only === 'liked' ? d.liked.filter((x) => (!TV && !shelf) || here.some((y) => y.id === x.id)) : here.filter((x) => !only || (only === 'anime' ? x.anime : x.kind === only && !x.anime));
        // Shows with new episodes float to the top.
        if (!shelf) list.sort((a, b) => (b.fresh || 0) - (a.fresh || 0));
        // A long history is drawn a piece at a time, as it's scrolled to.
        const add = () => { const el = list.splice(0, 90).map(tagged); grid.append(...el); if (list.length) more.observe(el[el.length - 1]); };
        more = new IntersectionObserver((seen) => { if (!seen.some((s) => s.isIntersecting)) return; more.disconnect(); add(); }, { root: null, rootMargin: '800px' });
        grid.replaceChildren();
        if (list.length) add();
        else grid.append(h('div.empty', null, only === 'liked' ? 'Titles you like or love show up here.' : only && here.length ? 'Nothing of this kind here.' : shelf ? 'Movies and shows you finish go here by themselves.' : 'Add a movie or show to your Library and it stays here, with the episode you’re on.',
          !here.length && !shelf && !only && h('div', null, h('button.btn', { onclick: () => go('vod') }, 'Browse movies & TV'))));
      };
      paint();
      view.replaceChildren(h('div.page.lib', null, h('header.bar1', null, h('h1', null, 'Library'), seg, h('div.grow'), againB, kind, every, folder), grid, down || '')); // what's being watched is on Home and in Movies & TV
      view.firstChild.scrollTop = top;
    };
    refreshPage = draw;
    await draw();
  }

  // ---- guide ----
  const HALF = 1800e3;
  let guideTo = null; // on the TV: puts the guide's highlight on the channel that's playing
  let guideFind = null, findLater = ''; // on the TV: a channel search said out loud
  // ---- which channels to list ----
  const areaText = () => { const a = S.settings.area || {}; return a.show === 'cable' ? (a.place ? `${a.place} cable` : 'US cable') : a.show === 'us' ? (a.place ? `US + ${a.place}` : 'US channels') : 'All channels'; };
  const areaButton = () => h('button.btn', { title: 'Choose which channels to list', onclick: areaSheet }, icon('pin', 16), areaText());
  async function areaSheet() {
    const cur = { show: 'all', place: '', ...S.settings.area };
    const list = await call('places');
    const opt = (v, label, hint) => h('label.pickrow', null, h('input', { type: 'radio', name: 'show', value: v, checked: cur.show === v, onchange: () => { cur.show = v; city.hidden = v === 'all'; } }), h('div', null, h('b', null, label), h('small', null, hint)));
    // Every city with local stations, in a list that scrolls. Typing narrows it down.
    const names = h('div.citylist', { role: 'listbox', 'aria-label': 'Cities' });
    const paintCities = () => {
      const q = input.value.trim().toLowerCase().replace(/,/g, '');
      const hits = list.filter((p) => !q || p.name.toLowerCase().includes(q) || p.name.toLowerCase() === cur.place.toLowerCase());
      names.replaceChildren(...(hits.length ? hits.map((p) => h('button.cityopt' + (p.name === input.value ? '.on' : ''), { type: 'button', role: 'option', onclick: () => { input.value = p.name; bad.textContent = ''; paintCities(); } }, h('span', null, p.name), h('small', null, `${p.count} station${p.count === 1 ? '' : 's'}`))) : [h('p.dim', null, 'No city by that name has local stations in your playlist.')]));
    };
    const input = h('input', { type: 'text', value: cur.place, placeholder: 'Houston TX', spellcheck: 'false', autocomplete: 'off', oninput: paintCities });
    const city = h('div.field', null, h('span', null, 'Your city, for local stations'), input, names, h('small', null, 'Pick from the list, or type to narrow it down. Leave it empty to hide local stations.'));
    city.hidden = cur.show === 'all';
    const bad = h('p.bad', { role: 'alert' });
    paintCities();
    requestAnimationFrame(() => names.querySelector('.on')?.scrollIntoView({ block: 'center' }));
    openSheet(h('h2', null, 'My channels'), h('p.dim', null, 'This changes the guide, channel list and search. Sports still checks every channel for games.'),
      opt('cable', 'Cable lineup', 'One copy of each network in a typical US cable package, plus your local stations.'),
      opt('us', 'All US channels', 'Everything from the US, plus your local stations.'),
      opt('all', 'Everything', 'Every channel in your playlist.'), city, bad,
      h('button.btn.primary', { onclick: async () => {
        const want = input.value.trim().toLowerCase().replace(/,/g, '').replace(/\s+/g, ' ');
        const hit = list.find((p) => p.name.toLowerCase() === want) || (want && list.filter((p) => p.name.toLowerCase().startsWith(want)).length === 1 && list.find((p) => p.name.toLowerCase().startsWith(want)));
        if (want && !hit && cur.show !== 'all') { bad.textContent = `No local stations found for “${input.value.trim()}”. Pick a city from the list.`; return; }
        apply(await call('area', { show: cur.show, place: hit ? hit.name : '' }));
        remember('guide', '');
        remember('live', '');
        sheet.close();
        go(page);
      } }, 'Show these channels'));
  }

  // ---- guide: picture and details on top, channels down the side, time across ----
  function guide() {
    const SPAN = 3 * 3600e3;
    const ROW = TV ? Math.round(innerHeight * 0.074) : 62; // on a TV the grid is sized by the screen
    const floor = (t) => Math.floor(t / HALF) * HALF;
    let from = floor(Date.now());
    let cat = last.guide ?? '';
    let g = null;
    let at = { row: 0, t: Date.now() }; // where the arrow keys are
    const body = h('div.vscroll');
    const head = h('div.ghead');
    const line = h('i.gline');
    const cats = h('div.gcats', { 'aria-label': 'Groups' });
    const info = h('div.ginfo');
    const screen = h('div.gscreen', null, icon('live', 34), h('span', null, 'Pick a channel to watch it here'));
    const pos = (t) => (t - from) / SPAN * 100;
    const FIND = '@find:'; // the TV's search is a group whose channels depend on what's typed
    const finding = () => cat.startsWith(FIND);
    // On the TV the channels can be in number order, A to Z, or with favorites first. Each group keeps the choice.
    const SORTS = [['', 'Number'], ['az', 'A to Z'], ['fav', 'Favorites first']];
    const sortName = () => (SORTS.find(([v]) => v === (last.gsort || '')) || SORTS[0])[1];
    const sortB = TV && h('button.btn.gsort', { onclick: () => {
      const i = SORTS.findIndex(([v]) => v === (last.gsort || ''));
      remember('gsort', SORTS[(i + 1) % SORTS.length][0]);
      sortB.lastChild.textContent = sortName();
      make();
      setTimeout(() => sortB.focus(), 0);
    } }, icon('sort', 16), h('span', null, sortName()));
    const box = TV && h('input.gfind', { type: 'text', hidden: true, placeholder: 'Search channels, or what’s on now', 'aria-label': 'Search channels, or what’s on now', spellcheck: 'false', oninput: debounce(() => { if (finding()) { cat = FIND + box.value.trim(); make(); } }, 250) });

    const describe = (c, p) => {
      const on = p && p.s <= Date.now() && p.e > Date.now();
      if (TV) { info.classList.remove('fade'); void info.offsetWidth; info.classList.add('fade'); }
      info.replaceChildren(h('p.gwhere', null, art(c.logo, c.name.slice(0, 4), 'glogo'), h('span', null, [c.num || '', c.name].filter(Boolean).join('  ')), TV && c.fav && icon('star', 18)),
        h('h1', null, p ? p.t : c.name),
        p ? h('p.gwhen', null, `${clock(p.s)} – ${clock(p.e)}`, h('span', null, `${Math.round((p.e - p.s) / 60000)} min`), on && h('div.pbar', null, h('i', { style: `width:${pct(p)}` })), on && h('span', null, `${Math.max(1, Math.round((p.e - Date.now()) / 60000))} min left`)) : h('p.gwhen', null, 'No guide info for this channel'),
        h('p.gdesc', null, (p && p.d) || ''));
    };
    // First press tunes the preview; pressing the channel you're on goes full screen.
    const tune = (c) => {
      if (TV && window.Live.guideOver()) { if (Player.active()?.ref.id !== c.id) playLive(c, cat || undefined); window.Live.closeGuide(); mark(); return; }
      if (Player.active()?.ref.id === c.id) { Player.full(); return; }
      playLive(c, cat || undefined, true);
      mark();
    };
    // Start on what's on now, so arrow keys work straight away, but never steal focus from something in use.
    const settle = async () => {
      for (let n = 0; n < 20 && page === 'guide'; n++) {
        const el = document.activeElement;
        if (el && el !== document.body && el !== view && !cats.contains(el)) return;
        if (!cats.contains(el) && focusRow(0, Date.now())) return;
        if (cats.contains(el)) return;
        await new Promise((ok) => setTimeout(ok, 50));
      }
    };
    // Choosing a group on the TV puts its panel away and carries on in the grid.
    const intoGrid = async () => { const start = make.n; for (let n = 0; n < 100 && g.total == null && make.n === start; n++) await new Promise((ok) => setTimeout(ok, 30)); for (let n = 0; n < 100 && page === 'guide' && cats.contains(document.activeElement) && !focusRow(0, Date.now()); n++) await new Promise((ok) => setTimeout(ok, 50)); };
    const mark = () => { const id = Player.active()?.ref.id; for (const r of body.querySelectorAll('.grow1')) r.classList.toggle('tuned', r.dataset.id === id); };

    const paintHead = () => {
      const now = Date.now();
      const day = (t, o) => new Date(t).toLocaleDateString([], { weekday: 'short', ...o });
      const slot = (t) => (TV && new Date(t).getHours() === 0 && new Date(t).getMinutes() === 0 ? `${day(t)} ` : '') + clock(t);
      head.replaceChildren(h('div.gday', null, day(from, { month: 'short', day: 'numeric' }), TV && from <= now && h('b', null, clock(now))),
        h('div.gtimes', null, Array.from({ length: SPAN / HALF }, (_, i) => h('span', null, slot(from + i * HALF)))));
      line.hidden = now < from || now > from + SPAN;
      line.style.setProperty('--x', pos(now) / 100);
    };
    const render = (c, i) => {
      const see = (p) => () => { at = { row: i, t: p ? Math.max(p.s, from) + 1 : at.t }; describe(c, p); };
      const cells = c.progs.filter((p) => p.e > from && p.s < from + SPAN).map((p) => {
        const a = Math.max(p.s, from);
        const b = Math.min(p.e, from + SPAN);
        const on = p.s <= Date.now() && p.e > Date.now();
        const b1 = h('button.gp' + (on ? '.on' : '') + (p.e <= Date.now() ? '.past' : '') + (window.Remind?.has(Remind.progKey(c, p)) ? '.remind' : ''), {
          style: `left:${pos(a)}%;width:calc(${(b - a) / SPAN * 100}% - 4px)`, 'data-s': String(p.s), 'data-e': String(p.e), 'aria-label': `${p.t}, ${clock(p.s)} to ${clock(p.e)}, ${c.name}`,
          onfocus: see(p), onmouseenter: see(p), onclick: () => (p.s > Date.now() ? programme(c, p) : tune(c))
        }, h('b', null, p.t));
        b1.prog = p;
        return b1;
      });
      const now = c.progs.find((p) => p.s <= Date.now() && p.e > Date.now());
      // On the TV a hole in the listings is something to highlight too, so OK still plays the channel.
      if (TV && cells.length) {
        const all = [...cells];
        let end = from;
        for (const b of [...all, null]) {
          const s = b ? Math.max(from, +b.dataset.s) : from + SPAN;
          if (s - end > 4 * 60e3) {
            const gap = h('button.gp.none', { style: `left:${pos(end)}%;width:calc(${(s - end) / SPAN * 100}% - 4px)`, 'data-s': String(end), 'data-e': String(s), 'aria-label': `No guide info, ${c.name}`, onfocus: see(null), onclick: () => tune(c) }, 'No info');
            if (b) cells.splice(cells.indexOf(b), 0, gap); else cells.push(gap);
          }
          if (b) end = Math.max(end, +b.dataset.e);
        }
      }
      const el = h('div.grow1' + (Player.active()?.ref.id === c.id ? '.tuned' : ''), { 'data-id': c.id, 'data-i': String(i) },
        h('button.gchan', { onfocus: see(now), onmouseenter: see(now), onclick: () => tune(c), 'aria-label': `Watch ${c.name}` }, h('span.gnum', null, c.num || ''), art(c.logo, c.name.slice(0, 5), 'glogo'), h('span.gname', null, c.name)),
        h('div.gprogs', null, cells.length ? cells : h('button.gp.none', { style: 'left:0;width:calc(100% - 4px)', 'data-s': String(from), 'data-e': String(from + SPAN), onfocus: see(null), onmouseenter: see(null), onclick: () => tune(c) }, 'No guide info')));
      el.chan = c; // for the TV's menu
      el.now = now;
      return el;
    };
    const make = (row = 0) => {
      make.n = (make.n || 0) + 1;
      g?.destroy();
      body.scrollTop = aim = 0;
      at = { row, t: Date.now() };
      paintHead();
      let first = true;
      g = new VirtualGrid(body, {
        single: true, height: ROW, gap: 4, render, empty: cat === '★' ? (TV ? 'Hold OK on a channel to add it to your favorites.' : 'Star channels to see them here.') : finding() ? (cat === FIND ? 'Press OK on the box above and type a channel or a show.' : 'No channels match.') : 'No channels here.',
        fetch: async (offset, limit) => {
          const x = await api.call('guide', { cat: cat || undefined, offset, limit, from, to: from + SPAN, sort: TV ? last.gsort || '' : undefined });
          if (first && !row && x.rows[0]) { first = false; const c = x.rows[0]; describe(c, c.progs.find((p) => p.s <= Date.now() && p.e > Date.now())); }
          return { total: x.total, items: x.rows };
        }
      });
    };
    const shift = async (n) => { from = n ? Math.max(floor(Date.now()) - 3 * 3600e3, from + n * HALF) : floor(Date.now()); paintHead(); await g.refresh(); };

    // Arrow keys move around the grid, like a TV remote.
    const focusRow = (row, t) => {
      const el = body.querySelector(`.grow1[data-i="${row}"]`);
      if (!el) return false;
      const cells = [...el.querySelectorAll('.gp')];
      (cells.find((x) => +x.dataset.s <= t && +x.dataset.e > t) || cells.find((x) => +x.dataset.s > t) || cells[cells.length - 1])?.focus({ preventScroll: true });
      return true;
    };
    // The TV's list glides, and keeps one more row in sight than the one highlighted.
    let aim = 0; // where it's scrolling to
    const reach = async (to, t, chan) => {
      const mine = make.n;
      const pause = () => new Promise((ok) => setTimeout(ok, 30));
      for (let n = 0; n < 200 && g.total == null; n++) await pause();
      if (mine !== make.n || !g.total) return false;
      to = Math.min(to, g.total - 1);
      const step = ROW + 4;
      const tall = body.clientHeight;
      // A held button moves the list at once with each step; gliding would fall behind and carry on after letting go.
      const held = performance.now() - (reach.at || 0) < 260;
      reach.at = performance.now();
      let top = aim;
      // One row stays in sight above the highlight and two below, so it's never at the very edge (some TVs crop it).
      if ((to - 1) * step < top) top = (to - 1) * step;
      else if ((to + 3) * step + 4 > top + tall) top = Math.ceil(((to + 3) * step + 4 - tall) / step) * step; // whole rows at the top
      top = Math.max(0, Math.min(top, Math.ceil((g.total * step + 8 - tall) / step) * step));
      const near = !held && Math.abs(top - body.scrollTop) < step * 4 && body.querySelector(`.grow1[data-i="${to}"]`);
      aim = top;
      if (near) body.scrollTo({ top, behavior: 'smooth' }); else { body.scrollTop = top; g.draw(); }
      for (let n = 0; n < 200 && mine === make.n; n++) {
        const r = body.querySelector(`.grow1[data-i="${to}"]`);
        if (r) { if (chan) r.querySelector('.gchan').focus({ preventScroll: true }); else focusRow(to, t); at.t = t; return true; }
        await pause(); // that part of the list is still loading
      }
      return false;
    };
    const paintCats = () => { for (const b of cats.children) b.classList.toggle('on', b.dataset.v === (finding() ? FIND : cat)); if (box) box.hidden = !finding(); };
    // Highlights a channel: the one playing, else the last one watched. Looks in its own group, then in all of them.
    const toChannel = async (want) => {
      if (!last.chan && !Player.active()) remember('chan', (await api.call('tv:recent').catch(() => []))[0]?.id || '');
      const id = (Player.active()?.ref.kind === 'live' && Player.active().ref.id) || last.chan;
      const where = (c) => (id ? api.call('tv:where', { cat: c || undefined, id, sort: last.gsort || '' }).catch(() => -1) : -1);
      let to = want ?? cat;
      let row = await where(to);
      if (row < 0 && id && to) { const r = await where(''); if (r >= 0) { to = ''; row = r; } }
      if (page !== 'guide') return;
      if (to !== cat || !g) { cat = to; paintCats(); make(Math.max(0, row)); }
      if (document.querySelector('dialog[open]')) return;
      await reach(Math.max(0, row), Date.now());
      mark();
      // What was on last starts again in the preview.
      if (row >= 0 && !Player.active()) { clearTimeout(toChannel.t); toChannel.t = setTimeout(() => { const c = body.querySelector(`.grow1[data-id="${CSS.escape(id)}"]`)?.chan; if (c && page === 'guide' && !Player.active() && !document.hidden) tune(c); }, 250); }
    };
    // A search said out loud: the words go in the box, and the highlight onto what it found.
    const findNow = (text) => { box.value = text; cat = FIND + text.trim(); paintCats(); make(); intoGrid(); };
    if (TV) { cleanup.push(() => { clearTimeout(toChannel.t); guideTo = null; guideFind = null; }); guideTo = toChannel; guideFind = findNow; }
    const keys = async (e) => {
      const el = document.activeElement;
      const row = el?.closest?.('.grow1');
      if (!row || !body.contains(row)) return;
      const i = +row.dataset.i;
      const onChan = el.classList.contains('gchan');
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp' || e.key === 'PageDown') {
        if (TV) {
          e.preventDefault();
          e.stopPropagation();
          const by = { ArrowUp: -1, ArrowDown: 1, PageUp: -6, PageDown: 6 }[e.key];
          reach(Math.abs(by) === 1 ? (i + by + g.total) % g.total : Math.max(0, Math.min(g.total - 1, i + by)), at.t, onChan); // past either end it comes round again
          return;
        }
        const to = Math.max(0, Math.min(g.total - 1, i + { ArrowUp: -1, ArrowDown: 1, PageUp: -6, PageDown: 6 }[e.key]));
        e.preventDefault();
        e.stopPropagation();
        const t = at.t;
        const y = to * (ROW + 4);
        if (y < body.scrollTop) body.scrollTop = y;
        else if (y + ROW + 8 > body.scrollTop + body.clientHeight) body.scrollTop = y + ROW + 8 - body.clientHeight;
        g.draw();
        for (let n = 0; n < 20; n++) {
          const r = body.querySelector(`.grow1[data-i="${to}"]`);
          if (r) { if (onChan) r.querySelector('.gchan').focus({ preventScroll: true }); else focusRow(to, t); at.t = t; return; }
          await new Promise((ok) => setTimeout(ok, 30)); // that part of the list is still loading
        }
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        const right = e.key === 'ArrowRight';
        if (onChan) { if (right) row.querySelector('.gp')?.focus({ preventScroll: true }); else cats.querySelector('.on')?.focus(); return; }
        const next = right ? el.nextElementSibling : el.previousElementSibling;
        if (next) { next.focus({ preventScroll: true }); return; }
        if (!right && from <= floor(Date.now())) { row.querySelector('.gchan').focus({ preventScroll: true }); return; }
        const t = right ? from + SPAN + 1 : from - 1;
        await shift(right ? 2 : -2);
        focusRow(i, t);
      }
    };
    body.addEventListener('keydown', keys);
    body.addEventListener('wheel', (e) => { if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); wheel(Math.sign(e.deltaX || e.deltaY)); } }, { passive: false });
    const wheel = debounce((d) => shift(d), 60);
    cats.addEventListener('keydown', (e) => {
      const el = document.activeElement;
      const to = { ArrowDown: el.nextElementSibling || (TV && cats.firstElementChild), ArrowUp: el.previousElementSibling || (TV && cats.lastElementChild) }[e.key];
      if (to) { e.preventDefault(); to.focus(); }
      if (TV && e.key === 'ArrowRight') { e.preventDefault(); if (g.total) reach(at.row, Date.now()); else if (!box.hidden) box.focus(); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); focusRow(+(body.querySelector('.grow1')?.dataset.i || 0), Date.now()); }
    });

    view.replaceChildren(h('div.tv', null,
      h('div.gtop1', null, info, screen, sortB),
      !TV && h('div.gbar', null, areaButton(), h('div.grow'),
        h('button.btn', { onclick: () => shift(-2), 'aria-label': 'Earlier' }, icon('left', 16)), h('button.btn', { onclick: () => shift(0) }, 'Now'), h('button.btn', { onclick: () => shift(2), 'aria-label': 'Later' }, icon('right', 16))),
      S.status.guideError && !S.status.guideAt ? h('p.note', null, `The TV guide didn't load: ${S.status.guideError}`) : null,
      h('div.gmain', null, cats, h('div.ggridw', null, box, head, h('div.gbody', null, body, line)))));
    const loadCats = async () => {
      const list = await call('cats', 'live');
      if (cat && cat !== '★' && !finding() && !list.some((c) => c.name === cat)) cat = '';
      if (TV) { await tvCats(list); return; }
      cats.replaceChildren(...[['★', 'Favorites'], ['', 'All channels'], ...list.map((c) => [c.name, c.name])].map(([v, t]) => h('button.cat' + (v === cat ? '.on' : ''), {
        title: t, onclick: (e) => { cat = v; remember('guide', v); for (const b of cats.children) b.classList.remove('on'); e.currentTarget.classList.add('on'); make(); if (TV) intoGrid(); }
      }, h('span', null, t))));
    };
    const tvCats = async (list) => {
      const off = await api.call('tv:hidden').catch(() => []);
      cats.replaceChildren(...[['★', 'Favorites'], ['', 'All channels'], ...list.map((c) => [c.name, c.title || c.name]), [FIND, 'Search']].map(([v, t]) => h('button.cat', {
        'data-v': v, onclick: () => {
          cat = v === FIND ? FIND + box.value.trim() : v;
          if (v !== FIND) remember('guide', v);
          paintCats();
          make();
          if (v === FIND) window.TV.type(box); else intoGrid();
        }
      }, v === FIND && icon('search', 18), h('span', null, t))),
      h('button.cat.pickarea', { onclick: areaSheet }, icon('pin', 18), h('span', null, areaText())),
      off.length ? h('button.cat.pickarea', { onclick: () => window.Live.hiddenList() }, icon('eye-off', 18), h('span', null, `Hidden channels (${off.length})`)) : '');
      paintCats();
    };
    loadCats().then(() => { if (TV) { if (findLater) { const t = findLater; findLater = ''; findNow(t); } else toChannel(); return; } make(); settle(); });
    Player.setDock(screen);
    cleanup.push(() => { g?.destroy(); Player.setDock(null); });
    refreshPage = async () => { const inCats = cats.contains(document.activeElement) && document.activeElement.dataset.v; await loadCats(); if (TV && inCats !== false) cats.querySelector(`[data-v="${inCats || ''}"]`)?.focus(); if (TV) renew(); else g?.refresh(); };
    const renew = () => {
      const held = body.contains(document.activeElement) && document.activeElement;
      const onChan = held && held.classList.contains('gchan');
      if (Date.now() - from > HALF && Date.now() - from < 2 * HALF) from = floor(Date.now());
      paintHead();
      const { row, t } = at;
      g?.refresh().then(() => {
        if (!held || page !== 'guide') return;
        if (onChan) body.querySelector(`.grow1[data-i="${row}"] .gchan`)?.focus({ preventScroll: true }); else focusRow(row, t);
      });
    };
    every(30000, renew);
  }
  function openSheet(...kids) {
    sheet.replaceChildren(h('button.arrow.sheetx', { 'aria-label': 'Close', onclick: () => sheet.close() }, icon('close', 16)), ...kids.filter(Boolean));
    if (!sheet.open) sheet.showModal();
  }
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
  // The TV can be reminded when a program or game starts (tv-remind.js).
  const remindBtn = (make) => {
    if (!window.Remind) return null;
    const r = make();
    if (!(r.s > Date.now())) return null;
    const b = h('button.btn', { onclick: () => { const on = Remind.toggle(r); Remind.said(on, r); b.replaceChildren(icon('bell', 18), on ? 'Cancel reminder' : 'Remind me'); sheet.addEventListener('close', () => refreshPage?.(), { once: true }); } }, icon('bell', 18), Remind.has(r.key) ? 'Cancel reminder' : 'Remind me');
    return b;
  };
  const programme = (c, p) => openSheet(h('h2', null, p.t), h('p.dim', null, `${c.name} · ${new Date(p.s).toLocaleDateString([], { weekday: 'long' })}, ${clock(p.s)} – ${clock(p.e)}`),
    p.d && h('p', null, p.d), h('div.row', null, h('button.btn', { onclick: () => { sheet.close(); playLive(c); } }, 'Watch this channel now'), remindBtn(() => Remind.forProg(c, p))));

  // ---- sports ----
  const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const ORDER = { in: 0, pre: 1, post: 2 };
  const byState = (a, b) => ORDER[a.state] - ORDER[b.state] || a.start - b.start;
  function gameCard(g) {
    const when = g.state === 'pre' ? clock(g.start) : g.detail;
    return about(h('button.game.' + g.state, { onclick: () => gameSheet(g) },
      h('div.gtop', null, h('span', null, g.leagueName), h('span.gstate', null, window.Remind?.has(Remind.gameKey(g)) && icon('bell', 14), when)),
      g.teams.length ? g.teams.map((t) => h('div.team' + (g.state === 'post' && !t.win ? '.lost' : ''), null, art(t.logo, t.abbr, 'tlogo'),
        h('span.tname', null, t.rank ? h('small', null, t.rank + ' ') : null, t.name), h('b', null, t.score || (g.state === 'pre' ? h('small', null, t.rec) : ''))))
        : h('div.evname', null, g.name),
      h('div.gnet', null, g.note || g.nets.slice(0, 3).join(', '))), { game: g, when });
  }
  const liveRow = (c, note) => h('button.drow', { onclick: () => { sheet.close(); playLive(c, c.cat); } }, art(c.logo, c.name.slice(0, 3), 'dlogo'),
    h('div', null, h('b', null, c.name), h('small', null, note)), icon('play', 16));
  function redzoneCard(list) {
    const [c, ...rest] = list;
    return h('div.rz', null,
      h('button.hit', { onclick: () => playLive(c, c.cat) }, h('span.rzname', null, 'RedZone'), h('span', null, 'Every touchdown, every Sunday afternoon game'), h('span.rzplay', null, icon('play', 14), 'Watch')),
      rest.length > 0 && h('button.link', { onclick: () => openSheet(h('h2', null, 'RedZone channels'), h('p.dim', null, 'Try another one if a feed is down.'), h('div.chanlist', null, list.map((x) => liveRow(x, prog(x)?.t || x.cat)))) }, `${rest.length} more`));
  }
  let gameOpen = false;
  sheet.addEventListener('close', () => setTimeout(() => { gameOpen = false; }));
  async function gameSheet(g) {
    gameOpen = true;
    const box = h('div.chanlist', null, h('div.spin.inline'));
    const title = g.teams.length ? g.teams.map((t) => t.full).join(' vs. ') : g.name;
    openSheet(h('h2', null, title), h('p.dim', null, [g.leagueName, g.state === 'pre' ? `${new Date(g.start).toLocaleDateString([], { weekday: 'long' })} ${clock(g.start)}` : g.detail, g.nets.join(', ')].filter(Boolean).join(' · ')),
      g.state === 'pre' && remindBtn(() => Remind.forGame(g)), box);
    const item = (c) => liveRow(c, [c.why, prog(c)?.t].filter(Boolean).join(' · '));
    let sig = null;
    const show = async (checking, at) => {
      const list = await call('sports:channels', g).catch(() => []);
      if (!box.isConnected) return;
      const now = JSON.stringify([checking, list.map((c) => c.id + c.why)]);
      if (now === sig) return; // leave it alone while someone is choosing
      sig = now;
      const best = list.filter((c) => c.exact);
      const rest = list.filter((c) => !c.exact);
      const none = !S.counts.live ? 'Add a playlist in Settings to watch from here.'
        : checking ? '' : `None of your channels look like a match${g.state === 'pre' ? ' yet' : ''}. Your provider usually adds game channels shortly before the start.${at ? ` Last checked ${clock(at)}.` : ''}`;
      box.replaceChildren(...(best.length ? [h('h3', null, 'Watch on'), ...best.map(item)] : []), ...(rest.length ? [h('h3', null, best.length ? 'Might also have it' : 'Might have it'), ...rest.map(item)] : []),
        ...(checking ? [h('p.dim.srcwait', { role: 'status' }, h('i.spin.tiny'), 'Checking for new game channels…')] : []), ...(list.length || !none ? [] : [h('p.dim', null, none)]));
    };
    // The channels here may be hours old, and tonight's games get theirs at the last minute.
    const soon = S.counts.live && g.state !== 'post' && g.start - Date.now() < 12 * 3600e3;
    await show(soon);
    if (!soon) return;
    const f = await api.call('sports:fresh').catch(() => ({}));
    await show(false, f.at);
  }
  // Which sports to follow, and the channels that don't belong to one. Each device keeps its own choice.
  function sportsSheet() {
    const s = S.settings;
    const before = JSON.stringify([s.leagues, s.sportsExtra]);
    const chips = (key, all) => h('div.sportpick', null, all.map((l) => {
      const b = h('button.btn.sport', { 'aria-pressed': String(s[key].includes(l.id)), onclick: async () => {
        const on = !s[key].includes(l.id);
        s[key] = on ? [...s[key], l.id] : s[key].filter((q) => q !== l.id);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
        await call('settings:save', { [key]: s[key] });
      } }, icon('check', 14), l.name);
      b.classList.toggle('on', s[key].includes(l.id));
      return b;
    }));
    openSheet(h('h2', null, 'Choose your sports'), h('p.dim', null, 'Games, scores and the channels along the top follow what you pick here.'), chips('leagues', S.leagues),
      h('h3.pickhead', null, 'Also show'), chips('sportsExtra', S.sportsExtras), h('button.btn.primary', { onclick: () => sheet.close() }, 'Done'));
    sheet.addEventListener('close', () => { if (page === 'sports' && before !== JSON.stringify([s.leagues, s.sportsExtra])) go('sports'); }, { once: true });
  }

  function sports() {
    api.call('used', 'sports');
    let day = new Date();
    let only = '';
    let games = [];
    let nets = null; // the networks and RedZone feeds, once found
    const pinned = h('div.pinned');
    const days = h('div.days');
    const chips = h('div.chips');
    const body = h('div.games');
    const paint = () => {
      days.replaceChildren(...Array.from({ length: 9 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() + i - 1);
        return h('button.day' + (ymd(d) === ymd(day) ? '.on' : ''), { onclick: () => { day = d; games = []; body.replaceChildren(h('div.spin.inline')); paint(); load(); } },
          h('small', null, d.toLocaleDateString([], { weekday: 'short' })), i === 1 ? 'Today' : d.toLocaleDateString([], { month: 'short', day: 'numeric' }));
      }));
      const have = [...new Map(games.map((g) => [g.league, g.leagueName]))];
      if (only && !have.some(([id]) => id === only)) only = '';
      chips.replaceChildren(...[['', 'All'], ...have].map(([id, n]) => h('button.chip' + (only === id ? '.on' : ''), { onclick: () => { only = id; paint(); list(); } }, n)));
    };
    const list = () => {
      const show = games.filter((g) => !only || g.league === only).sort(byState);
      const part = (name, st) => { const l = show.filter((g) => g.state === st); return l.length ? [h('h2', null, name), h('div.ggrid', null, l.map(gameCard))] : []; };
      // RedZone sits in the NFL tab for anyone who hasn't pinned it to the top.
      const zone = only === 'nfl' && nets && !nets.redzone.length && nets.feeds?.length ? [h('div.strip.rzrow', null, redzoneCard(nets.feeds))] : [];
      body.replaceChildren(...zone, ...(show.length ? [...part('Live now', 'in'), ...part('Coming up', 'pre'), ...part('Final', 'post')] : [h('div.empty', null, 'No games on this day in the leagues you follow.')]));
    };
    const load = async (silent) => {
      const want = ymd(day);
      try {
        const r = await api.call('sports', want);
        if (page !== 'sports' || want !== ymd(day)) return;
        games = r;
        paint();
        list();
      } catch (e) { if (!silent) body.replaceChildren(h('div.empty', null, e.message)); }
    };
    view.replaceChildren(h('div.page.sports', null, h('header.bar1', null, h('h1', null, 'Sports'), h('div.grow'), h('button.btn', { onclick: sportsSheet }, icon('cog', 16), 'Choose your sports')), pinned, days, chips, body));
    body.replaceChildren(h('div.spin.inline'));
    const pins = async () => {
      const n = await api.call('sports:networks').catch(() => null);
      if (!n || page !== 'sports') return;
      const first = !nets;
      nets = n;
      if (first && only === 'nfl') list();
      const x = pinned.querySelector('.strip')?.scrollLeft || 0;
      pinned.replaceChildren(...[...(n.redzone.length ? [redzoneCard(n.redzone)] : []), n.networks.length > 0 && h('div.strip.nets', null, n.networks.map((c) => h('button.net', { title: c.name, onclick: () => playLive(c, c.cat) },
        art(c.logo, c.label, 'nlogo'), h('b', null, c.label), h('small', null, prog(c)?.t || ''))))].filter(Boolean));
      if (pinned.querySelector('.strip')) pinned.querySelector('.strip').scrollLeft = x;
    };
    pins();
    refreshPage = pins;
    every(60000, pins);
    paint();
    load();
    api.call('sports:fresh').catch(() => {}); // get today's game channels ready before a game is opened
    every(30000, () => { if (ymd(day) === ymd(new Date()) && !Player.isFull()) load(true); });
  }

  // ---- search ----
  function search() {
    const out = h('div.results');
    const run = async () => {
      const q = lastSearch;
      if (q.trim().length < 2) { out.replaceChildren(...[h('div.empty', null, 'Search channels, what’s on now, movies and shows.'), recentRow((x) => { searchBox.value = lastSearch = x; run(); })].filter(Boolean)); return; }
      const top = suggestions(q.trim());
      let tops = [];
      const inOrder = await Orders.found(q.trim());
      const r = await call('search', q);
      if (q !== lastSearch || page !== 'search') return;
      top.then((l) => { tops = l; if (q === lastSearch && page === 'search' && l.length && out.querySelector(':scope > .spin')) paint({ movie: [], series: [] }, true); });
      // Channels are found at once; add-ons have to be asked, so wait for a pause in the typing.
      const paint = (vods, waiting) => {
        const shown = new Set(tops.map((c) => c.id));
        const rows = [row('Watch in order', inOrder.map((c) => Orders.card(c))), row('Top matches', tops.map(posterCard1)), row('On now', r.on.map((c) => channelCard(c, c.cat))), row('Channels', r.live.map((c) => channelCard(c, c.cat))), row('Movies', vods.movie.filter((i) => !shown.has(i.id)).map(posterCard1)), row('TV shows', vods.series.filter((i) => !shown.has(i.id)).map(posterCard1))].filter(Boolean);
        if (rows.length && !waiting) keepSearch(q);
        if (waiting) rows.push(h('div.spin.inline'));
        out.replaceChildren(...(rows.length ? rows : [h('div.empty', null, vods.errors?.length ? `Nothing found. ${vods.errors[0]}` : `Nothing matches “${q.trim()}”.`)]));
      };
      if (!Addons.on()) { paint(r); return; }
      paint({ movie: [], series: [] }, true);
      await new Promise((ok) => setTimeout(ok, 350));
      if (q !== lastSearch || page !== 'search') return;
      const found = await api.call('vod:search', q.trim()).catch((e) => ({ movie: [], series: [], errors: [e.message] }));
      tops = await top;
      if (q === lastSearch && page === 'search') paint(found);
    };
    view.replaceChildren(h('div.page', null, out));
    searchBox.value = lastSearch;
    searchBox.focus();
    refreshPage = run;
    run();
  }

  // ---- settings ----
  const apply = (b) => { S = b; drawNav(); };

  function editSource(x) {
    let type = x ? x.type : 'm3u';
    const field = (label, props, hint) => { const i = h('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', ...props }); return Object.assign(h('label.field', null, h('span', null, label), i, hint && h('small', null, hint)), { input: i }); };
    const name = field('Name', { value: x?.name || '', placeholder: 'My TV' });
    const host = field('Server address', { value: x?.host || '', placeholder: 'http://example.com:8080' });
    const user = field('Username', { value: x?.username || '' });
    const pass = field('Password', { type: 'password', placeholder: x?.hasPassword ? 'Saved. Type to replace it.' : '' });
    const epgU = field('TV guide link (optional)', { value: x?.epgUrl || '', placeholder: 'Found automatically when the playlist includes one' });
    const ua = field('User agent (optional)', { value: x?.userAgent || '' }, 'Only needed if your provider asks for a specific one.');
    const links = h('div.links');
    const addLink = (u = '', kind = 'auto') => links.append(h('div.linkrow', null, h('input', { type: 'text', value: u, placeholder: 'https://…', 'aria-label': 'Playlist link', spellcheck: 'false' }),
      h('select', { 'aria-label': 'What this link contains' }, [['auto', 'Detect'], ['live', 'Live TV'], ['movie', 'Movies'], ['series', 'TV shows']].map(([v, t]) => h('option', { value: v, selected: v === kind }, t)))));
    if (x?.urls?.length) x.urls.forEach((u) => addLink(u.url, u.kind)); else addLink();
    const m3u = h('div', null, h('p.dim', null, 'If your provider gives separate links for live TV, movies and shows, add each one.'), links, h('button.link', { type: 'button', onclick: () => addLink() }, 'Add another link'));
    const xt = h('div', null, host, user, pass);
    const seg = h('div.chips');
    const draw = () => {
      seg.replaceChildren(...[['m3u', 'Playlist link (M3U)'], ['xtream', 'Server login (Xtream)']].map(([v, t]) => h('button.chip' + (type === v ? '.on' : ''), { type: 'button', onclick: () => { type = v; draw(); } }, t)));
      m3u.hidden = type !== 'm3u';
      xt.hidden = type !== 'xtream';
    };
    draw();
    const bad = h('p.bad', { role: 'alert' });
    const submit = async (e) => {
      e.preventDefault();
      const body = {
        id: x?.id, type, name: name.input.value, epgUrl: epgU.input.value, userAgent: ua.input.value, host: host.input.value, username: user.input.value, password: pass.input.value,
        urls: [...links.children].map((r) => ({ url: r.children[0].value, kind: r.children[1].value }))
      };
      try { apply(await api.call('source:save', body)); sheet.close(); go('settings', 'lists'); } catch (er) { bad.textContent = er.message; }
    };
    let armed = false;
    const remove = x && h('button.btn', {
      type: 'button', onclick: async () => {
        if (!armed) { armed = true; remove.textContent = 'Click again to remove'; remove.classList.add('danger'); return; }
        apply(await call('source:remove', x.id));
        sheet.close();
        go('settings', 'lists');
      }
    }, 'Remove');
    openSheet(h('form', { onsubmit: submit }, h('h2', null, x ? 'Edit playlist' : 'Add playlist'), seg, name, m3u, xt, h('details', null, h('summary', null, 'More options'), epgU, ua), bad,
      h('div.row', null, h('button.btn.primary', { type: 'submit' }, 'Save playlist'), remove)));
    name.input.focus();
  }

  const Sources = makeLooks({ state: () => S, save: (p) => Settings.save(p), phoneSetup: () => Settings.phoneSetup() });
  const Addons = makeAddons({
    Sources, view, call, go, finder, Profiles, Orders: () => Orders, Services: () => Services, sheet, openSheet, apply: (b) => apply(b), remember, last, row, contCard, posterCard: posterCard1, hero, heroIs, recCard, mix, extra: () => Now?.pickButton(),
    state: () => S, setRefresh: (f) => { refreshPage = f; }, onLeave: (f) => cleanup.push(f)
  });
  const More = makeMore({ view, Addons: () => Addons, posterCard: posterCard1, tagged, details: (...a) => details(...a), onLeave: (f) => cleanup.push(f) });
  const Services = makeServices({ More, row, hero, peek, posterCard: posterCard1 });
  const Orders = makeOrders({ view, call, go, watch, Addons: () => Addons, details: (...a) => details(...a), page: () => page, setRefresh: (f) => { refreshPage = f; } });
  const Title = makeTitle({
    view, call, go, Addons, More, playMovie, playEpisode, episode, epLabel, upTo,
    page: () => page, state: () => S, refreshPage: () => refreshPage?.(), onLeave: (f) => cleanup.push(f)
  });
  const details = Title.details;
  // Looks that depend on settings: subtitles in the player, and spoiler blur.
  function styled() {
    document.body.classList.toggle('blurnew', !!S.settings.blurNew);
    document.body.classList.toggle('light', !TV && !!S.settings.light);
    Player.restyle(S.settings);
  }
  const Settings = makeSettings({
    Sources, view, call, go, Addons, Profiles, openSheet, sheet, remember, last, apply, navOrder, saveNav, areaText, areaSheet, editSource, LABEL, KIDS, child, loose, styled,
    state: () => S, setRefresh: (f) => { refreshPage = f; }
  });
  const ZOOMS = [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75];
  function zoom(by) {
    const i = ZOOMS.reduce((b, z, n) => (Math.abs(z - S.settings.zoom) < Math.abs(ZOOMS[b] - S.settings.zoom) ? n : b), 0);
    const z = by ? ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + by))] : 1;
    Settings.save({ zoom: z });
    toast(`Interface size ${Math.round(z * 100)}%`);
  }
  const Now = !TV && window.makeNow ? window.makeNow({
    view, call, go, row, last, Profiles, contCard, channelCard, tagged, gameCard, gameSheet, redzoneCard, byState, ymd, prog, peek, watch, details, remember, every, sheet, openSheet,
    page: () => page, state: () => S, setRefresh: (f) => { refreshPage = f; }, onLeave: (f) => cleanup.push(f)
  }) : null;
  const PAGES = { home, live: channels, guide, sports, vod, mylist, search, settings: Settings.page, order: Orders.page, orders: Orders.all };

  // ---- app-wide ----
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && (e.key === 'k' || e.key === 'f')) { e.preventDefault(); if (Player.isFull()) Player.key({ key: 'Escape' }); go('search'); return; }
    if (e.ctrlKey && ['+', '=', '-', '_', '0'].includes(e.key)) { e.preventDefault(); zoom(e.key === '0' ? 0 : e.key === '-' || e.key === '_' ? -1 : 1); return; }
    if (sheet.open || e.ctrlKey || e.altKey || e.metaKey) return;
    if (Preview.press(e.key)) { e.preventDefault(); return; }
    if (Trailer.info().open && (e.key === 'Escape' || (e.key !== 'Enter' && e.key !== 'Tab' && e.target.tagName !== 'INPUT'))) { if (Trailer.press(e.key)) e.preventDefault(); return; }
    if (Player.key(e)) { e.preventDefault(); return; }
    if (e.key === 'F11') { e.preventDefault(); api.call('fullscreen'); }
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) Title.close(); // Esc closes the window on top first
  });
  const had = () => (S.counts.live || 0) + (S.counts.movie || 0) + (S.counts.series || 0);
  const changed = debounce(() => { if (!Player.isFull() && !document.querySelector('.details') && !Preview.info().focus) refreshPage?.(); }, 250);
  api.on('status', (d) => {
    const before = had();
    const sig = JSON.stringify([S.status.loading, S.status.errors, S.status.guideAt, S.status.factsAt, S.counts]);
    S.status = d.status;
    S.counts = d.counts;
    const t = document.querySelector('.navstatus');
    if (t) t.textContent = d.status.text || '';
    // A TV's phone setup stays open while the playlist loads behind it; the page starts afresh when it closes.
    if (sheet.open && sheet.querySelector(TV ? '.linkcode, .copied' : '.copied')) return; // so does the word that a setup was copied here
    if (!before && had() && view.querySelector('.welcome:not(.choose)')) { go(page); return; }
    if (sig !== JSON.stringify([S.status.loading, S.status.errors, S.status.guideAt, S.status.factsAt, S.counts])) changed();
    else if (!had() && S.status.loading) { const p = document.querySelector('.welcome p'); if (p) p.textContent = S.status.text; }
  });
  api.on('cursor', (c) => document.body.classList.toggle('near', c.near));
  // The player has nothing to go on for this title (first time, or last time's source is gone).
  function chooseSource(ref) {
    if (!['home', 'vod', 'mylist', 'search', 'order'].includes(page)) go('vod');
    details(ref.show ? 'series' : 'movie', ref.show || ref.id, ref.s, null, ref.id);
  }
  // Back from the player: show updated progress and "continue watching".
  // Where the app opens: on a TV, the page chosen in Settings. Movies & TV always starts at Browse, whichever tab was used last.
  const OPENS = ['guide', 'vod', 'sports', 'mylist'];
  const opens = () => (OPENS.includes(S.settings.opens) ? S.settings.opens : S.settings.vodMode ? 'vod' : 'guide');
  function start() {
    if (TV) { remember('vod', { ...last.vod, kind: 'board' }); remember('addons', { ...last.addons, view: 'board', key: '', genre: '' }); }
    go(TV ? opens() : 'home');
  }
  function resumed() {
    if (Title.refresh(true)) return;
    if (page === 'home' || page === 'mylist' || page === 'order') setTimeout(() => refreshPage?.(), 60);
  }

  api.call('boot').then((b) => { S = b; for (const k of KEPT) if (typeof b.settings.view?.[k] === 'string') last[k] = b.settings.view[k]; styled(); if (b.profiles.ask) { drawNav(); Profiles.ask(start); } else start(); if (!b.ffmpeg) toast('ffmpeg is missing. See Settings.'); });
  return { openSheet, OPENS, get opens() { return opens(); }, get updates() { return !!S?.updates; }, get offers() { return S?.settings.updates !== false; }, playLive, resumed, start, watch, details, programme, art, get page() { return page; }, refresh: () => refreshPage?.(), toChannel: (cat) => { if (!guideTo) return false; guideTo(cat); return true; },
    findChannel: (text) => { if (guideFind) guideFind(text); else { findLater = text; go('guide'); } },
    findTitle: (text) => { lastFind = text; findJump = true; go('vod', 'find'); }, chooseSource, peek, leaveOrder: () => Orders.leave(), playFrom: (d, i) => { const p = d.progress[d.eps[i].id]; playEpisode(d, i, p && !p.done && p.pos > 20 ? p.pos : 0); }, go, save: (p) => Settings.save(p), get settings() { return S.settings; } };
})();
