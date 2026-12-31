'use strict';
// Movies and shows from add-ons: the first-time choice, managing add-ons, browsing catalogs, and
// choosing a source. x is the set of shared page helpers handed over by app.js.
const makeAddons = (x) => {
  const { view, call, go, apply, remember, last } = x;
  const on = () => x.state().settings.vodMode === 'addons';
  const list = () => x.state().settings.addons || [];

  async function setMode(mode, then) {
    const b = await call('vod:mode', mode);
    apply(b);
    if (b.note) toast(`Some starter add-ons didn't load: ${b.note}`);
    then();
  }

  // ---- first time in Movies & TV ----
  function choice() {
    const pick = (mode, title, text) => h('button.choice', {
      onclick: async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        b.classList.add('wait');
        try { await setMode(mode, mode === 'addons' ? setup : () => go('vod')); } catch { b.disabled = false; b.classList.remove('wait'); }
      }
    }, h('b', null, title), h('span', null, text));
    view.replaceChildren(h('div.welcome.choose', null,
      h('h1', null, 'Where should movies and shows come from?'),
      h('div.choices', null,
        pick('addons', 'Add-ons', 'Browse catalogs and choose a source for each title, using the add-ons you install.'),
        pick('playlist', 'My playlist', 'Use the movies and shows that come with your M3U or Xtream playlist.')),
      h('p', null, 'Live TV and sports always use your playlist. You can change this in Settings.')));
  }
  function setup() {
    const draw = () => view.replaceChildren(h('div.page.setup', null, h('h1', null, 'Your add-ons'),
      h('p.dim.hint', null, 'Cinemeta (titles and artwork) and OpenSubtitles are included. Add the ones you use for sources, then start browsing.'),
      manager(draw), h('div.row', null, h('button.btn.primary', { onclick: () => go('vod') }, 'Start browsing'), h('button.btn', { onclick: () => importSheet(draw) }, 'Import from Stremio'))));
    draw();
  }

  // ---- managing add-ons ----
  const DOES = { catalog: 'Catalogs', meta: 'Details', stream: 'Sources', subtitles: 'Subtitles' };
  function manager(redraw) {
    const all = list();
    const input = h('textarea', { rows: '3', spellcheck: 'false', autocomplete: 'off', placeholder: 'https://…/manifest.json', 'aria-label': 'Add-on links' });
    const bad = h('p.bad', { role: 'alert' });
    const button = h('button.btn.primary', { type: 'submit' }, 'Add');
    const submit = async (e) => {
      e.preventDefault();
      const links = input.value.split(/\s+/).filter(Boolean);
      if (!links.length) { bad.textContent = 'Paste an add-on link first.'; return; }
      button.disabled = true;
      button.textContent = 'Adding…';
      const left = [];
      const errors = [];
      const added = [];
      for (const l of links) {
        try { const b = await api.call('addon:add', l); apply(b); added.push(b.name); } catch (er) { left.push(l); errors.push(er.message); }
      }
      if (added.length) toast(`Added ${added.join(', ')}`);
      if (!errors.length) { redraw(); return; }
      // Keep what failed in the box so it can be fixed.
      const fresh = manager(redraw);
      el.replaceWith(fresh);
      fresh.querySelector('textarea').value = left.join('\n');
      fresh.querySelector('.bad').textContent = [...new Set(errors)].join(' ');
    };
    const row = (a, i) => {
      let armed = false;
      const act = (name, arg) => async () => { apply(await call(name, arg)); redraw(); };
      const rm = h('button.btn', { onclick: async () => { if (!armed) { armed = true; rm.textContent = 'Click again to remove'; rm.classList.add('danger'); return; } await act('addon:remove', a.id)(); } }, 'Remove');
      return h('div.set.addon', null, art(a.logo, a.name.slice(0, 2), 'alogo'),
        h('div.atext', null, h('b', null, a.name), h('small', null, [a.does.map((d) => DOES[d]).join(', '), a.host].filter(Boolean).join(' · ')), a.description && h('small.adesc', { title: a.description }, a.description)),
        a.configurable && h('button.btn', { title: 'Opens its website in your browser', onclick: () => call('addon:configure', a.id) }, 'Configure'),
        h('button.arrow', { disabled: i === 0, 'aria-label': `Move ${a.name} up`, onclick: act('addon:move', { id: a.id, by: -1 }) }, icon('up', 16)),
        h('button.arrow', { disabled: i === all.length - 1, 'aria-label': `Move ${a.name} down`, onclick: act('addon:move', { id: a.id, by: 1 }) }, icon('down', 16)), rm);
    };
    const el = h('div.addons', null, all.map(row),
      h('form.addform', { onsubmit: submit }, h('label.field', null, h('span', null, 'Add an add-on'), input, h('small', null, `Paste one or more links. They can contain your account keys, so they’re ${window.HomestandTV ? 'kept private to this app' : 'encrypted on this PC'} and not shown again.`)), bad, button));
    return el;
  }
  const settingsParts = (redraw) => {
    const mode = x.state().settings.vodMode;
    return { mode: h('label.set', null, h('div', null, h('b', null, 'Where movies and shows come from'), h('small', null, 'Live TV and sports always use your playlist. Your Library and watch history are kept when you switch.')),
        h('select', { onchange: (e) => setMode(e.target.value, redraw).catch(redraw) }, !mode && h('option', { value: '', selected: true, disabled: true }, 'Not chosen yet'),
          [['playlist', 'My playlist'], ['addons', 'Add-ons']].map(([v, t]) => h('option', { value: v, selected: v === mode }, t)))), addons: manager(redraw),
      bring: h('div.set', null, h('div', null, h('b', null, 'Import from Stremio'), h('small', null, 'Copies your library, watched episodes, where you stopped, likes and add-ons.')), h('button.btn', { onclick: () => importSheet(redraw) }, 'Import')) };
  };

  // ---- bringing over a Stremio account ----
  async function importSheet(then) {
    const { openSheet, sheet } = x;
    const body = h('div.import');
    const bad = h('p.bad', { role: 'alert' });
    let over = false;
    openSheet(h('h2', null, 'Import from Stremio'), body, bad);
    sheet.addEventListener('close', () => { if (!over) api.call('import:cancel'); }, { once: true });
    const fail = (e) => {
      if (e.message === 'cancelled') return;
      bad.textContent = e.message;
      body.replaceChildren(h('button.btn', { onclick: begin }, 'Start again'));
    };
    async function begin() {
      bad.textContent = '';
      body.replaceChildren(h('div.spin.inline'));
      try {
        const { code, qr } = await api.call('import:start');
        body.replaceChildren(h('p.dim', null, 'Sign in on Stremio’s own website and approve this code. Homestand never sees your password.'),
          h('div.linkcode', null, qr && h('img', { src: qr, alt: 'QR code for the sign-in page' }), h('div', null, h('b.code', null, code), !window.HomestandTV && h('button.btn.primary', { onclick: () => api.call('import:open') }, 'Open Stremio in browser'), h('small', null, window.HomestandTV ? 'Scan with a phone, or go to link.stremio.com and enter this code.' : qr ? 'Or scan the code with your phone.' : ''))),
          h('p.srcwait', null, h('i.spin.tiny'), 'Waiting for you to approve…'));
        pick(await api.call('import:wait', code));
      } catch (e) { fail(e); }
    }
    function pick(f) {
      const opt = (on, name, hint) => { const i = h('input', { type: 'checkbox', checked: on, disabled: !on }); return { i, el: h('label.set', null, h('div', null, h('b', null, name), h('small', null, hint)), i) }; };
      const lib = opt(f.saved + f.watched > 0, 'Library and watch history', `${f.saved} saved, ${f.watched} with something watched. Includes watched episodes and where you stopped.`);
      const likes = opt(f.saved + f.watched > 0, 'Likes and loves', 'Checks each title, so a big library takes longer.');
      const add = opt(f.addons.length > 0, 'Add-ons', f.addons.length ? f.addons.join(', ') : 'Nothing new to add.');
      body.replaceChildren(h('p.dim', null, 'Signed in. Choose what to copy. Nothing in your Stremio account changes.'), lib.el, likes.el, add.el,
        h('button.btn.primary', { onclick: () => run({ library: lib.i.checked, likes: likes.i.checked, addons: add.i.checked }) }, 'Import'));
    }
    async function run(what) {
      const text = h('p', { role: 'status' }, 'Importing…');
      const fill = h('i');
      body.replaceChildren(text, h('div.pbar.wide', null, fill));
      tell = ({ n, of }) => { text.textContent = `Importing ${n} of ${of} titles…`; fill.style.width = n / of * 100 + '%'; };
      try {
        const b = await api.call('import:run', what);
        over = true;
        apply(b);
        const d = b.done;
        body.replaceChildren(h('p', null, [what.library && `${d.saved} added to your Library, and ${d.watched} movies and episodes marked.`, what.likes && `Likes and loves: ${d.liked}.`, what.addons && `Add-ons added: ${d.addons}.`].filter(Boolean).join(' ')),
          ...(d.missed ? [h('p.dim', null, `${d.missed} couldn’t be copied fully, because an add-on was unavailable or had no details. You can import again later; nothing is duplicated.`)] : []),
          h('button.btn.primary', { onclick: () => { sheet.close(); then(); } }, 'Done'));
      } catch (e) { fail(e); }
    }
    begin();
  }
  let tell = () => {};
  api.on('import', (p) => tell(p));

  // ---- browsing ----
  const browse = (c, o = {}) => api.call('vod:browse', { key: c.key, genre: o.genre || (c.needsGenre ? c.genres[0] : undefined), offset: o.offset || 0, limit: o.limit || 24 });
  const open = (c) => () => go('vod', { key: c.key, type: c.type });

  // The first movie catalog and the first show catalog, for the home page.
  async function homeRows() {
    const cats = (await call('vod:catalogs')).filter((c) => c.board);
    const firsts = ['movie', 'series', 'anime'].map((t) => cats.find((c) => c.type === t)).filter(Boolean);
    const rows = firsts.map(async (c) => ({ c, items: (await browse(c).catch(() => ({ items: [] }))).items, more: open(c) }));
    const b = await api.call('vod:because').catch(() => null);
    if (b) rows.unshift(browse({ key: b.key }, { genre: b.genre, limit: 25 }).catch(() => ({ items: [] })).then((r) => ({ c: { title: b.title, type: '' }, items: r.items.filter((i) => i.id !== b.id), more: () => go('vod', { key: b.key, type: b.type, genre: b.genre }) })));
    return Promise.all(rows);
  }

  function page(section) {
    const f = { view: 'board', key: '', genre: '', ...last.addons };
    if (section && typeof section === 'object') Object.assign(f, { key: '', genre: '' }, { view: section.type || section.kind, key: section.key || '', genre: section.genre || '' });
    else if (typeof section === 'string') Object.assign(f, { view: section, key: '', genre: '' });
    if (f.view === 'find' && section !== 'find') f.view = 'board'; // the search tab only when asked for, as a voice search does
    const body = h('div.vscroll');
    const seg = h('div.seg', { role: 'group', 'aria-label': 'Show' });
    const bar = h('div.filters');
    let cats = [];
    let g = null;
    const gone = () => !body.isConnected;

    const tabs = () => {
      const types = [...new Map(cats.filter((c) => c.browse).sort((a, b) => a.rank - b.rank).map((c) => [c.type, c.typeName]))];
      seg.replaceChildren(...[['board', 'Browse'], ...types, ...(window.HomestandTV ? [['find', 'Search']] : [])].map(([k, t]) => h('button' + (f.view === k ? '.on' : ''), { 'aria-pressed': String(f.view === k), onclick: () => { Object.assign(f, { view: k, key: '', genre: '' }); show(); } }, t)));
    };
    const board = async () => {
      const cont = h('div');
      const later = h('div');
      const top = h('div');
      const rows = cats.filter((c) => c.board);
      const slots = rows.map(() => h('div'));
      const inOrder = h('div');
      const svc = h('div');
      x.Services().row().then((r) => { if (r && !gone()) svc.replaceChildren(r); });
      body.replaceChildren(h('div.board', null, top, cont, svc, slots.slice(0, 2), later, inOrder, slots.slice(2)));
      api.call('orders').then((l) => { if (!gone()) inOrder.replaceChildren(x.row('Watch in order', l.slice(0, 14).map((c) => x.Orders().card(c)), () => go('orders')) || ''); }).catch(() => {});
      let asked = 0;
      const history = async () => {
        const n = ++asked;
        const lib = await call('library');
        if (gone() || n !== asked) return; // asked again since: that answer is newer
        cont.replaceChildren(x.row('Continue watching', lib.next.map((p) => x.contCard(p, history))) || '');
        later.replaceChildren(x.row('Upcoming shows', lib.later.map((p) => x.contCard(p, history, true))) || '');
      };
      x.setRefresh(history);
      history();
      // Each row fills in as its add-on answers, so a slow one doesn't hold up the rest.
      const got = rows.map((c, i) => browse(c).then((r) => {
        if (!gone()) slots[i].replaceChildren(x.row(c.title, r.items.map(x.posterCard), open(c)) || '');
        return r.items;
      }).catch((e) => { if (!gone()) slots[i].replaceChildren(h('p.note', null, `${c.title}: ${e.message}`)); return []; }));
      const first = (t) => { const i = rows.findIndex((c) => c.type === t); return i < 0 ? [] : got[i]; };
      const [m, s] = await Promise.all([first('movie'), first('series')]);
      const banner = !gone() && f.view === 'board' && x.hero(x.mix(m, s, 4, 7).length ? x.mix(m, s, 4, 7) : x.mix(m, s, 0, 7));
      if (banner) top.replaceChildren(banner);
      if (!rows.length) body.replaceChildren(h('div.empty', null, 'None of your add-ons have catalogs to browse. You can still search, or add one in Settings.'));
    };
    const discover = () => {
      const mine = cats.filter((c) => c.browse && c.type === f.view).sort((a, b) => (b.board && b.type === 'anime') - (a.board && a.type === 'anime'));
      if (!mine.length) { f.view = 'board'; show(); return; }
      let c = mine.find((q) => q.key === f.key) || (f.genre && mine.find((q) => q.genres.includes(f.genre))) || mine[0];
      const many = new Set(mine.map((q) => q.addon)).size > 1;
      const sel = (label, opts, value, set) => h('select', { 'aria-label': label, onchange: (e) => { set(e.target.value); draw(); } }, opts.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
      const draw = () => {
        if (!c.genres.includes(f.genre)) f.genre = c.needsGenre ? c.genres[0] || '' : '';
        f.key = c.key;
        remember('addons', f);
        bar.replaceChildren(sel('Catalog', mine.map((q) => [q.key, many ? `${q.name} (${q.addon})` : q.name]), c.key, (v) => { c = mine.find((q) => q.key === v); }),
          ...(c.genres.length ? [sel('Genre', [...(c.needsGenre ? [] : [['', 'Any genre']]), ...c.genres.map((n) => [n, n])], f.genre, (v) => { f.genre = v; })] : []));
        g?.destroy();
        body.scrollTop = 0;
        const now = c;
        const above = x.recCard(body.parentElement, body, bar, ['movie', 'series', 'anime'].includes(f.view) && c === mine[0] && f.genre === (c.needsGenre ? c.genres[0] || '' : '') && f.view, () => browse(now, { genre: f.genre }).then((r) => r.items));
        g = new VirtualGrid(body, { above, ...(window.HomestandTV ? { minW: 140, height: 4 } : { minW: 206, height: 58 }), aspect: 1.5, gap: 26, render: x.posterCard, empty: 'Nothing in this catalog.', fetch: (offset, limit) => browse(now, { genre: f.genre, offset, limit }) });
      };
      x.setRefresh(() => {});
      draw();
    };
    const show = () => {
      g?.destroy();
      g = null;
      tabs();
      const isBoard = f.view === 'board';
      if (isBoard || f.view === 'find') { x.recCard(body.parentElement, body, bar, ''); x.heroIs(f.view); }
      bar.hidden = isBoard;
      if (f.view === 'find') { x.setRefresh(() => {}); body.parentElement.classList.remove('onboard'); x.finder(bar, body); return; }
      if (isBoard) body.parentElement.classList.add('onboard');
      remember('addons', f);
      body.scrollTop = 0;
      if (isBoard) board(); else { body.replaceChildren(); discover(); }
    };
    view.replaceChildren(h('div.pane.gpane', null,
      h('header.bar1', null, h('h1', null, 'Movies & TV'), seg, h('div.grow'), x.extra?.(), !window.HomestandTV && h('button.btn', { onclick: () => go('mylist') }, icon('lib', 16), 'Library')), bar, body));
    x.onLeave(() => g?.destroy());
    call('vod:catalogs').then((r) => { if (!gone()) { cats = r; show(); } });
  }

  // ---- choosing a source ----
  let only = ''; // the add-on being filtered to, kept between titles
  // Fills a side panel with every add-on's sources for one movie or episode.
  // Anime releases with English sound get a DUB tag. Said in words ("Dubbed", "Eng Dub", "Dual Audio", "JPN.ENG"), or by the
  // audio languages add-ons list as flags: AIOStreams after a globe ("🌐 🇬🇧 / 🇯🇵"), Torrentio on a line of its own.
  // Windows draws those flags as letters, which is why they look like "GB / JP" in the list.
  const DUB = /\b(dub(bed|s)?|eng(lish)?[ ._-]?dub|dual[ ._-]?(audio)?|multi[ ._-]?audio|english[ ._-]audio)\b|\b(jpn?|jap|japanese)[ ._+&-]+(eng|english)\b|\b(eng|english)[ ._+&-]+(jpn?|jap|japanese)\b/i;
  const FLAGS = /(?:[\u{1F1E6}-\u{1F1FF}]{2}|\b[A-Z]{2}\b)(?:\s*[/|,·]\s*(?:[\u{1F1E6}-\u{1F1FF}]{2}|\b[A-Z]{2}\b))*/u;
  const ENGLISH = /\u{1F1EC}\u{1F1E7}|\u{1F1FA}\u{1F1F8}|\b(GB|US|EN)\b/u;
  function englishSound(text) {
    for (const line of String(text).split('\n')) {
      // after the globe: the audio languages, up to the next symbol (subtitle languages follow one of their own)
      const g = line.match(new RegExp(`(?:🌐|🗣️?|🔊)\\s*(${FLAGS.source})`, 'u'));
      if (g && ENGLISH.test(g[1])) return true;
      // a line of nothing but flags (Torrentio)
      const t = line.trim();
      if (/[\u{1F1E6}-\u{1F1FF}]/u.test(t) && /^(?:multi(?: audio)?|dual(?: audio)?|[\u{1F1E6}-\u{1F1FF}]{2}|[\s/|,·])+$/iu.test(t) && /\u{1F1EC}\u{1F1E7}|\u{1F1FA}\u{1F1F8}/u.test(t)) return true;
    }
    return false;
  }
  // at: when the episode came out. No disc is out within weeks, so a "BluRay" by then is made up, whatever it says.
  function isDub(s, at) {
    const t = `${s.name || ''} ${s.text || ''}`;
    if (at && Date.now() - at < 45 * 864e5 && /\b(blu-?ray|bdrip|bdremux)\b/i.test(t)) return false;
    if (/\beng(lish)?[ ._-]?dub/i.test(t)) return true;
    const g = /🌐([^📝\n]*)/u.exec(t); // the audio languages, when they're listed: two of them needn't include English
    if (g && /[\u{1F1E6}-\u{1F1FF}]{2}|💃|🌎/u.test(g[1]) && !ENGLISH.test(g[1])) return false;
    return DUB.test(t) || englishSound(s.text || '');
  }
  // o: { anime, at } — anime marks its dubbed releases
  function sources(ref, heading, play, back, o = {}) {
    const body = h('div.eps.srcs');
    const filter = h('select', { 'aria-label': 'Add-on', hidden: true, onchange: () => { only = filter.value; paint(); } });
    const groups = [];
    const paint = () => { for (const q of groups) q.el.hidden = !!only && only !== q.a.id; };
    const wait = h('small.srcleft');
    const tell = () => { const n = groups.filter((q) => q.busy).length; wait.textContent = n ? `${n} add-on${n === 1 ? '' : 's'} still loading` : ''; };
    const fill = async (q, again) => {
      q.busy = true;
      tell();
      await load(q, again);
      q.busy = false;
      tell();
    };
    const load = async (q, again) => {
      q.box.replaceChildren(h('p.dim.srcwait', null, h('i.spin.tiny'), 'Looking for sources…'));
      let r;
      try { r = await api.call('vod:streams', { addon: q.a.id, ref, again }); }
      catch (e) { q.box.replaceChildren(h('p.dim.srcwait', null, e.message, ' ', h('button.link', { onclick: () => fill(q, true) }, 'Try again'))); return; }
      if (!r.length) { q.box.replaceChildren(h('p.dim.srcwait', null, 'No sources found. ', h('button.link', { onclick: () => fill(q, true) }, 'Look again'))); return; }
      q.r = r;
      draw(q);
    };
    // In the order they came (rank.js, or the add-on's own if that's chosen in Settings), as set up in Settings, Sources.
    const draw = (q) => {
      if (!q.r) return;
      const dub = (s) => !!o.anime && isDub(s, o.at);
      const l = x.Sources.arranged(q.r, ref, q.a, { anime: o.anime, dub });
      const gone = l.filter((c) => c.why).length;
      q.box.replaceChildren(...l.filter((c) => !c.why || q.all).map(({ s, look, why }) => h('button.src' + (s.last ? '.last' : '') + (look ? '.looked' : '') + (why ? '.gone' : ''), { disabled: !s.how, title: s.why || (look ? `${s.name}\n${s.text}`.trim() : null), onclick: () => (s.how === 'web' ? call('vod:web', s.n) : play(s.n)) },
        h('div.srcname', null, h('b', null, look ? look.top : s.name || q.a.name), !look && dub(s) && h('i.dubtag', null, 'DUB'), s.last && h('em', null, 'Last used')), look ? h('span', null, look.more) : h('span', null, s.how ? s.text : `${s.text}\n${s.why}`.trim()), s.how === 'play' && icon('play', 16), s.how === 'web' && h('small', null, 'Opens in browser'), why && h('span.whygone', null, `Left out: ${why}`))),
        gone > 0 && h('p.dim.srcwait', null, `${gone === l.length ? 'Your Sources settings leave out all ' : ''}${gone}${gone === l.length ? ' of these' : ' left out'}. `, h('button.link', { onclick: () => { q.all = !q.all; draw(q); } }, q.all ? 'Hide them again' : 'Show them')));
    };
    (async () => {
      let who;
      try { who = await api.call('vod:streamers', ref); } catch (e) { body.replaceChildren(h('div.empty', null, e.message)); return; }
      if (!who.length) {
        body.replaceChildren(h('div.empty', null, h('p', null, 'None of your add-ons provide sources for this.'), h('button.btn', { onclick: () => go('settings', 'content') }, 'Add one in Settings')));
        return;
      }
      for (const a of who) { const box = h('div'); groups.push({ a, box, el: h('section', null, h('h4', null, a.name), box) }); }
      if (!who.some((a) => a.id === only)) only = '';
      filter.hidden = who.length < 2;
      filter.replaceChildren(...[['', 'All add-ons'], ...who.map((a) => [a.id, a.name])].map(([v, t]) => h('option', { value: v, selected: v === only }, t)));
      body.replaceChildren(...groups.map((q) => q.el));
      paint();
      groups.forEach((q) => fill(q));
    })();
    return [h('div.sbar', null, back && h('button.arrow', { 'aria-label': 'Back to episodes', onclick: back }, icon('left', 16)), h('b.srctitle', null, heading), wait), h('div.sbar', null, filter), body];
  }

  return { on, choice, page, settingsParts, homeRows, sources, isDub, arranged: x.Sources.arranged };
};
