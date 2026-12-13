'use strict';
const App = (() => {
  const $ = (id) => document.getElementById(id);
  const view = $('view');
  const sheet = $('sheet');
  const LABEL = { home: 'Home', sports: 'Sports', guide: 'TV Guide', live: 'Channels', vod: 'Movies & TV', mylist: 'My List', search: 'Search', settings: 'Settings' };
  const CHILD = { guide: 'live', vod: 'mylist' }; // shown indented under their parent, and move with it
  const MOVABLE = ['home', 'sports', 'guide', 'vod', 'search'];
  const NAV_ICON = { settings: 'cog', vod: 'movies', mylist: 'star' };
  let S = { settings: { sources: [], leagues: [], nav: MOVABLE, navHidden: [] }, status: {}, counts: {}, leagues: [], ffmpeg: true };
  let page = 'home';
  let cleanup = []; // run when leaving a page
  let refreshPage = null; // current page's "data changed" hook
  const last = JSON.parse(localStorage.last || '{}'); // last category and sort per section
  const remember = (k, v) => { last[k] = v; localStorage.last = JSON.stringify(last); };
  const call = (n, a) => api.call(n, a).catch((e) => { toast(e.message); throw e; });

  // ---- navigation ----
  // Saved order, plus anything the saved order doesn't know about yet.
  const navOrder = () => [...S.settings.nav.filter((x) => MOVABLE.includes(x)), ...MOVABLE.filter((x) => !S.settings.nav.includes(x))];
  const saveNav = async (nav) => { S.settings.nav = nav; drawNav(); await call('settings:save', { nav }); };
  let dragged = null;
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
      }, b(id), CHILD[id] && b(CHILD[id], '.sub'));
      return g;
    }));
    $('nav').replaceChildren(h('div.brand', null, h('img', { src: 'logo.png', alt: '' }), h('span', null, 'Homestand')), list, h('div.grow.dragwin'), b('settings'), h('div.navstatus', null, S.status.text || ''));
  }
  function go(id, arg) {
    for (const f of cleanup) f();
    cleanup = [];
    refreshPage = null;
    page = id;
    if (id !== 'search') searchBox.value = lastSearch = '';
    if (sheet.open) sheet.close();
    drawNav();
    const needsList = !S.counts.live && !S.counts.movie && !S.counts.series && ['home', 'live', 'guide', 'vod', 'mylist', 'search'].includes(id);
    if (needsList) welcome(); else PAGES[id](arg);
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
        h('button.btn.primary', { onclick: () => { go('settings'); if (!has) editSource(); } }, has ? 'Check playlist settings' : 'Add playlist'),
        has && h('button.btn', { onclick: () => call('refresh') }, 'Try again'))));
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
        b.setAttribute('aria-pressed', String(it.fav));
      }
    }, icon('star', 18));
    return b;
  }
  function channelCard(c, cat) {
    const p = prog(c);
    return h('div.chan', null,
      h('button.hit', { 'aria-label': `Watch ${c.name}`, title: c.name, onclick: () => playLive(c, cat) },
        art(c.logo, c.name, 'clogo'),
        h('div.cname', null, c.name),
        h('div.cprog', null, p ? p.t : c.why || 'No guide info'),
        h('div.ctime', null, p ? `${clock(p.s)} – ${clock(p.e)}` : ''),
        p && h('div.pbar', null, h('i', { style: `width:${pct(p)}` }))),
      star(c));
  }
  // opts.tag: say whether it's a movie or a show, for mixed lists
  const posterCard = (it, opts = {}) => h('div.poster', null,
    h('button.hit', { title: it.name, onclick: () => details(it.kind, it.id) },
      h('div.pwrap', null, art(it.logo, it.name, 'pimg'), h('span.pplay', null, icon('play', 22))), it.fresh > 0 && h('span.badge', null, `${it.fresh} new`), h('div.pname', null, it.name),
      h('div.pyear', null, it.next ? `Next: ${it.next}` : [it.year, opts.tag && it.kind === 'series' ? 'TV show' : '', it.rating ? `★ ${it.rating.toFixed(1)}` : '', it.watched ? 'Watched' : ''].filter(Boolean).join(' · '))),
    star(it));
  const posterCard1 = (it) => posterCard(it);
  const tagged = (it) => posterCard(it, { tag: true });
  const contCard = (p, redraw) => h('div.cont', null,
    h('button.hit', { title: p.title, onclick: () => resume(p) }, art(p.logo, p.title, 'cimg'),
      h('span.cplay', null, icon('play', 24)), h('div.pbar', null, h('i', { style: `width:${p.dur ? p.pos / p.dur * 100 : 0}%` })), h('div.pname', null, p.title),
      h('div.pyear', null, p.ref.show ? (p.pos ? p.sub : `Next: ${p.sub}`) : `${hms(p.dur - p.pos)} left`)),
    h('button.star.x', { title: 'Remove from this row. Your place is kept.', 'aria-label': `Remove ${p.title} from this row`, onclick: async () => { await call('hide', p.id); redraw(); } }, icon('close', 14)));

  function playLive(c, cat, docked) {
    Player.play({ kind: 'live', id: c.id }, { docked, title: c.name, sub: prog(c)?.t || '', logo: c.logo, cat, fav: c.fav, prog: () => prog(c) });
  }
  const playMovie = (m, at) => Player.play({ kind: 'movie', id: m.id }, { title: m.name, sub: m.year || '', logo: m.logo }, at);
  const epLabel = (e) => `S${e.s} E${e.e}${e.title ? ' · ' + e.title : ''}`;
  function episode(show, i) {
    const e = show.eps[i];
    return e && {
      ref: { kind: 'episode', id: e.id, show: show.id },
      meta: { title: show.name, sub: epLabel(e), logo: show.logo, next: () => episode(show, i + 1) }
    };
  }
  const playEpisode = (show, i, at) => { const x = episode(show, i); Player.play(x.ref, x.meta, at); };
  async function resume(p) {
    if (!p.ref.show) { Player.play(p.ref, { title: p.title, sub: p.sub, logo: p.logo }, p.pos); return; }
    const d = await call('details', { kind: 'series', id: p.ref.show });
    const i = d.eps.findIndex((e) => e.id === p.ref.id);
    if (i < 0) toast('That episode is no longer in your playlist.'); else playEpisode(d, i, p.pos);
  }

  // ---- search box, on every page ----
  let lastSearch = '';
  const searchBox = h('input', {
    type: 'text', placeholder: 'Search movies, shows and channels', 'aria-label': 'Search movies, shows and channels', spellcheck: 'false',
    oninput: debounce(() => { lastSearch = searchBox.value; if (page !== 'search') go('search'); else refreshPage?.(); }, 160),
    onkeydown: (e) => { if (e.key === 'Escape') { searchBox.value = lastSearch = ''; searchBox.blur(); if (page === 'search') go('home'); } }
  });
  $('topbar').append(h('label.pillbox', null, searchBox, icon('search', 20)));

  // ---- banner ----
  async function watch(kind, id) {
    const d = await call('details', { kind, id });
    if (kind === 'movie') { const p = d.progress[id]; playMovie(d, p && !p.done && p.pos > 20 ? p.pos : 0); return; }
    if (!d.eps.length) { toast('Your provider lists no episodes for this show.'); return; }
    const i = upTo(d);
    const p = d.progress[d.eps[i].id];
    playEpisode(d, i, p && !p.done && p.pos > 20 ? p.pos : 0);
  }
  // Carry on from the most recent episode, or the one after it if that was finished.
  function upTo(d) {
    const seen = d.eps.map((e, i) => [d.progress[e.id]?.ts || 0, i]).filter((x) => x[0]).sort((a, b) => b[0] - a[0])[0];
    if (!seen) return 0;
    return d.progress[d.eps[seen[1]].id].done && d.eps[seen[1] + 1] ? seen[1] + 1 : seen[1];
  }
  const peeked = new Map();
  const peek = (it) => { if (!peeked.has(it.id)) peeked.set(it.id, api.call('peek', { kind: it.kind, id: it.id }).catch(() => { peeked.delete(it.id); return it; })); return peeked.get(it.id); };
  function hero(items) {
    if (!items.length) return null;
    let at = 0;
    let turn = 0;
    let paused = false;
    const pic = h('div.hpic');
    const text = h('div.htext');
    const segs = items.map((_, i) => h('button.hseg', { 'aria-label': `Show title ${i + 1} of ${items.length}`, onclick: () => show(i) }, h('i')));
    const pauseB = h('button.arrow', { onclick: () => { paused = !paused; paint(); } });
    const el = h('section.hero', { 'aria-label': 'Featured' }, pic, text, h('div.hnav', null,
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
      const img = d.back ? h('img', { src: d.back, alt: '', draggable: false }) : h('span');
      img.onerror = () => img.remove();
      img.onload = () => { img.classList.add('in'); setTimeout(() => { while (pic.children.length > 1 && pic.lastChild === img) pic.firstChild.remove(); }, 700); };
      pic.append(img);
      const name = h('h1', null, d.name);
      if (d.titleArt) { const a = h('img.tart', { src: d.titleArt, alt: d.name, draggable: false }); a.onload = () => name.replaceChildren(a); }
      const list = h('button.round' + (it.fav ? '.on' : ''), { title: 'My List', 'aria-label': 'My List', onclick: async () => { it.fav = await call('fav', { kind: it.kind, id: it.id }); list.classList.toggle('on', it.fav); toast(it.fav ? 'Added to My List' : 'Removed from My List'); } }, icon('star', 22));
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
  const mix = (a, b, from, n) => { const out = []; for (let i = from; out.length < n && (a[i] || b[i]); i++) { if (a[i]) out.push(a[i]); if (b[i] && out.length < n) out.push(b[i]); } return out; };

  // ---- home ----
  function row(name, cards, more) {
    if (!cards.length) return null;
    const strip = h('div.strip', null, cards);
    const by = (d) => strip.scrollBy({ left: d * strip.clientWidth * 0.8, behavior: 'smooth' });
    return h('section.hrow', null,
      h('header', null, h('h2', null, name), h('div.grow'),
        h('button.arrow', { 'aria-label': `Scroll ${name} left`, onclick: () => by(-1) }, icon('left', 18)),
        h('button.arrow', { 'aria-label': `Scroll ${name} right`, onclick: () => by(1) }, icon('right', 18)),
        more && h('button.seeall', { onclick: more }, 'See all', icon('right', 16))), strip);
  }
  async function home() {
    const games = h('div');
    let banner = null;
    const draw = async () => {
      const d = await call('home');
      if (page !== 'home') return;
      const rows = [
        row('Continue watching', d.cont.map((p) => contCard(p, draw)), () => go('mylist')), games,
        row('Favorite channels', d.favLive.map((c) => channelCard(c, '★')), () => { remember('live', '★'); go('live'); }),
        row('Recent channels', d.recent.map((c) => channelCard(c, c.cat))),
        row('My List', d.favs.map(tagged), () => go('mylist')),
        row(d.votes ? 'Popular movies' : 'Movies', d.movies.map(posterCard1), () => go('vod', 'movie')),
        row(d.votes ? 'Popular TV shows' : 'TV shows', d.series.map(posterCard1), () => go('vod', 'series'))
      ].filter(Boolean);
      const top = view.querySelector('.home')?.scrollTop || 0;
      banner = banner || hero(d.votes ? mix(d.movies, d.series, 0, 7) : []);
      view.replaceChildren(h('div.page.home' + (banner ? '.flush' : ''), null, banner, rows));
      view.firstChild.scrollTop = top;
    };
    const live = async () => {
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
        minW: 200, height: 182, gap: 16, render: (c) => channelCard(c, cat || undefined),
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
    const f = { kind: 'board', genre: '', year: '', min: '', cat: '', sort: '', ...last.vod };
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
      g = new VirtualGrid(body, {
        minW: 178, aspect: 1.5, height: 58, gap: 26, render: f.kind === 'vod' ? tagged : posterCard1, empty: `No ${NAME[f.kind]} match these filters.`,
        fetch: async (offset, limit) => { const r = await api.call('list', { ...f, sort, q, offset, limit }); count.textContent = `${r.total.toLocaleString()} ${NAME[f.kind]}`; return r; }
      });
    };
    const menu = (key, label, groups) => h('select' + (f[key] && key !== 'sort' ? '.set1' : ''), { 'aria-label': label, onchange: (e) => { f[key] = e.target.value; draw(); show(); } },
      groups.map(([name, opts]) => { const o = opts.map(([v, t]) => h('option', { value: v, selected: v === f[key] }, t)); return name ? h('optgroup', { label: name }, o) : o; }));
    const draw = () => {
      seg.replaceChildren(...[['board', 'Browse'], ['movie', 'Movies'], ['series', 'TV Shows'], ['vod', 'Both']].map(([k, t]) => h('button' + (f.kind === k ? '.on' : ''), { 'aria-pressed': String(f.kind === k), onclick: () => { f.kind = k; load(); } }, t)));
      title.hidden = bar.hidden = f.kind === 'board';
      body.parentElement?.classList.toggle('onboard', f.kind === 'board');
      if (f.kind === 'board') return;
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
      banner = banner || (hot === 'hot' ? hero(mix(lists[0].items, lists[1].items, 4, 7)) : null);
      body.replaceChildren(h('div.board', null, banner, row('Continue watching', lib.next.map((p) => contCard(p, board)), () => go('mylist')),
        plan.map(([t, x], i) => row(t, lists[i].items.map(posterCard1), () => { Object.assign(f, { genre: '', year: '', min: '', cat: '', sort: '' }, x); load(); }))));
      body.scrollTop = top;
    };
    const load = async (keep) => {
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
        h('button.btn', { onclick: () => go('mylist') }, icon('star', 16), 'My List')), bar, body));
    cleanup.push(() => g?.destroy());
    load();
    refreshPage = () => load(true);
  }

  // ---- my list ----
  async function mylist() {
    let only = last.mylist || '';
    const draw = async () => {
      const d = await call('library');
      if (page !== 'mylist') return;
      const top = view.firstChild?.scrollTop || 0;
      const chips = h('div.chips');
      const grid = h('div.pgrid');
      const paint = () => {
        chips.replaceChildren(...[['', 'All'], ['series', 'TV shows'], ['movie', 'Movies']].map(([k, t]) => h('button.chip' + (only === k ? '.on' : ''), { onclick: () => { only = k; remember('mylist', k); paint(); } }, t)));
        const list = d.fav.filter((x) => !only || x.kind === only);
        // Shows with new episodes float to the top.
        list.sort((a, b) => (b.fresh || 0) - (a.fresh || 0));
        grid.replaceChildren(...(list.length ? list.map(tagged) : [h('div.empty', null, 'Star a movie or show and it stays here, with the episode you’re on.')]));
      };
      paint();
      view.replaceChildren(h('div.page', null, h('header.bar1', null, h('h1', null, 'My List'), h('div.grow'), h('button.btn', { onclick: () => go('vod') }, 'Browse movies & TV')),
        row('Continue watching', d.next.map((p) => contCard(p, draw))), h('header.bar1', null, h('h2', null, 'Favorites'), chips), grid));
      view.firstChild.scrollTop = top;
    };
    refreshPage = draw;
    await draw();
  }

  // ---- guide ----
  const HALF = 1800e3;
  // ---- which channels to list ----
  const areaText = () => { const a = S.settings.area || {}; return a.show === 'cable' ? (a.place ? `${a.place} cable` : 'US cable') : a.show === 'us' ? (a.place ? `US + ${a.place}` : 'US channels') : 'All channels'; };
  const areaButton = () => h('button.btn', { title: 'Choose which channels to list', onclick: areaSheet }, icon('pin', 16), areaText());
  async function areaSheet() {
    const cur = { show: 'all', place: '', ...S.settings.area };
    const list = await call('places');
    const opt = (v, label, hint) => h('label.pickrow', null, h('input', { type: 'radio', name: 'show', value: v, checked: cur.show === v, onchange: () => { cur.show = v; city.hidden = v === 'all'; } }), h('div', null, h('b', null, label), h('small', null, hint)));
    const names = h('datalist', { id: 'cities' }, list.map((p) => h('option', { value: p.name })));
    const input = h('input', { type: 'text', value: cur.place, placeholder: 'Houston TX', spellcheck: 'false', autocomplete: 'off' });
    input.setAttribute('list', 'cities');
    const city = h('label.field', null, h('span', null, 'Your city, for local stations'), input, names, h('small', null, 'Start typing and pick from the list. Leave it empty to hide local stations.'));
    city.hidden = cur.show === 'all';
    const bad = h('p.bad', { role: 'alert' });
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
    const ROW = 62;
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

    const describe = (c, p) => {
      const on = p && p.s <= Date.now() && p.e > Date.now();
      info.replaceChildren(h('p.gwhere', null, art(c.logo, c.name.slice(0, 4), 'glogo'), h('span', null, [c.num || '', c.name].filter(Boolean).join('  '))),
        h('h1', null, p ? p.t : c.name),
        p ? h('p.gwhen', null, `${clock(p.s)} – ${clock(p.e)}`, h('span', null, `${Math.round((p.e - p.s) / 60000)} min`), on && h('div.pbar', null, h('i', { style: `width:${pct(p)}` })), on && h('span', null, `${Math.max(1, Math.round((p.e - Date.now()) / 60000))} min left`)) : h('p.gwhen', null, 'No guide info for this channel'),
        h('p.gdesc', null, (p && p.d) || ''));
    };
    // First press tunes the preview; pressing the channel you're on goes full screen.
    const tune = (c) => { if (Player.active()?.ref.id === c.id) { Player.full(); return; } playLive(c, cat || undefined, true); mark(); };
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
    const mark = () => { const id = Player.active()?.ref.id; for (const r of body.querySelectorAll('.grow1')) r.classList.toggle('tuned', r.dataset.id === id); };

    const paintHead = () => {
      const now = Date.now();
      head.replaceChildren(h('div.gday', null, new Date(from).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })),
        h('div.gtimes', null, Array.from({ length: SPAN / HALF }, (_, i) => h('span', null, clock(from + i * HALF)))));
      line.hidden = now < from || now > from + SPAN;
      line.style.setProperty('--x', pos(now) / 100);
    };
    const render = (c, i) => {
      const see = (p) => () => { at = { row: i, t: p ? Math.max(p.s, from) + 1 : at.t }; describe(c, p); };
      const cells = c.progs.filter((p) => p.e > from && p.s < from + SPAN).map((p) => {
        const a = Math.max(p.s, from);
        const b = Math.min(p.e, from + SPAN);
        const on = p.s <= Date.now() && p.e > Date.now();
        return h('button.gp' + (on ? '.on' : '') + (p.e <= Date.now() ? '.past' : ''), {
          style: `left:${pos(a)}%;width:calc(${(b - a) / SPAN * 100}% - 4px)`, 'data-s': String(p.s), 'data-e': String(p.e), 'aria-label': `${p.t}, ${clock(p.s)} to ${clock(p.e)}, ${c.name}`,
          onfocus: see(p), onmouseenter: see(p), onclick: () => (p.s > Date.now() ? programme(c, p) : tune(c))
        }, h('b', null, p.t));
      });
      const now = c.progs.find((p) => p.s <= Date.now() && p.e > Date.now());
      return h('div.grow1' + (Player.active()?.ref.id === c.id ? '.tuned' : ''), { 'data-id': c.id, 'data-i': String(i) },
        h('button.gchan', { onfocus: see(now), onmouseenter: see(now), onclick: () => tune(c), 'aria-label': `Watch ${c.name}` }, h('span.gnum', null, c.num || ''), art(c.logo, c.name.slice(0, 5), 'glogo'), h('span.gname', null, c.name)),
        h('div.gprogs', null, cells.length ? cells : h('button.gp.none', { style: 'left:0;width:calc(100% - 4px)', 'data-s': String(from), 'data-e': String(from + SPAN), onfocus: see(null), onmouseenter: see(null), onclick: () => tune(c) }, 'No guide info')));
    };
    const make = () => {
      g?.destroy();
      body.scrollTop = 0;
      at = { row: 0, t: Date.now() };
      paintHead();
      let first = true;
      g = new VirtualGrid(body, {
        single: true, height: ROW, gap: 4, render, empty: cat === '★' ? 'Star channels to see them here.' : 'No channels here.',
        fetch: async (offset, limit) => {
          const x = await api.call('guide', { cat: cat || undefined, offset, limit, from, to: from + SPAN });
          if (first && x.rows[0]) { first = false; const c = x.rows[0]; describe(c, c.progs.find((p) => p.s <= Date.now() && p.e > Date.now())); }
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
    const keys = async (e) => {
      const el = document.activeElement;
      const row = el?.closest?.('.grow1');
      if (!row || !body.contains(row)) return;
      const i = +row.dataset.i;
      const onChan = el.classList.contains('gchan');
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp' || e.key === 'PageDown') {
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
      const to = { ArrowDown: el.nextElementSibling, ArrowUp: el.previousElementSibling }[e.key];
      if (to) { e.preventDefault(); to.focus(); }
      if (e.key === 'ArrowRight') { e.preventDefault(); focusRow(+(body.querySelector('.grow1')?.dataset.i || 0), Date.now()); }
    });

    view.replaceChildren(h('div.tv', null,
      h('div.gtop1', null, info, screen),
      h('div.gbar', null, areaButton(), h('div.grow'),
        h('button.btn', { onclick: () => shift(-2), 'aria-label': 'Earlier' }, icon('left', 16)), h('button.btn', { onclick: () => shift(0) }, 'Now'), h('button.btn', { onclick: () => shift(2), 'aria-label': 'Later' }, icon('right', 16))),
      S.status.guideError && !S.status.guideAt ? h('p.note', null, `The TV guide didn't load: ${S.status.guideError}`) : null,
      h('div.gmain', null, cats, h('div.ggridw', null, head, h('div.gbody', null, body, line)))));
    const loadCats = async () => {
      const list = await call('cats', 'live');
      if (cat && cat !== '★' && !list.some((c) => c.name === cat)) cat = '';
      cats.replaceChildren(...[['★', 'Favorites'], ['', 'All channels'], ...list.map((c) => [c.name, c.name])].map(([v, t]) => h('button.cat' + (v === cat ? '.on' : ''), {
        title: t, onclick: (e) => { cat = v; remember('guide', v); for (const b of cats.children) b.classList.remove('on'); e.currentTarget.classList.add('on'); make(); }
      }, h('span', null, t))));
    };
    loadCats().then(() => { make(); settle(); });
    Player.setDock(screen);
    cleanup.push(() => { g?.destroy(); Player.setDock(null); });
    refreshPage = async () => { await loadCats(); g?.refresh(); };
    every(30000, () => {
      const held = body.contains(document.activeElement) && document.activeElement;
      const onChan = held && held.classList.contains('gchan');
      if (Date.now() - from > HALF && Date.now() - from < 2 * HALF) from = floor(Date.now());
      paintHead();
      const { row, t } = at;
      g?.refresh().then(() => {
        if (!held || page !== 'guide') return;
        if (onChan) body.querySelector(`.grow1[data-i="${row}"] .gchan`)?.focus({ preventScroll: true }); else focusRow(row, t);
      });
    });
  }
  function openSheet(...kids) {
    sheet.replaceChildren(h('button.arrow.sheetx', { 'aria-label': 'Close', onclick: () => sheet.close() }, icon('close', 16)), ...kids.filter(Boolean));
    if (!sheet.open) sheet.showModal();
  }
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
  const programme = (c, p) => openSheet(h('h2', null, p.t), h('p.dim', null, `${c.name} · ${new Date(p.s).toLocaleDateString([], { weekday: 'long' })}, ${clock(p.s)} – ${clock(p.e)}`),
    p.d && h('p', null, p.d), h('button.btn', { onclick: () => { sheet.close(); playLive(c); } }, 'Watch this channel now'));

  // ---- sports ----
  const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const ORDER = { in: 0, pre: 1, post: 2 };
  const byState = (a, b) => ORDER[a.state] - ORDER[b.state] || a.start - b.start;
  function gameCard(g) {
    const when = g.state === 'pre' ? clock(g.start) : g.detail;
    return h('button.game.' + g.state, { onclick: () => gameSheet(g) },
      h('div.gtop', null, h('span', null, g.leagueName), h('span.gstate', null, when)),
      g.teams.length ? g.teams.map((t) => h('div.team' + (g.state === 'post' && !t.win ? '.lost' : ''), null, art(t.logo, t.abbr, 'tlogo'),
        h('span.tname', null, t.rank ? h('small', null, t.rank + ' ') : null, t.name), h('b', null, t.score || (g.state === 'pre' ? h('small', null, t.rec) : ''))))
        : h('div.evname', null, g.name),
      h('div.gnet', null, g.note || g.nets.slice(0, 3).join(', ')));
  }
  const liveRow = (c, note) => h('button.drow', { onclick: () => { sheet.close(); playLive(c, c.cat); } }, art(c.logo, c.name.slice(0, 3), 'dlogo'),
    h('div', null, h('b', null, c.name), h('small', null, note)), icon('play', 16));
  function redzoneCard(list) {
    const [c, ...rest] = list;
    return h('div.rz', null,
      h('button.hit', { onclick: () => playLive(c, c.cat) }, h('span.rzname', null, 'RedZone'), h('span', null, 'Every touchdown, every Sunday afternoon game'), h('span.rzplay', null, icon('play', 14), 'Watch')),
      rest.length > 0 && h('button.link', { onclick: () => openSheet(h('h2', null, 'RedZone channels'), h('p.dim', null, 'Try another one if a feed is down.'), h('div.chanlist', null, list.map((x) => liveRow(x, prog(x)?.t || x.cat)))) }, `${rest.length} more`));
  }
  async function gameSheet(g) {
    const box = h('div.chanlist', null, h('div.spin.inline'));
    const title = g.teams.length ? g.teams.map((t) => t.full).join(' vs. ') : g.name;
    openSheet(h('h2', null, title), h('p.dim', null, [g.leagueName, g.state === 'pre' ? `${new Date(g.start).toLocaleDateString([], { weekday: 'long' })} ${clock(g.start)}` : g.detail, g.nets.join(', ')].filter(Boolean).join(' · ')), box);
    const list = await call('sports:channels', g).catch(() => []);
    const item = (c) => liveRow(c, [c.why, prog(c)?.t].filter(Boolean).join(' · '));
    const best = list.filter((c) => c.exact);
    const rest = list.filter((c) => !c.exact);
    const none = S.counts.live
      ? `None of your channels look like a match${g.state === 'pre' ? ' yet. Game channels are often named shortly before the start.' : '.'}`
      : 'Add a playlist in Settings to watch from here.';
    box.replaceChildren(...(best.length ? [h('h3', null, 'Watch on'), ...best.map(item)] : []), ...(rest.length ? [h('h3', null, best.length ? 'Might also have it' : 'Might have it'), ...rest.map(item)] : []),
      ...(list.length ? [] : [h('p.dim', null, none)]));
  }
  function sports() {
    let day = new Date();
    let only = '';
    let games = [];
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
      body.replaceChildren(...(show.length ? [...part('Live now', 'in'), ...part('Coming up', 'pre'), ...part('Final', 'post')] : [h('div.empty', null, 'No games on this day in the leagues you follow.')]));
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
    view.replaceChildren(h('div.page.sports', null, h('header.bar1', null, h('h1', null, 'Sports'), h('div.grow'), h('button.link', { onclick: () => go('settings') }, 'Choose leagues')), pinned, days, chips, body));
    body.replaceChildren(h('div.spin.inline'));
    const pins = async () => {
      const n = await api.call('sports:networks').catch(() => null);
      if (!n || page !== 'sports') return;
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
    every(30000, () => { if (ymd(day) === ymd(new Date()) && !Player.isFull()) load(true); });
  }

  // ---- movie / show details ----
  async function details(kind, id, seasonWas, scroll) {
    const back = page;
    const closeD = () => { box.remove(); view.classList.remove('under'); detailRefresh = null; if (page === 'mylist' || page === 'home' || page === 'vod') refreshPage?.(); };
    document.querySelector('.details')?.remove();
    const box = h('div.details', null, h('button.btn.backb', { onclick: closeD }, icon('left', 16), 'Back'), h('div.spin.inline'));
    view.append(box);
    view.classList.add('under');
    let d;
    try { d = await api.call('details', { kind, id }); }
    catch (e) { box.lastChild.replaceWith(h('div.empty', null, e.message)); return; }
    if (!box.isConnected || back !== page) return;
    const eps = d.eps || [];
    const P = d.progress || {};
    const at = eps.length ? upTo(d) : 0;
    const seen = eps.some((e) => P[e.id]);
    const mp = P[id];
    const part = (p) => p && !p.done && p.pos > 20;
    const main = kind === 'movie'
      ? [h('button.btn.primary', { onclick: () => playMovie(d, part(mp) ? mp.pos : 0) }, icon('play', 16), part(mp) ? `Resume at ${hms(mp.pos)}` : 'Play'),
        part(mp) && h('button.btn', { onclick: () => playMovie(d, 0) }, 'Start over'),
        h('button.btn', { onclick: async () => { await call('watched', { on: !mp?.done, items: [{ ref: { kind: 'movie', id }, title: d.name, sub: d.year || '', logo: d.logo || '' }] }); details(kind, id); } }, icon('check', 16), mp?.done ? 'Watched' : 'Mark watched')]
      : eps.length ? [h('button.btn.primary', { onclick: () => { const p = P[eps[at].id]; playEpisode(d, at, part(p) ? p.pos : 0); } }, icon('play', 16), `${seen ? 'Continue' : 'Play'} S${eps[at].s} E${eps[at].e}`)] : [];
    const favB = h('button.round' + (d.fav ? '.on' : ''), { title: 'My List', 'aria-label': 'My List', 'aria-pressed': String(!!d.fav), onclick: async () => { d.fav = await call('fav', { kind, id }); favB.classList.toggle('on', d.fav); favB.setAttribute('aria-pressed', String(d.fav)); toast(d.fav ? 'Added to My List' : 'Removed from My List'); } }, icon('star', 20));
    const seasons = [...new Set(eps.map((e) => e.s))];
    let season = seasons.includes(seasonWas) ? seasonWas : eps[at]?.s;
    let epQ = '';
    const list = h('div.eps');
    const pickSeason = h('select', { 'aria-label': 'Season', onchange: (e) => { season = +e.target.value; drawEps(); } }, seasons.map((n) => h('option', { value: String(n), selected: n === season }, n ? `Season ${n}` : 'Specials')));
    const step = (n) => { const x = seasons[seasons.indexOf(season) + n]; if (x !== undefined) { season = x; pickSeason.value = String(x); drawEps(); } };
    const prevB = h('button.arrow', { 'aria-label': 'Previous season', onclick: () => step(-1) }, icon('left', 16));
    const nextB = h('button.arrow', { 'aria-label': 'Next season', onclick: () => step(1) }, icon('right', 16));
    const markB = h('button.link');
    const mark = async (some, on) => {
      await call('watched', { on, items: some.map((e) => ({ ref: { kind: 'episode', id: e.id, show: id }, title: d.name, sub: epLabel(e), logo: d.logo || '' })) });
      if (box.isConnected) details(kind, id, season, list.scrollTop);
    };
    const drawEps = () => {
      const these = eps.filter((e) => e.s === season);
      const all = these.every((e) => P[e.id]?.done);
      prevB.disabled = season === seasons[0];
      nextB.disabled = season === seasons[seasons.length - 1];
      markB.textContent = all ? 'Mark season unwatched' : 'Mark season watched';
      markB.onclick = () => mark(these, !all);
      const shown = epQ ? eps.filter((e) => `${e.title} e${e.e}`.toLowerCase().includes(epQ)) : these;
      list.replaceChildren(...(shown.length ? shown.map((e) => {
        const i = eps.indexOf(e);
        const p = P[e.id];
        return h('div.eprow' + (i === at ? '.cur' : ''), null, h('button.ep' + (p?.done ? '.seen' : ''), { title: e.plot || null, onclick: () => playEpisode(d, i, part(p) ? p.pos : 0) },
          h('div.ethumb', null, art(e.logo, String(e.e), 'eimg'), p && h('div.pbar', null, h('i', { style: `width:${Math.min(100, p.pos / p.dur * 100)}%` }))),
          h('div.etext', null, h('b', null, `${epQ ? `S${e.s} · ` : ''}${e.e}. ${e.title || 'Episode ' + e.e}`), e.plot && h('p', null, e.plot))),
        h('button.tick' + (p?.done ? '.on' : ''), { title: p?.done ? 'Mark unwatched' : 'Mark watched', 'aria-label': `${p?.done ? 'Mark unwatched' : 'Mark watched'}: ${epLabel(e)}`, onclick: () => mark([e], !p?.done) }, icon('check', 14)));
      }) : [h('div.empty', null, 'No episodes match.')]));
    };
    const heading = h('h1', null, d.name);
    if (d.titleArt) {
      // Swap in the title's own lettering once it has loaded; the plain name stays if there is none.
      const im = h('img.tart', { src: d.titleArt, alt: d.name, draggable: false });
      im.onload = () => { heading.classList.add('arted'); heading.replaceChildren(im); };
    }
    const meta = [d.runtime && `${d.runtime} min`, d.year, d.rating && `★ ${(+d.rating).toFixed(1)}`].filter(Boolean);
    const pills = (label, names, click) => names.length > 0 && h('div.pills', null, h('h4', null, label), names.map((n) => (click ? h('button.pill', { onclick: () => click(n) }, n) : h('span.pill', null, n))));
    const split = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
    const known = kind === 'movie' || kind === 'series' ? await api.call('facets', kind).then((x) => new Set(x.genres.map((n) => n.name))).catch(() => new Set()) : new Set();
    if (!box.isConnected) return;
    const genres = d.genres?.length ? d.genres : split(d.genre);
    box.replaceChildren(...[
      d.back && h('img.backdrop', { src: d.back, alt: '', onerror: (e) => e.target.remove() }), h('div.shade'),
      h('div.dinfo', null, h('button.btn.backb', { onclick: closeD }, icon('left', 16), 'Back'),
        h('div.dtext', null, heading, h('p.facts', null, meta.map((x) => h('span', null, x))), d.plot && h('p.plot', null, d.plot),
          h('div.pills', null, h('h4', null, 'Genres'), genres.map((n) => (known.has(n) ? h('button.pill', { title: `More ${n}`, onclick: () => go('vod', { kind, genre: n }) }, n) : h('span.pill', null, n)))),
          pills('Cast', split(d.cast)), pills('Director', split(d.director)), h('div.row.acts', null, main, favB))),
      kind === 'series' && h('aside.dside', null, eps.length ? [h('div.sbar', null, prevB, pickSeason, nextB),
        h('div.sbar', null, h('input', { type: 'search', placeholder: 'Find an episode', 'aria-label': 'Find an episode', oninput: (e) => { epQ = e.target.value.trim().toLowerCase(); drawEps(); } }), markB), list] : h('div.empty', null, 'Your provider lists no episodes for this show.'))
    ].filter(Boolean));
    if (!genres.length) box.querySelector('.pills')?.remove();
    if (eps.length) {
      drawEps();
      if (scroll != null) list.scrollTop = scroll; else list.querySelector('.cur')?.scrollIntoView({ block: 'center' });
    }
    detailRefresh = () => details(kind, id, season);
    cleanup.push(() => { detailRefresh = null; view.classList.remove('under'); });
  }
  let detailRefresh = null;
  const closeDetails = () => { const b = document.querySelector('.details .backb'); if (b) b.click(); return !!b; };

  // ---- search ----
  function search() {
    const out = h('div.results');
    const run = async () => {
      const q = lastSearch;
      if (q.trim().length < 2) { out.replaceChildren(h('div.empty', null, 'Search channels, what’s on now, movies and shows.')); return; }
      const r = await call('search', q);
      if (q !== lastSearch || page !== 'search') return;
      const rows = [row('On now', r.on.map((c) => channelCard(c, c.cat))), row('Channels', r.live.map((c) => channelCard(c, c.cat))), row('Movies', r.movie.map(posterCard1)), row('TV shows', r.series.map(posterCard1))].filter(Boolean);
      out.replaceChildren(...(rows.length ? rows : [h('div.empty', null, `Nothing matches “${q.trim()}”.`)]));
    };
    view.replaceChildren(h('div.page', null, out));
    searchBox.value = lastSearch;
    searchBox.focus();
    refreshPage = run;
    run();
  }

  // ---- settings ----
  const many = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
  const apply = (b) => { S = b; drawNav(); };
  function settings() {
    const s = S.settings;
    const save = async (patch) => { apply(await call('settings:save', patch)); };
    const toggle = (key, label, hint) => h('label.set', null, h('div', null, h('b', null, label), h('small', null, hint)), h('input', { type: 'checkbox', checked: !!s[key], onchange: (e) => save({ [key]: e.target.checked }) }));
    const langs = [['', 'Off'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['pt', 'Portuguese'], ['it', 'Italian']];
    const srcRow = (x) => {
      const a = (S.status.accounts || {})[x.id];
      const acc = a && a.account;
      const e = (S.status.errors || {})[x.id];
      return h('div.set', null, h('div', null, h('b', null, x.name),
        h('small', null, a ? `${many(a.live, 'channel')}, ${many(a.movie, 'movie')}, ${many(a.series, 'show')}. Updated ${new Date(a.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : S.status.loading ? 'Loading…' : 'Not loaded yet.'),
        acc && h('small', null, [acc.expires && `Subscription ends ${new Date(acc.expires).toLocaleDateString()}`, acc.max && `${acc.max} connection${acc.max > 1 ? 's' : ''} allowed`].filter(Boolean).join('. ')),
        e && h('small.bad', null, e)), h('button.btn', { onclick: () => editSource(x) }, 'Edit'));
    };
    const top = view.querySelector('.page')?.scrollTop || 0;
    view.replaceChildren(h('div.page.settings', null, h('h1', null, 'Settings'),
      !S.ffmpeg && h('div.set.warn', null, h('div', null, h('b', null, 'ffmpeg is missing'), h('small', null, 'It normally comes with the app. Reinstall Homestand, or choose a folder containing ffmpeg.exe and ffprobe.exe.')), h('button.btn', { onclick: async () => { apply(await call('pickFfmpeg')); settings(); } }, 'Choose folder')),
      h('h2', null, 'Playlists'), s.sources.map(srcRow),
      h('div.row', null, h('button.btn.primary', { onclick: () => editSource() }, 'Add playlist'),
        s.sources.length > 0 && h('button.btn', { disabled: !!S.status.loading, onclick: () => call('refresh') }, S.status.loading ? 'Updating…' : 'Update now')),
      h('h2', null, 'My channels'),
      h('div.set', null, h('div', null, h('b', null, areaText()), h('small', null, `${(S.counts.shown || 0).toLocaleString()} of ${(S.counts.live || 0).toLocaleString()} channels listed. Choose a cable lineup, US only, or everything, and set your city.`)), h('button.btn', { disabled: !S.counts.live, onclick: areaSheet }, 'Change')),
      h('h2', null, 'Sidebar'),
      h('p.dim.hint', null, 'You can also drag sections in the sidebar itself.'),
      navOrder().map((id, i, all) => {
        const move = (d) => { const n = [...all]; n.splice(i, 1); n.splice(i + d, 0, id); saveNav(n).then(settings); };
        const hidden = s.navHidden.includes(id);
        return h('div.set.navset', null, h('div', null, h('b', null, LABEL[id]), CHILD[id] && h('small', null, `Includes ${LABEL[CHILD[id]]}`)), h('div.grow'),
          h('button.arrow', { disabled: i === 0, 'aria-label': `Move ${LABEL[id]} up`, onclick: () => move(-1) }, icon('up', 16)),
          h('button.arrow', { disabled: i === all.length - 1, 'aria-label': `Move ${LABEL[id]} down`, onclick: () => move(1) }, icon('down', 16)),
          h('input', { type: 'checkbox', checked: !hidden, 'aria-label': `Show ${LABEL[id]}`, onchange: () => { save({ navHidden: hidden ? s.navHidden.filter((x) => x !== id) : [...s.navHidden, id] }).then(settings); } }));
      }),
      h('h2', null, 'Playback'),
      toggle('autoNext', 'Play the next episode automatically', 'When an episode ends, start the one after it.'),
      toggle('surround', '5.1 surround sound', 'Turn on if your PC is connected to a surround system. Leave off for headphones or stereo speakers.'),
      h('label.set', null, h('div', null, h('b', null, 'Subtitles'), h('small', null, 'Turn these on whenever a movie or show has them.')), h('select', { onchange: (e) => save({ subLang: e.target.value }) }, langs.map(([v, t]) => h('option', { value: v, selected: v === s.subLang }, t)))),
      h('label.set', null, h('div', null, h('b', null, 'HDR output'), h('small', null, 'For an HDR monitor with HDR switched on in Windows (Win + Alt + B). When off, HDR movies are converted to look right on a normal screen. Changing this restarts Homestand.')),
        h('input', { type: 'checkbox', checked: !!s.hdr, onchange: async (e) => { await save({ hdr: e.target.checked }); call('restart'); } })),
      h('h2', null, 'Information'),
      toggle('fetchInfo', 'Look up posters, genres and descriptions', 'Uses Cinemeta, Metahub and IMDb, which are public movie databases. The first two are sent the titles or IMDb numbers you browse. IMDb data is a 240 MB download, at most every two weeks unless many new titles appear.'),
      h('h2', null, 'Sports leagues'),
      h('div.chips', null, S.leagues.map((l) => h('button.chip' + (s.leagues.includes(l.id) ? '.on' : ''), {
        'aria-pressed': String(s.leagues.includes(l.id)),
        onclick: async (e) => { const b = e.currentTarget; const on = !s.leagues.includes(l.id); s.leagues = on ? [...s.leagues, l.id] : s.leagues.filter((x) => x !== l.id); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); await save({ leagues: s.leagues }); }
      }, l.name)))));
    view.firstChild.scrollTop = top;
    refreshPage = () => { if (!sheet.open) settings(); };
  }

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
      try { apply(await api.call('source:save', body)); sheet.close(); go('settings'); } catch (er) { bad.textContent = er.message; }
    };
    let armed = false;
    const remove = x && h('button.btn', {
      type: 'button', onclick: async () => {
        if (!armed) { armed = true; remove.textContent = 'Click again to remove'; remove.classList.add('danger'); return; }
        apply(await call('source:remove', x.id));
        sheet.close();
        go('settings');
      }
    }, 'Remove');
    openSheet(h('form', { onsubmit: submit }, h('h2', null, x ? 'Edit playlist' : 'Add playlist'), seg, name, m3u, xt, h('details', null, h('summary', null, 'More options'), epgU, ua), bad,
      h('div.row', null, h('button.btn.primary', { type: 'submit' }, 'Save playlist'), remove)));
    name.input.focus();
  }

  const PAGES = { home, live: channels, guide, sports, vod, mylist, search, settings };

  // ---- app-wide ----
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && (e.key === 'k' || e.key === 'f')) { e.preventDefault(); if (Player.isFull()) Player.key({ key: 'Escape' }); go('search'); return; }
    if (sheet.open || e.ctrlKey || e.altKey || e.metaKey) return;
    if (Player.key(e)) { e.preventDefault(); return; }
    if (e.key === 'F11') { e.preventDefault(); api.call('fullscreen'); }
    if (e.key === 'Escape') closeDetails();
  });
  const had = () => (S.counts.live || 0) + (S.counts.movie || 0) + (S.counts.series || 0);
  const changed = debounce(() => { if (!Player.isFull() && !document.querySelector('.details')) refreshPage?.(); }, 250);
  api.on('status', (d) => {
    const before = had();
    const sig = JSON.stringify([S.status.loading, S.status.errors, S.status.guideAt, S.status.factsAt, S.counts]);
    S.status = d.status;
    S.counts = d.counts;
    const t = document.querySelector('.navstatus');
    if (t) t.textContent = d.status.text || '';
    if (!before && had() && page !== 'settings') { go(page); return; }
    if (sig !== JSON.stringify([S.status.loading, S.status.errors, S.status.guideAt, S.status.factsAt, S.counts])) changed();
    else if (!had() && S.status.loading) { const p = document.querySelector('.welcome p'); if (p) p.textContent = S.status.text; }
  });
  api.on('cursor', (c) => document.body.classList.toggle('near', c.near));
  // Back from the player: show updated progress and "continue watching".
  function resumed() {
    if (detailRefresh) detailRefresh();
    else if (page === 'home' || page === 'mylist') setTimeout(() => refreshPage?.(), 60);
  }

  api.call('boot').then((b) => { S = b; go('home'); if (!b.ffmpeg) toast('ffmpeg is missing. See Settings.'); });
  return { playLive, resumed, go, get settings() { return S.settings; } };
})();
