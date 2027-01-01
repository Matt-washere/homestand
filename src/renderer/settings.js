'use strict';
// Settings: sections down the side, grouped rows on the right, and a search across all of them.
// x is the set of shared page helpers handed over by app.js.
const SUB_LANGS = [['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['pt', 'Portuguese'], ['it', 'Italian'], ['nl', 'Dutch'], ['pl', 'Polish'], ['ru', 'Russian'], ['tr', 'Turkish'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese']];
// How subtitles look, as CSS that works both on the player and on the preview.
const subCss = (s) => {
  const o = s.subOutline;
  return `color:${s.subColor};background:${s.subBack};font-weight:${s.subBold ? 600 : 400};text-shadow:${o ? `-1px -1px 2px ${o},1px -1px 2px ${o},-1px 1px 2px ${o},1px 1px 2px ${o},0 0 4px ${o}` : 'none'};`;
};

const makeSettings = (x) => {
  const TV = !!window.HomestandTV; // the TV app shares these pages, minus what only a PC needs
  const { view, call, apply, go, remember, last, Addons } = x;
  const S = () => x.state();
  const save = async (patch) => { apply(await call('settings:save', patch)); x.styled(); };
  const many = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

  // ---- rows ----
  const label = (name, hint) => h('div', null, h('b', null, name), hint && h('small', null, hint));
  const row = (name, hint, ...control) => h('label.set', null, label(name, hint), ...control);
  // Where downloads go. The Library shows it too, once there are any.
  const folderRow = () => {
    const at = h('small', null, '…');
    const ask = (o) => call('download:folder', o).then((p) => { at.textContent = p; });
    ask();
    return h('div.set', null, h('div', null, h('b', null, 'Folder for downloads'), at), h('button.btn', { onclick: () => ask({ choose: true }) }, 'Change folder'));
  };
  const toggle = (key, name, hint, then) => row(name, hint, h('input', { type: 'checkbox', checked: !!S().settings[key], onchange: async (e) => { await save({ [key]: e.target.checked }); then?.(); } }));
  const choose = (key, name, hint, opts, then) => row(name, hint, h('select', { onchange: async (e) => { await save({ [key]: opts[e.target.selectedIndex][0] }); then?.(); } }, opts.map(([v, t]) => h('option', { selected: v === S().settings[key] }, t))));
  // A percentage: a slider with a mouse, a list with a remote.
  const percent = (key, name, hint) => {
    if (TV) return choose(key, name, hint, [...new Set([5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, S().settings[key]])].sort((a, b) => a - b).map((n) => [n, `${n}%`]));
    const said = h('output', null, `${S().settings[key]}%`);
    return row(name, hint, h('div.pct', null, h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(S().settings[key]), 'aria-label': name, oninput: (e) => { said.textContent = `${e.target.value}%`; }, onchange: (e) => save({ [key]: +e.target.value }) }), said));
  };
  const card = (name, ...rows) => h('section.sgroup', null, name && h('h2', null, name), h('div.scard', null, ...rows.flat().filter(Boolean)));

  // Rows that are seldom needed, folded away under one line. While searching they're an ordinary group, so they can be found.
  const unfolded = new Set();
  const fold = (name, hint, ...rows) => {
    rows = rows.flat().filter(Boolean);
    if (q) return card(name, ...rows);
    const inner = h('div.folded', { hidden: !unfolded.has(name) }, ...rows);
    const head = h('button.set.fold', { type: 'button', 'aria-expanded': String(!inner.hidden), onclick: () => {
      inner.hidden = !inner.hidden;
      head.setAttribute('aria-expanded', String(!inner.hidden));
      if (inner.hidden) unfolded.delete(name); else unfolded.add(name);
    } }, label(name, hint), icon('right', 18));
    return h('div.foldbox', null, head, inner);
  };

  // ---- sections ----
  function look() {
    const s = S().settings;
    const want = { sports: 'auto', live: 'auto', vod: 'auto', ...s.homeRows };
    const part = (k, name, hint) => row(name, hint, h('select', { onchange: (e) => save({ homeRows: { ...want, [k]: e.target.value } }) }, [['auto', 'Automatic'], ['show', 'Always show'], ['hide', 'Never show']].map(([v, t]) => h('option', { value: v, selected: v === want[k] }, t))));
    return [
      card('Display', choose('zoom', 'Interface size', TV ? 'Makes everything on screen bigger or smaller.' : 'Ctrl and + or − also works.', [[0.8, '80%'], [0.9, '90%'], [1, '100%'], [1.1, '110%'], [1.25, '125%'], [1.5, '150%'], ...(TV ? [] : [[1.75, '175%']])]),
        TV && row('Home screen', 'What Homestand opens on.', h('select', { onchange: (e) => save({ opens: e.target.value }) }, App.OPENS.map((id) => h('option', { value: id, selected: id === App.opens }, x.LABEL[id])))),
        toggle('blurNew', 'Blur unwatched episode pictures', 'Avoids spoilers.'),
        !TV && toggle('light', 'Lower usage', 'For older or slower PCs. Keeps much less video in memory, so skipping far back may take a moment to load. Artwork stays still, and intros aren’t learned ahead of time. Picture quality stays the same. Memory use drops from the next video you play.')),
      !TV && card('Home', part('vod', 'Movies and shows', window.makeNow ? 'Choose Never show to leave a section out.' : 'Automatic puts what you watch most first, and drops sections you never use.'), part('live', 'Channels'), part('sports', 'Games')),
      card('Sidebar', x.navOrder().map((id, i, all) => {
        const move = (d) => { const n = [...all]; n.splice(i, 1); n.splice(i + d, 0, id); x.saveNav(n).then(() => draw()); };
        const hidden = s.navHidden.includes(id);
        const kid = x.KIDS[id];
        // A button can sit under another one and move with it, or be separate.
        const split = kid && h('button.btn.small', { onclick: () => {
          const out = x.loose().includes(kid);
          save({ navLoose: out ? x.loose().filter((q) => q !== kid) : [...x.loose(), kid], ...(out ? { navHidden: s.navHidden.filter((q) => q !== kid) } : {}) }).then(() => draw());
        } }, x.child(id) ? `Separate ${x.LABEL[kid]}` : `Put ${x.LABEL[kid]} back under it`);
        return h('div.set.navset', null, label(x.LABEL[id], x.child(id) && `Includes ${x.LABEL[kid]}`), h('div.grow'), split,
          h('button.arrow', { disabled: i === 0, 'aria-label': `Move ${x.LABEL[id]} up`, onclick: () => move(-1) }, icon('up', 16)),
          h('button.arrow', { disabled: i === all.length - 1, 'aria-label': `Move ${x.LABEL[id]} down`, onclick: () => move(1) }, icon('down', 16)),
          h('input', { type: 'checkbox', checked: !hidden, 'aria-label': `Show ${x.LABEL[id]}`, onchange: () => save({ navHidden: hidden ? s.navHidden.filter((q) => q !== id) : [...s.navHidden, id] }).then(() => draw()) }));
      }))
    ].filter(Boolean);
  }
  const Servers = makeServers({ sheet: x.sheet, openSheet: x.openSheet, apply, state: S });
  function content() {
    const { mode, addons, bring } = Addons.settingsParts(() => draw());
    return [card('Movies and shows', mode, bring, Addons.on() && choose('sourceOrder', 'Order of sources', 'Best picture puts sharp files of a sensible size first, neither squeezed nor huge, and otherwise keeps the add-on’s own order. Easiest to play prefers 1080p over big 4K files.', [['best', 'Best picture'], ['easy', 'Easiest to play'], ['addon', 'As the add-on lists them']]), toggle('fetchInfo', 'Look up posters, genres and descriptions', 'For playlist titles. Uses Cinemeta, Metahub and IMDb, which are public movie databases. The first two are sent the titles or IMDb numbers you browse. IMDb data is a 240 MB download, at most every two weeks unless many new titles appear.')),
      h('section.sgroup', null, h('h2', null, 'Add-ons'), addons), Servers.card({ card, label, draw: () => draw() })];
  }
  function player() {
    const s = S().settings;
    const sample = h('span');
    const paint = () => { sample.style.cssText = subCss(S().settings) + `font-size:${20 * S().settings.subSize / 100}px`; box.style.setProperty('--at', `${(-S().settings.subLine - 1) * 9 + 4}%`); };
    sample.textContent = "I'll be there in a minute.";
    const box = h('div.subprev', { 'aria-label': 'Subtitle preview' }, sample);
    paint();
    const langs = [['', 'None'], ...SUB_LANGS];
    const colour = (key, name, off) => row(name, '', h('div.row', null, off && h('button.btn', { type: 'button', onclick: async (e) => { e.preventDefault(); await save({ [key]: '' }); paint(); draw(); } }, s[key] ? 'Turn off' : 'Off'),
      h('input', { type: 'color', value: s[key] || '#000000', 'aria-label': name, oninput: debounce(async (e) => { await save({ [key]: e.target.value }); paint(); }, 120) })));
    // The other way round in Settings: turned on, the page's own player is used.
    const earlier = row('Use the earlier player', 'Only if movies or shows don’t play right. Turns on by itself when there’s sound but no picture. Counts from the next one you open.', h('input', { type: 'checkbox', checked: s.mpv === false, onchange: (e) => save({ mpv: !e.target.checked }) }));
    const more = [
      fold('Trailers', 'Volume, and dubbed ones for anime',
        percent('trailerVol', 'Trailer volume', 'For trailers that start by themselves with sound.'),
        toggle('trailerDub', 'Dubbed trailers for anime', 'When there is one. Otherwise often in Japanese with subtitles.')),
      fold('Intros', 'How the timings are found',
        toggle('introListen', 'Listen for the theme song', 'Learns it from the sound of each episode. Nothing is sent anywhere.'),
        toggle('introAhead', 'Learn it ahead of time', 'From the start of the next two episodes, once for each show. Needs the setting above.'),
        toggle('skipLookup', 'Look timings up online', 'From IntroDB and AniSkip. They’re only sent which episode it is and its length.')),
      fold('Library and episodes', TV ? 'Finished titles and filler labels' : 'Finished titles, filler labels and the downloads folder',
        toggle('moveSeen', 'Move finished titles to Watched', 'Shows come back the day before a new season.'),
        toggle('fillers', 'Mark filler episodes in anime', 'From MyAnimeList, which is only sent the show’s number.'),
        !TV && folderRow()),
      fold('Advanced', TV ? 'Sources, smooth mode and frame rate' : 'Sources, live rewind, HDR, surround sound, earlier player',
        toggle('tryNext', 'Try another source by itself', 'When one from an add-on won’t open, up to twice.'),
        !TV && toggle('peeks', 'Preview pictures', 'Shown when you point at the position bar.'),
        !TV && toggle('liveRewind', 'Pause and rewind live TV', 'Keeps the last 30 minutes on this PC: 1 to 2 GB in HD, about 6 in 4K. Counts from the next channel you open.'),
        !TV && toggle('pauseMin', 'Pause when minimized', ''),
        !TV && toggle('surround', '5.1 surround sound', 'Leave off for headphones or stereo speakers.'),
        !TV && toggle('hdr', 'HDR output', 'For a monitor with HDR on in Windows (Win + Alt + B). Restarts Homestand.', () => call('restart')),
        TV && toggle('smooth', 'Smooth mode', 'When a movie or show keeps stuttering, carries on with a smaller copy. One press goes back.'),
        TV && toggle('matchRate', 'Match the TV to the film’s frame rate', 'Smoother films on a 60 Hz TV. The screen goes dark for a second or two when a film starts and ends.'),
        !TV && earlier)
    ];
    const looks = fold('Size and look', TV ? 'And a second language' : 'And a second language. Size and position are in the player’s subtitle menu too.', box,
      choose('subSize', 'Size', '', [...new Set([50, 75, 90, 100, 110, 125, 150, 200, s.subSize])].sort((a, b) => a - b).map((n) => [n, `${n}%`]), paint),
      choose('subLine', 'Position', '', Array.from({ length: 11 }, (_, i) => [-1 - i, i === 2 ? '10% (normal)' : `${i * 5}% up`]), paint),
      colour('subColor', 'Text color'),
      choose('subBack', 'Background', '', [['transparent', 'None'], ['#000000a6', 'Shaded'], ['#000000', 'Solid black']], paint),
      colour('subOutline', 'Outline', true),
      toggle('subBold', 'Bold', '', paint),
      choose('subLang2', 'Second language', 'Used when the first isn’t available.', langs),
      toggle('subOnly', 'List only these languages', 'Hides the rest in the player’s menu.'));
    return [
      card('Subtitles',
        choose('subLang', 'Language', '', langs),
        choose('subWhen', 'Show them', '', [['', 'Always'], ['foreign', 'When it’s another language'], ['off', 'Only when I turn them on']]),
        !q && looks),
      q && looks,
      card('Playing',
        toggle('skips', 'Skip intros and recaps', 'A button on episodes, when the timing is known.'),
        toggle('autoNext', 'Play the next episode by itself', ''),
        toggle('night', 'Night sound', 'Quiet voices louder, loud scenes softer. Also in the player, under Audio.', () => Player.night?.()),
        choose('autoTrailer', 'Trailers while browsing', '', [['', 'Off'], ['muted', 'Muted'], ['sound', 'With sound']])),
      ...(q ? more : [card('More', ...more)])
    ].filter(Boolean);
  }
  function lists() {
    const { settings: s, status, counts } = S();
    const src = (q) => {
      const a = (status.accounts || {})[q.id];
      const acc = a && a.account;
      const e = (status.errors || {})[q.id];
      return h('div.set', null, h('div', null, h('b', null, q.name),
        h('small', null, a ? `${many(a.live, 'channel')}${a.slim ? '' : `, ${many(a.movie, 'movie')}, ${many(a.series, 'show')}`}. Updated ${new Date(a.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : status.loading ? 'Loading…' : 'Not loaded yet.'),
        acc && h('small', null, [acc.expires && `Subscription ends ${new Date(acc.expires).toLocaleDateString()}`, acc.max && `${acc.max} connection${acc.max > 1 ? 's' : ''} allowed`].filter(Boolean).join('. ')),
        e && h('small.bad', null, e)), h('button.btn', { onclick: () => x.editSource(q) }, 'Edit'));
    };
    return [card('Playlists', s.sources.map(src), h('div.set', null, label(s.sources.length ? 'Add another' : 'No playlist yet', s.sources.length ? '' : 'Add the M3U link or server login from your TV provider.'),
      h('div.row', null, s.sources.length > 0 && h('button.btn', { disabled: !!status.loading, onclick: () => call('refresh') }, status.loading ? 'Updating…' : 'Update now'), TV && h('button.btn', { onclick: phoneSetup }, 'From your phone'), h('button.btn.primary', { onclick: () => x.editSource() }, 'Add playlist')))),
    card('My channels', h('div.set', null, label(x.areaText(), `${(counts.shown || 0).toLocaleString()} of ${(counts.live || 0).toLocaleString()} channels listed. Choose a cable lineup, US only, or everything, and set your city.`), h('button.btn', { disabled: !counts.live, onclick: x.areaSheet }, 'Change')),
      toggle('guideBackup', 'Fill gaps in the TV guide', 'When your provider’s guide is missing US channels, get their listings from epgshare01, a free public guide. With a city chosen, local stations are about 60 MB, once a day. Nothing about you or your playlist is sent.'))];
  }
  function leagues() {
    const s = S().settings;
    const pick = (key) => (l) => row(l.name, '', h('input', { type: 'checkbox', checked: s[key].includes(l.id), onchange: (e) => { s[key] = e.target.checked ? [...s[key], l.id] : s[key].filter((q) => q !== l.id); save({ [key]: s[key] }); } }));
    return [card('Sports to follow', S().leagues.map(pick('leagues'))), card('Also show on the Sports page', S().sportsExtras.map(pick('sportsExtra')))];
  }
  // ---- backup ----
  const mb = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3)).toLocaleString()} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`);
  const day = (t) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  function backup() {
    const s = S().settings;
    const you = h('small', null, '…');
    const room = h('small', null, '…');
    const ran = h('small');
    api.call('backup:info').then((i) => {
      you.textContent = `${many(i.saved, 'title')} in your Library, ${i.watched.toLocaleString()} movies and episodes watched, ${i.started.toLocaleString()} in progress, ${i.liked.toLocaleString()} liked, ${many(i.channels, 'starred channel')}.`;
      room.textContent = `${mb(i.own)} for everything above plus your settings. Channel lists, the guide and movie details take another ${mb(i.lists)}, and download again by themselves.`;
      ran.textContent = i.auto.error || (s.backupDir && i.auto.at ? `Last saved ${day(i.auto.at)}.` : '');
      ran.className = i.auto.error ? 'bad' : '';
    }).catch(() => {});
    const line = (name, ...more) => h('div.set', null, h('div', null, h('b', null, name), ...more));
    const people = x.Profiles.card({ card, label, toggle, draw: () => draw() });
    const who = S().profiles.list;
    const profile = card(who.length > 1 ? `${who.find((p) => p.id === S().profiles.now)?.name}’s profile` : 'Your profile', line('What’s saved', you), line('Space used', room));
    const sync = traktCard();
    const move = card('Another device', h('div.set', null, label('Send this setup to another device', `Copies what’s on this ${HERE} to Homestand on another PC or TV. That one shows a code, and you type it here.`), h('button.btn.primary', { onclick: sendSetup }, 'Send')),
      h('div.set', null, label('Get a setup from another device', 'Shows a code to type on the one that’s already set up.'), h('button.btn', { onclick: getSetup }, 'Show a code')));
    if (TV) return [people, profile, sync, move, card('Backup', h('div.set', null, label('Back up or restore', 'Saves your Library, history, likes and settings to a phone or computer, or brings them back. Do this now and then, because a backup is the only copy if this TV is reset.'), h('button.btn.primary', { onclick: phoneSheet }, 'Use phone or computer')))];
    return [people, profile, sync, move,
      card('Backup', toggle('backupLinks', 'Include playlist logins and add-on links', 'With these, a new computer is ready to go after restoring. Anyone who gets the file could use them, so keep it private.'),
        h('div.set', null, label('Save a backup', 'One file with your Library, history, likes and settings.'), h('button.btn.primary', { onclick: async () => { if (await call('backup:save')) toast('Backup saved'); } }, 'Save')),
        h('div.set', null, h('div', null, h('b', null, 'Automatic backup'), h('small', null, s.backupDir || 'Saves a copy each day you use Homestand and keeps the last 14. Choose a OneDrive folder or another drive, so it survives if this PC doesn’t.'), ran),
          h('div.row', null, s.backupDir && h('button.btn', { onclick: async () => { apply(await call('backup:folder', false)); draw(); } }, 'Turn off'), h('button.btn', { onclick: async () => { apply(await call('backup:folder', true)); draw(); } }, s.backupDir ? 'Change folder' : 'Choose folder')))),
      card('Restore', h('div.set', null, label('Restore from a backup', 'Works with backups from a PC or a TV. It adds to what’s here and never removes anything.'), h('button.btn', { onclick: restoreSheet }, 'Choose file')))];
  }
  // Everything on screen may have changed, so start the page afresh once they've read the result.
  function restored(d, from) {
    const got = [many(d.saved, 'title') + ' added to your Library', `${d.watched.toLocaleString()} watched`, many(d.liked, 'like'), d.playlists && many(d.playlists, 'playlist'), d.addons && many(d.addons, 'add-on')].filter(Boolean);
    x.sheet.addEventListener('close', () => location.reload(), { once: true });
    x.openSheet(h('h2', null, from ? `Copied from ${from}` : 'Restored'), h('p.copied', null, `New here: ${got.join(', ')}.`), h('button.btn.primary', { onclick: () => x.sheet.close() }, 'Done'));
  }
  // ---- from one device to another, with a code ----
  const HERE = TV ? 'TV' : 'PC';
  // The new one: show the code and wait. What was sent is already in place by the time it says so.
  async function getSetup() {
    const body = h('div.import');
    const begin = async () => {
      body.replaceChildren(h('div.spin.inline'));
      try {
        const { code, at } = await api.call('transfer:wait');
        if (!x.sheet.open) { api.call('transfer:stop'); return; }
        body.replaceChildren(h('p.dim', null, 'On the Homestand that’s already set up, open Settings, then Profiles and backup, choose Send, and type this code.'),
          h('div.linkcode', null, h('b.code', null, code)), h('p.srcwait', null, h('i.spin.tiny'), 'Waiting for the other device…'),
          h('p.dim', null, `This ${HERE} is at ${at}. Both need to be on the same network and up to date, with any VPN off.${TV ? '' : ' If Windows asks about network access, choose Allow.'}`), h('button.btn', { onclick: () => x.sheet.close() }, 'Cancel'));
      } catch (e) { again(e.message); }
      if (window.TV) window.TV.land?.(body.querySelector('button'));
    };
    const again = (why) => { body.replaceChildren(h('p', { role: 'alert' }, why), h('button.btn.primary', { onclick: begin }, 'Show a new code')); if (window.TV) window.TV.land?.(body.querySelector('button')); };
    getSetup.said = (m) => { getSetup.said = null; if (m.done) restored(m.done, m.from || 'your other device'); else if (body.isConnected) { again(m.over === 'tries' ? 'That code was tried too many times, so it no longer works.' : 'That code ran out.'); getSetup.said = said; } };
    const { said } = getSetup;
    x.openSheet(h('h2', null, `Copy a setup to this ${HERE}`), body);
    x.sheet.addEventListener('close', () => api.call('transfer:stop'), { once: true });
    await begin();
  }
  api.on('transfer', (m) => getSetup.said?.(m));
  // The one that's set up: type the code, choose what goes.
  function sendSetup() {
    const code = h('input.trcode', { type: 'text', inputmode: 'numeric', maxlength: '11', placeholder: '000 000 000', 'aria-label': 'Code on the other device', autocomplete: 'off', spellcheck: 'false' });
    code.addEventListener('input', () => { const at = code.selectionStart === code.value.length; if (at) code.value = code.value.replace(/\D/g, '').slice(0, 9).replace(/(...)(?=.)/g, '$1 '); });
    const opt = (name, hint) => { const i = h('input', { type: 'checkbox', checked: true }); return { i, el: h('label.set', null, label(name, hint), i) }; };
    const links = opt('Playlists and add-ons', 'With their logins, so it’s ready to use. Sent encrypted, straight to the other device.');
    const history = opt('Library, history and likes', 'For every profile.');
    const prefs = opt('Settings', 'Replaces the preferences on the other device.');
    const say = h('p', { role: 'alert' });
    const b = h('button.btn.primary', null, 'Send');
    const body = h('form.import', { onsubmit: async (e) => {
      e.preventDefault();
      if (b.disabled) return;
      b.disabled = true;
      say.className = 'dim';
      say.textContent = 'Sending…';
      try {
        const r = await api.call('transfer:send', { code: code.value, links: links.i.checked, history: history.i.checked, prefs: prefs.i.checked });
        body.replaceChildren(h('p', null, `Done. ${r.name[0].toUpperCase() + r.name.slice(1)} has your setup now. Nothing changed on this ${HERE}.`), h('p.dim', null, 'Trakt, Jellyfin and Plex need signing in again there.'), h('button.btn.primary', { type: 'button', onclick: () => x.sheet.close() }, 'Done'));
        if (window.TV) window.TV.land?.(body.querySelector('button'));
      } catch (err) { say.className = 'bad'; say.textContent = err.message; b.disabled = false; }
    } }, h('p.dim', null, 'On the new device, choose Copy from another device on its first screen, or Show a code in Settings, Profiles and backup. Then type its code here.'), code, links.el, history.el, prefs.el, say, b);
    x.openSheet(h('h2', null, 'Send this setup'), body);
    code.focus();
  }
  async function restoreSheet() {
    const f = await call('backup:open');
    if (!f) return;
    const opt = (on, name, hint) => { const i = h('input', { type: 'checkbox', checked: on, disabled: !on }); return { i, el: h('label.set', null, label(name, hint), i) }; };
    const history = opt(true, 'Library, history and likes', `${many(f.saved, 'title')} saved, ${f.watched.toLocaleString()} watched, ${f.liked.toLocaleString()} liked.`);
    const prefs = opt(true, 'Settings', 'Replaces your current preferences.');
    const links = opt(f.playlists + f.addons > 0, 'Playlists and add-ons', f.playlists + f.addons ? `${many(f.playlists, 'playlist')}, ${many(f.addons, 'add-on')}. Ones you already have are skipped.` : 'Not in this backup. Add your playlist before restoring, or starred channels won’t show.');
    x.openSheet(h('h2', null, 'Restore from a backup'), h('div.import', null, h('p.dim', null, f.made ? `Made ${day(f.made)}.` : ''), history.el, prefs.el, links.el,
      h('button.btn.primary', { onclick: async () => restored(await call('backup:restore', { history: history.i.checked, prefs: prefs.i.checked, links: links.i.checked })) }, 'Restore')));
  }
  // On a TV there's nowhere to put a file, so a phone or computer on the same network fetches or sends it.
  async function phoneSheet() {
    const { url, qr } = await call('share:start');
    x.sheet.addEventListener('close', () => api.call('share:stop'), { once: true });
    x.openSheet(h('h2', null, 'Back up or restore'), h('div.import', null, h('p.dim', null, 'Use a phone or computer on the same Wi-Fi as this TV.'),
        h('div.linkcode', null, h('img', { src: qr, alt: 'QR code for the backup page' }), h('div', null, h('b.addr', null, url.slice(7, url.lastIndexOf('/') + 1), h('wbr'), url.slice(url.lastIndexOf('/') + 1)), h('small', null, 'Scan with a phone’s camera, or type this address into a web browser. Keep this window open until you’re done.'))),
        h('button.btn', { onclick: () => x.sheet.close() }, 'Done')));
  }
  // Setting up from a phone: paste a playlist and add-on links there instead of typing them with a remote.
  async function phoneSetup() {
    let r;
    try { r = await call('share:start', { setup: true }); } catch (e) { x.openSheet(h('h2', null, 'Set up from your phone'), h('p', null, e.message), h('button.btn', { onclick: () => x.sheet.close() }, 'Close')); return; }
    const say = h('p.say', { role: 'status' });
    let got = false;
    x.sheet.addEventListener('close', () => { api.call('share:stop'); if (got) location.reload(); }, { once: true });
    x.openSheet(h('h2', null, 'Set up from your phone'), h('div.import', null, h('p.dim', null, 'On a phone or computer on the same Wi-Fi as this TV, open this page. Paste your playlist link or server login, any add-on links, or the code of a Sources setup, then send them here.'),
        h('div.linkcode', null, h('img', { src: r.qr, alt: 'QR code for the setup page' }), h('div', null, h('b.addr', null, r.url.slice(7, r.url.lastIndexOf('/') + 1), h('wbr'), r.url.slice(r.url.lastIndexOf('/') + 1)), h('small', null, 'Scan with a phone’s camera, or type this address into a web browser.'))),
        say, h('button.btn.primary', { onclick: () => x.sheet.close() }, 'Done')));
    phoneSetup.said = (m) => { got = true; say.textContent = `Added ${[m.playlists && 'your playlist', m.addons && many(m.addons, 'add-on'), m.trakt && 'your Trakt Client ID', m.sources && 'your Sources setup'].filter(Boolean).join(' and ')}. Send more, or press Done to start.`; };
  }
  if (TV) api.on('share', (m) => { if (m.setup) phoneSetup.said?.(m.setup); else if (m.restored) restored(m.restored); else if (m.over) x.sheet.close(); });

  function keys() {
    const line = (name, ...ks) => h('div.set', null, label(name), h('div.keys', null, ks.map((k) => (k === 'or' || k === '+' ? h('span', null, k) : h('kbd', null, k)))));
    return [
      card('Anywhere', line('Search', 'Ctrl', '+', 'K'), line('Interface size', 'Ctrl', '+', '−', 'or', 'Ctrl', '+', 'Plus', 'or', 'Ctrl', '+', '0'), line('Full screen', 'F11'), line('Close a title', 'Esc')),
      card('Player', line('Play or pause', 'Space'), line('Skip 10 seconds', '←', 'or', '→'), line('Skip 30 seconds', 'J', 'or', 'L'), line('Volume', '↑', 'or', '↓'), line('Mute', 'M'), line('Full screen', 'F'),
        line('Next episode', 'N'), line('Skip intro or recap', 'S'), !TV && line('Picture in picture: add a second video', 'I'), !TV && line('Small window on top of other apps', 'Shift', '+', 'I'), !TV && line('Fit, crop or stretch the picture', 'Z'), line('Playback speed', '[', 'or', ']'), line('Subtitles on or off', 'C'), line('Subtitle size', '-', 'or', '='), line('Subtitle timing (add-on subtitles)', 'G', 'or', 'H'), line('Leave full screen, or shrink the player', 'Esc')),
      card('TV guide and channels', line('Move around the guide', '↑', '↓', '←', '→'), line('Watch, then full screen', 'Enter'), line('Change channel', 'Page Up', 'or', 'Page Down'))
    ];
  }
  function about() {
    // What went wrong and put itself right, for finding out why. Only there when something has.
    const hiccups = h('small');
    const past = TV && h('div.set', { hidden: true }, h('div', null, h('b', null, 'Recent hiccups'), hiccups));
    if (TV) api.call('tv:trouble').then((l) => { past.hidden = !l.length; hiccups.replaceChildren(...l.slice(-6).reverse().map((t) => h('div', null, `${day(+t.split(' ')[0])}: ${t.slice(t.indexOf(' ') + 1)}`))); }).catch(() => {});
    return [card('', h('div.set', null, label(`Homestand ${S().version || ''}`, 'A player for your own playlist and add-ons. It comes with no channels, movies or shows.'), window.Update && window.Update.row()),
      window.Update && (TV || S().updates) && toggle('updates', 'Offer new versions', 'Looks for a new version now and then, and asks before anything is downloaded. When this is off, it only looks when you press Check for updates.'), past),
      card('Privacy', h('div.set', null, label('What stays here', `Your playlist, add-on links, Library and watch history are kept on this ${TV ? 'device' : 'PC'}.${TV ? '' : ' Logins and links are encrypted.'} There are no ads, accounts or tracking.`)),
        h('div.set', null, label('What goes out', `Homestand contacts your TV provider, ESPN for scores, the add-ons you install, and public movie databases for artwork.${TV || S().updates ? ' It asks GitHub whether there’s a newer version.' : ''}`)))];
  }
  const SECTIONS = [
    ['Preferences', [['look', 'grid', 'Interface', look], ['content', 'movies', 'Movies and add-ons', content], ['sources', 'sources', 'Sources', x.Sources.page], ['player', 'play', 'Player', player], ['backup', 'lib', 'Profiles and backup', backup]]],
    ['Live TV', [['lists', 'live', 'Playlists and channels', lists], ['leagues', 'sports', 'Sports', leagues]]],
    ['Help', [...(TV ? [] : [['keys', 'keys', 'Shortcuts', keys]]), ['about', 'info', 'About', about]]]
  ];
  const flat = SECTIONS.flatMap(([, l]) => l);
  // The Sources page is one piece, so a search finds the way to it.
  const found = () => card('Sources', h('div.set', null, label('Which sources are listed, and how they look', 'Filter by language, quality, size, release type or any word. Dubs first, cam recordings left out, colored labels, markers for add-ons and sites, and setups for movies, TV shows and anime.'), h('button.btn', { onclick: () => go('settings', 'sources') }, 'Open Sources')));

  // ---- Trakt: what's watched, kept in step with other devices and Stremio ----
  // On a TV only in the private build that has it switched on.
  function traktCard() {
    if (TV && !window.HomestandMine) return null;
    const t = S().settings.trakt || {};
    const ago = (n) => { const m = Math.round((Date.now() - n) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : day(n); };
    const about = 'Keeps what you’ve watched, and where you stopped, the same on this ' + (TV ? 'TV' : 'PC') + ', your other devices and Stremio. Movies and shows from add-ons only; live TV isn’t sent.';
    if (t.on) {
      return card('Trakt', h('div.set', null, label(`Connected as ${t.user}`, t.error ? `Last try failed: ${t.error}` : t.at ? `Last checked ${ago(t.at)}. Checks again every 15 minutes.` : about),
        h('div.row', null, h('button.btn.traktsync', { onclick: async (e) => { e.target.disabled = true; try { apply(await call('trakt:sync')); toast('Up to date with Trakt'); } catch (err) { toast(err.message); } draw(); } }, 'Sync now'),
          h('button.btn', { onclick: async () => { apply(await call('trakt:off')); draw(); } }, 'Disconnect'))),
        toggle('sharePicks', 'Same source on every device', 'Resume plays the source you last used, even if that was on another device. File names are kept on a private list called Homestand in your Trakt account.', () => { if (S().settings.sharePicks) call('trakt:sync').then(apply).catch(() => {}); }),
        !TV && !t.built && keysRow(true));
    }
    if (t.keys) return card('Trakt', h('div.set', null, label('Connect to Trakt', about), h('button.btn.primary', { onclick: traktSheet }, 'Connect')), !TV && !t.built && keysRow(true));
    if (TV) return card('Trakt', h('div.set', null, label('Connect to Trakt', about + ' First make a free Trakt app of your own at trakt.tv/oauth/applications, then send its Client ID from your phone.'), h('button.btn', { onclick: phoneSetup }, 'Add from your phone')));
    return card('Trakt', h('div.set', null, label('Connect to Trakt', about + ' First make a free Trakt app: any name, and urn:ietf:wg:oauth:2.0:oob as its redirect address. Then copy its Client ID below, and its Client Secret if Trakt shows one.'),
      h('button.btn', { onclick: () => call('trakt:site') }, 'Open Trakt')), keysRow(false));
  }
  function keysRow(have) {
    const id = h('input', { type: 'text', placeholder: 'Client ID', 'aria-label': 'Trakt Client ID', spellcheck: false });
    const secret = h('input', { type: 'password', placeholder: 'Client Secret (if it has one)', 'aria-label': 'Trakt Client Secret, if it has one' });
    return h('div.set.traktkeys', null, label(have ? 'Use a different Trakt app' : 'Your Trakt app', 'Kept on this PC, encrypted.'), id, secret,
      h('button.btn', { onclick: async () => { try { apply(await call('trakt:keys', { id: id.value, secret: secret.value })); draw(); } catch (e) { toast(e.message); } } }, 'Save'));
  }
  async function traktSheet() {
    let c;
    try { c = await call('trakt:start'); } catch (e) { toast(e.message); return; }
    const say = h('p.dim', { role: 'status' }, h('i.spin.tiny'), ' Waiting for the code…');
    x.openSheet(h('h2', null, 'Connect to Trakt'), h('div.import', null, h('p', null, `On your phone or computer, go to`), h('p.traktsite', null, c.url.replace(/^https?:\/\//, '')),
      h('p', null, 'and enter this code:'), h('p.linkcode.traktcode', null, c.code), say, h('p.dim', null, `The code works for ${c.minutes} minutes.`)));
    const sheet = document.getElementById('sheet');
    const stop = () => call('trakt:cancel').catch(() => {});
    sheet.addEventListener('close', stop, { once: true });
    try {
      apply(await call('trakt:wait'));
      sheet.removeEventListener('close', stop);
      sheet.close();
      toast(`Connected to Trakt as ${S().settings.trakt.user}`);
      draw();
      if (TV) setTimeout(() => window.TV.start(view.querySelector('.traktsync')), 100); // not on Disconnect
    } catch (e) { if (e.message !== 'cancelled' && sheet.open) say.replaceChildren(e.message); }
  }
  api.on('trakt', async (d) => {
    const b = await call('boot').catch(() => null);
    if (b) apply(b);
    if (d.signedOut) toast('Trakt signed this device out. Connect again in Settings.');
    if (d.synced || d.lists) redraw();
  });
  // Not underneath a video or an open title: once that's closed.
  let owed = 0;
  function redraw() {
    clearTimeout(owed);
    if (Player.isFull() || document.querySelector('.details, dialog[open]')) owed = setTimeout(redraw, 1500); else App.refresh();
  }

  // ---- page ----
  let at = 'look';
  let q = '';
  let draw = () => {};
  function page(section) {
    at = flat.some(([id]) => id === section) ? section : flat.some(([id]) => id === last.settings) ? last.settings : S().settings.sources.length || Addons.on() ? 'look' : 'lists';
    q = '';
    const body = h('div.sbody');
    const menu = h('div.smenu');
    const find = h('input', { type: 'search', placeholder: 'Search settings', 'aria-label': 'Search settings', oninput: () => { q = find.value.trim().toLowerCase(); draw(true); } });
    draw = (top) => {
      const was = body.scrollTop;
      menu.replaceChildren(...SECTIONS.flatMap(([name, l]) => [h('h4', null, name), ...l.map(([id, ic, t]) => h('button.snav' + (!q && id === at ? '.on' : ''), { 'aria-current': !q && id === at ? 'page' : null, onclick: () => { at = id; q = find.value = ''; remember('settings', id); draw(true); } }, icon(ic, 18), t))]));
      const warn = !S().ffmpeg && h('div.set.warn', null, label('ffmpeg is missing', 'It normally comes with the app. Reinstall Homestand, or choose a folder containing ffmpeg.exe and ffprobe.exe.'), h('button.btn', { onclick: async () => { apply(await call('pickFfmpeg')); draw(); } }, 'Choose folder'));
      let kids;
      if (q) {
        // Draw everything, then keep the rows that mention what was typed.
        const words = q.split(/\s+/);
        kids = flat.flatMap(([id, , , make]) => (id === 'sources' ? [found()] : make())).filter((g) => {
          if (words.every((w) => (g.querySelector('h2')?.textContent || '').toLowerCase().includes(w))) return true;
          let n = 0;
          for (const r of g.querySelectorAll('.set, .addform, .subprev')) { if (words.every((w) => r.textContent.toLowerCase().includes(w))) n++; else r.remove(); }
          return n > 0;
        });
        if (!kids.length) kids = [h('div.empty', null, `No settings match “${find.value.trim()}”.`)];
      } else kids = flat.find(([id]) => id === at)[3]();
      body.replaceChildren(...[h('h1', null, q ? 'Search results' : flat.find(([id]) => id === at)[2]), warn, ...kids].filter(Boolean));
      body.scrollTop = top === true ? 0 : was;
    };
    view.replaceChildren(h('div.settings2', null, h('aside.sside', null, find, menu), body));
    draw(true);
    // Redrawing would wipe a link that's being typed, or close a menu that's open.
    x.setRefresh(() => { if ((at !== 'sources' || q) && !document.getElementById('sheet').open && !view.querySelector('.addform textarea')?.value && !body.contains(document.activeElement)) draw(); });
  }
  return { page, save, phoneSetup, getSetup };
};
