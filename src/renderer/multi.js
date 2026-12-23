'use strict';
// Multiview: up to four streams on screen at once, any mix of channels, games, films and episodes.
// Open it from Sports, then browse as usual: whatever you'd normally play is added as a tile instead.
// Each tile is its own stream from the main process (media.js "tiles"), played by its own StreamPlayer.
// The TV has its own version (tv-multi.js); this one is for a mouse and keyboard.
(() => {
  if (window.HomestandTV) return;
  document.head.append(h('link', { rel: 'stylesheet', href: 'multi.css' }));
  // Each layout: name, and a box per stream as parts of a 16:9 stage [left, top, width, height]. Every box is 16:9.
  const LAYOUTS = {
    1: [['full', 'Full screen', [[0, 0, 1, 1]]]],
    2: [['side', 'Side by side', [[0, 0.25, 0.5, 0.5], [0.5, 0.25, 0.5, 0.5]]],
      ['corner', 'Full screen with a small one on top', [[0, 0, 1, 1], [0.7, 0.68, 0.28, 0.28]]],
      ['big', 'One big, one small', [[0, 0.125, 0.75, 0.75], [0.75, 0.125, 0.25, 0.25]]],
      ['stack', 'Top and bottom', [[0.25, 0, 0.5, 0.5], [0.25, 0.5, 0.5, 0.5]]]],
    3: [['big', 'One big, two small', [[0, 1 / 6, 2 / 3, 2 / 3], [2 / 3, 1 / 6, 1 / 3, 1 / 3], [2 / 3, 0.5, 1 / 3, 1 / 3]]],
      ['pyramid', 'Two above, one below', [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0.25, 0.5, 0.5, 0.5]]],
      ['across', 'Three across', [[0, 1 / 3, 1 / 3, 1 / 3], [1 / 3, 1 / 3, 1 / 3, 1 / 3], [2 / 3, 1 / 3, 1 / 3, 1 / 3]]]],
    4: [['grid', 'Grid', [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]]],
      ['big', 'One big, three small', [[0, 0.125, 0.75, 0.75], [0.75, 0.125, 0.25, 0.25], [0.75, 0.375, 0.25, 0.25], [0.75, 0.625, 0.25, 0.25]]],
      ['below', 'One big, three below', [[0.125, 0, 0.75, 0.75], [0.125, 0.75, 0.25, 0.25], [0.375, 0.75, 0.25, 0.25], [0.625, 0.75, 0.25, 0.25]]]]
  };
  const MAX = 4;
  const saved = (() => { try { return JSON.parse(localStorage.multi || '{}'); } catch { return {}; } })();
  const M = { slots: (saved.slots || []).slice(0, MAX), layout: saved.layout || {}, on: false, sel: 0, picking: false, replace: -1, zoom: -1, paused: false, muted: false, vol: Math.min(1, Math.max(0, +(localStorage.multiVol ?? 1))), limit: null };
  const keep = () => { localStorage.multi = JSON.stringify({ layout: M.layout, slots: M.slots.map(({ ref: { pick, ...ref }, meta }) => ({ ref, meta })) }); };
  const layoutOf = (n) => LAYOUTS[n].find((l) => l[0] === M.layout[n]) || LAYOUTS[n][0];
  const name = (s) => s.meta.title + (s.meta.sub && s.ref.kind === 'episode' ? ` · ${s.meta.sub}` : '');
  const glyph = () => h('span.mxglyph', null, h('i'), h('i'), h('i'), h('i'));
  // Add-on sources come from elsewhere; only the provider's own streams count against its limit.
  const fromProvider = (s) => !String(s.ref.id).startsWith('a|');
  const providerCount = () => M.slots.filter(fromProvider).length;
  const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const speaker = (on) => h('span.mxspk', { 'aria-hidden': 'true' }, on ? '🔊' : '🔇');

  // ---- choosing what to watch ----
  const sheet = h('dialog.mxsheet', { 'aria-label': 'Multiview' });
  document.body.append(sheet);
  const bannerText = h('span');
  const banner = h('div.mxpick', { hidden: true }, glyph(), h('b', null, 'Multiview'), bannerText,
    h('button.btn', { onclick: () => cancelPick() }, 'Back to Multiview'));
  document.body.append(banner);
  const mini = (n, l) => h('span.mxmini', null, l[2].map((r) => h('i', { style: `left:${r[0] * 100}%;top:${r[1] * 100}%;width:${r[2] * 100}%;height:${r[3] * 100}%` })));
  function limitNote() {
    const L = M.limit;
    if (!L) return null;
    const n = providerCount();
    if (n > L) return h('p.mxwarn', null, `Your provider allows ${many(L, 'stream')} at once, and these use ${n}. The extra ones will probably be refused unless your plan allows more. Add-on sources don't count.`);
    if (n === L && M.slots.length < MAX) return h('p.mxnote', null, `Your provider allows ${many(L, 'stream')} at once, and ${n === 1 ? 'this uses it' : 'these use them all'}. Another channel or playlist title will probably be refused; add-on sources don't count.`);
    return h('p.mxnote', null, `Your provider allows ${many(L, 'stream')} at once. Other devices watching count too.`);
  }
  function builder() {
    const n = M.slots.length;
    const row = (s, i) => h('div.mxrow', null, h('span.mxnum', null, String(i + 1)), App.art(s.meta.logo, s.meta.title.slice(0, 3), 'mxlogo'),
      h('div.mxwhat', null, h('b', null, s.meta.title), h('small', null, s.ref.kind === 'live' ? 'Live' : s.meta.sub || (s.ref.kind === 'movie' ? 'Movie' : ''))),
      i > 0 && h('button.btn', { title: 'Move up', onclick: () => { M.slots.splice(i - 1, 0, M.slots.splice(i, 1)[0]); keep(); builder(); } }, n > 2 ? 'Move up' : 'Make first'),
      h('button.btn', { onclick: () => { M.slots.splice(i, 1); keep(); builder(); } }, 'Remove'));
    const pick = (page, label) => h('button.btn', { disabled: n >= MAX, onclick: () => choose(page) }, label);
    sheet.replaceChildren(...[
      h('div.mxhead', null, h('h2', null, glyph(), 'Multiview'), h('div.grow'),
        h('button.btn.primary.mxgo', { disabled: !n, onclick: start }, n > 1 ? `Watch all ${n}` : 'Watch'),
        h('button.btn.mxx', { title: 'Close', 'aria-label': 'Close', onclick: () => sheet.close() }, icon('close', 16))),
      h('p.dim', null, 'Watch up to four at once: games, channels, movies or shows. The one with the gold frame is heard; the others stay silent. Click a picture to hear it.'),
      n ? h('div.mxrows', null, M.slots.map(row)) : h('p.mxnone', null, 'Nothing chosen yet.'),
      limitNote(),
      h('h3', null, n >= MAX ? 'Four is the most at once' : `Add ${n ? 'another' : 'something'} from`),
      h('div.mxadd', null, pick('sports', 'Sports'), pick('guide', 'TV Guide'), pick('live', 'Channels'), pick('vod', 'Movies & TV')),
      n >= 2 && h('h3', null, 'Layout'),
      n >= 2 && h('div.mxlayouts', null, LAYOUTS[n].map((l) => h('button.btn.mxlay' + (layoutOf(n) === l ? '.on' : ''), { onclick: () => { M.layout[n] = l[0]; keep(); builder(); } }, mini(n, l), l[1])))].filter(Boolean));
    if (!sheet.open) sheet.showModal();
  }
  async function openBuilder() {
    M.limit = await api.call('multi:limit').catch(() => null);
    builder();
  }
  function choose(page) {
    M.picking = true;
    M.replace = -1;
    sheet.close();
    bannerText.textContent = 'Choose a channel, game, movie or episode to add. Esc returns to Multiview.';
    banner.hidden = false;
    App.go(page);
  }
  function endPick() {
    M.picking = false;
    banner.hidden = true;
    if (Player.active()) Player.stop();
    for (const e of document.querySelectorAll('.details, .more')) e.remove();
  }
  function picked(ref, meta, start) {
    const slot = { ref, meta: { title: meta.title || '', sub: meta.sub || '', logo: meta.logo || '' }, start: start || 0 };
    const r = M.replace;
    endPick();
    if (r >= 0 && M.on) {
      // Replacing one tile while the others keep playing.
      M.replace = -1;
      const old = M.slots[r];
      slot.p = old.p;
      slot.gen = (old.gen || 0) + 1;
      M.slots[r] = slot;
      keep();
      back();
      open(r);
      return;
    }
    const dup = M.slots.some((s) => s.ref.id === ref.id);
    if (dup) toast('That one is already in Multiview');
    else if (M.slots.length < MAX) {
      M.slots.push(slot);
      if (M.limit && fromProvider(slot) && providerCount() > M.limit) toast(`Your provider allows ${many(M.limit, 'stream')} at once. This one may be refused.`);
    }
    keep();
    App.go('sports');
    setTimeout(builder, 30);
  }
  function cancelPick() {
    if (!M.picking) return;
    const r = M.replace;
    endPick();
    M.replace = -1;
    if (r >= 0 && M.on) { back(); open(r); return; } // put back what was there
    App.go('sports');
    setTimeout(builder, 30);
  }
  // While choosing, the next thing started becomes a tile instead of playing.
  const play = Player.play;
  Player.play = (ref, meta, start) => (M.picking ? picked(ref, meta || {}, start) : play(ref, meta, start));
  const full = Player.full;
  Player.full = () => { const a = Player.active(); if (M.picking && a) return picked(a.ref, a.meta, 0); return full(); };

  // ---- watching ----
  const stage = h('div.mxstage');
  const bar = h('div.mxbar', { onmouseenter: () => { overBar = true; }, onmouseleave: () => { overBar = false; poke(); } });
  const hint = h('div.mxhint');
  const screen = h('div.mxscreen', { hidden: true, tabindex: '-1', onmousemove: () => poke(), onwheel: (e) => { e.preventDefault(); volume(M.vol + (e.deltaY < 0 ? 0.05 : -0.05)); } },
    h('div.mxdrag'), stage, bar, hint);
  document.body.append(screen);
  let overBar = false;
  // Four players, made once and reused (each keeps a timer running).
  const pool = Array.from({ length: MAX }, (_, k) => {
    const video = h('video', { disablePictureInPicture: true });
    const p = { video, slot: null };
    const mine = () => (p.slot && M.slots.includes(p.slot) ? p.slot : null);
    p.sp = new StreamPlayer(video, {
      // Once a tile is going, the watch below decides whether it's stuck: a busy video element alone isn't proof.
      busy: (b) => { const s = mine(); if (s && s.state !== 'failed' && s.state !== 'ended' && (!b || !p.sp.primed || p.sp.holding)) { s.state = b ? 'loading' : 'on'; paint(); } },
      error: (msg) => { const s = mine(); if (s) { Object.assign(s, { state: 'failed', error: msg }); closeStream(s); paint(); } },
      ended: () => { const s = mine(); if (s) { s.state = 'ended'; paint(); } },
      playing: () => { const s = mine(); if (s) { s.state = 'on'; paint(); } }
    });
    p.k = k;
    return p;
  });
  // A tile whose picture keeps moving is playing; one that stops for a while is waiting for the stream.
  setInterval(() => {
    if (!M.on || M.paused) return;
    let changed = false;
    for (const s of M.slots) {
      const p = s.p;
      if (!p || !p.sp.primed || s.state === 'failed' || s.state === 'ended') continue;
      const t = p.video.currentTime;
      const moving = t !== p.lastT;
      p.stuck = moving ? 0 : (p.stuck || 0) + 1;
      p.lastT = t;
      const want = moving && !p.sp.holding ? 'on' : p.stuck >= 3 || p.sp.holding ? 'loading' : s.state;
      if (want !== s.state) { s.state = want; changed = true; }
    }
    if (changed) paint();
  }, 500);
  const take = (s) => { if (!s.p) { s.p = pool.find((p) => !p.slot); s.p.slot = s; } return s.p; };
  function release(s) { if (s.p) { s.p.sp.stop(); s.p.slot = null; s.p.video.remove(); s.p = null; } }
  function closeStream(s) { if (s.sid) { api.call('multi:close', s.sid).catch(() => {}); s.sid = null; } }

  const floating = () => layoutOf(M.slots.length)[0] === 'corner' && M.zoom < 0;
  function boxes() {
    const l = [...layoutOf(M.slots.length)[2]];
    if (floating()) { const f = Float.load(); l[1] = [f.x, f.y, f.w, f.w]; } // where it was last put
    return M.slots.map((_, i) => (M.zoom < 0 ? l[i] : i === M.zoom ? [0, 0, 1, 1] : null));
  }
  function build() {
    stage.replaceChildren(...M.slots.map((s, i) => {
      const p = take(s);
      const tile = h('div.mxtile', { onclick: () => hear(i), ondblclick: () => zoom(i) }, p.video, h('div.mxstate'), h('div.mxname'),
        h('div.mxtools', { onclick: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation() },
          h('button.mxtool.mxzoom', { onclick: () => zoom(i) }),
          h('button.mxtool', { title: 'Change what this one shows (R)', onclick: () => replace(i) }, 'Replace'),
          h('button.mxtool', { title: 'Take this one away', 'aria-label': 'Take this one away', onclick: () => remove(i) }, icon('close', 14))));
      s.tile = tile;
      if (i === 1) Float.attach(tile, floating, 16 / 9);
      return tile;
    }));
    place();
  }
  function place() {
    screen.classList.toggle('zoomed', M.zoom >= 0);
    screen.classList.toggle('corner', floating());
    boxes().forEach((r, i) => {
      const t = M.slots[i].tile;
      if (!t) return;
      t.hidden = !r;
      if (r) Object.assign(t.style, { left: r[0] * 100 + '%', top: r[1] * 100 + '%', width: r[2] * 100 + '%', height: r[3] * 100 + '%' });
    });
    sound();
    paint();
  }
  function sound() {
    M.slots.forEach((s, i) => { if (s.p) { s.p.video.muted = M.muted || i !== M.sel; s.p.video.volume = M.vol; } });
  }
  function paint() {
    if (!M.on) return;
    M.slots.forEach((s, i) => {
      const t = s.tile;
      if (!t) return;
      t.classList.toggle('heard', i === M.sel);
      const sig = JSON.stringify([i === M.sel && !M.muted, M.zoom === i, s.state, s.error, name(s)]);
      if (t.sig === sig) return; // unchanged: leave the buttons alone while the mouse is on them
      t.sig = sig;
      t.querySelector('.mxname').replaceChildren(speaker(i === M.sel && !M.muted), h('span', null, name(s)));
      const z = t.querySelector('.mxzoom');
      z.textContent = M.zoom === i ? 'Show all' : 'Full size';
      z.title = M.zoom === i ? 'Back to all of them (double-click or Enter)' : 'Fill the screen with this one (double-click or Enter)';
      t.querySelector('.mxstate').replaceChildren(...(s.state === 'loading' ? [h('div.spin')]
        : s.state === 'failed' ? [h('b', null, "Couldn't play this"), h('small', null, s.error || ''), h('div.row', null, h('button.btn', { onclick: (e) => { e.stopPropagation(); open(i); } }, 'Try again'), h('button.btn', { onclick: (e) => { e.stopPropagation(); replace(i); } }, 'Replace'))]
          : s.state === 'ended' ? [h('b', null, 'Finished'), h('div.row', null, h('button.btn', { onclick: (e) => { e.stopPropagation(); s.start = 0; open(i); } }, 'Watch again'))] : []));
    });
    menu();
  }
  function start() {
    if (!M.slots.length) return;
    sheet.close();
    window.Pip?.close();
    if (Player.active()) Player.stop();
    Object.assign(M, { on: true, sel: 0, zoom: -1, paused: false, replace: -1 });
    document.body.classList.add('multi-on');
    screen.hidden = false;
    screen.focus();
    build();
    // One after another, so the provider isn't asked for them all in the same instant.
    M.slots.forEach((s, i) => { s.state = 'loading'; setTimeout(() => { if (M.on && M.slots[i] === s) open(i); }, i * 500); });
    paint();
    say('Click a picture to hear it  ·  double-click for full size  ·  1–4, arrows, Enter, Space, Esc');
  }
  async function open(i) {
    const s = M.slots[i];
    const my = s.gen = (s.gen || 0) + 1;
    closeStream(s);
    const p = take(s);
    p.sp.stop();
    Object.assign(s, { state: 'loading', error: '' });
    if (!s.tile || !s.tile.contains(p.video)) build();
    paint();
    try {
      const info = await api.call('multi:open', s.ref);
      if (!M.on || s.gen !== my || M.slots[i] !== s) { api.call('multi:close', info.sid).catch(() => {}); return; }
      s.sid = info.sid;
      info.subs = [];
      p.sp.load(info, { start: s.start || 0, audio: englishAudio(info.audio), sdr: !App.settings.hdr, tile: true });
      if (M.paused) p.sp.pause();
      sound();
    } catch (e) {
      if (s.gen !== my || !M.on) return;
      Object.assign(s, { state: 'failed', error: e.message === 'PICK_SOURCE' ? 'Replace it and choose a source for it again.' : e.message });
      paint();
    }
  }
  function hear(i) {
    if (!M.slots[i]) return;
    if (i === M.sel) { if (M.muted) { M.muted = false; sound(); paint(); } return; }
    M.sel = i;
    if (M.zoom >= 0) M.zoom = i;
    place();
  }
  function step(dir) {
    const b = boxes().map((r, i) => r || (i === M.sel ? [0, 0, 1, 1] : null));
    const c = (r) => [r[0] + r[2] / 2, r[1] + r[3] / 2];
    const [x, y] = c(b[M.sel]);
    let best = -1, far = Infinity;
    // With one filling the screen, the others are where they'd be in the layout.
    const l = layoutOf(M.slots.length)[2];
    l.forEach((r, i) => {
      if (i === M.sel) return;
      const [x2, y2] = c(r);
      const [x1, y1] = c(l[M.sel]);
      const dx = x2 - (M.zoom >= 0 ? x1 : x), dy = y2 - (M.zoom >= 0 ? y1 : y);
      const ok = { ArrowLeft: dx < -0.01, ArrowRight: dx > 0.01, ArrowUp: dy < -0.01, ArrowDown: dy > 0.01 }[dir];
      const d = (dir === 'ArrowLeft' || dir === 'ArrowRight' ? Math.abs(dx) + 2 * Math.abs(dy) : Math.abs(dy) + 2 * Math.abs(dx));
      if (ok && d < far) { far = d; best = i; }
    });
    if (best >= 0) hear(best);
  }
  function zoom(i = M.sel) {
    if (M.zoom >= 0) M.zoom = -1;
    else { M.sel = i; M.zoom = i; }
    place();
    say(M.zoom >= 0 ? 'Double-click, Enter or Esc to see them all again' : '');
  }
  function pause() {
    M.paused = !M.paused;
    for (const s of M.slots) if (s.p) { if (M.paused) s.p.sp.pause(); else s.p.sp.play(); }
    say(M.paused ? 'Paused' : 'Playing');
    paint();
  }
  function volume(v) {
    M.vol = Math.min(1, Math.max(0, Math.round(v * 100) / 100));
    localStorage.multiVol = M.vol;
    M.muted = false;
    sound();
    const r = bar.querySelector('input[type=range]');
    if (r && +r.value !== M.vol) r.value = String(M.vol);
    say(`Volume ${Math.round(M.vol * 100)}%`);
    paint();
  }
  function mute() { M.muted = !M.muted; sound(); say(M.muted ? 'Sound off' : 'Sound on'); paint(); }
  function setLayout(id) { M.layout[M.slots.length] = id; keep(); M.zoom = -1; place(); }
  function nextLayout() { const n = M.slots.length; if (n < 2) return; const L = LAYOUTS[n]; setLayout(L[(L.indexOf(layoutOf(n)) + 1) % L.length][0]); say(layoutOf(n)[1]); }
  function remove(i) {
    const s = M.slots[i];
    if (!s) return;
    if (M.slots.length === 1) { stop(true); return; }
    s.gen = (s.gen || 0) + 1;
    closeStream(s);
    release(s);
    M.slots.splice(i, 1);
    keep();
    if (M.sel > i) M.sel--;
    M.sel = Math.min(M.sel, M.slots.length - 1);
    M.zoom = -1;
    build();
  }
  // Choose something else for one tile. Its stream is closed first, so the count stays the same.
  function replace(i) {
    const s = M.slots[i];
    if (!s) return;
    s.gen = (s.gen || 0) + 1;
    closeStream(s);
    s.p?.sp.stop();
    M.replace = i;
    M.picking = true;
    for (const x of M.slots) if (x.p) x.p.video.muted = true;
    screen.hidden = true;
    document.body.classList.remove('multi-on');
    bannerText.textContent = `Choose what replaces ${s.meta.title}. Esc keeps it.`;
    banner.hidden = false;
    App.go('sports');
  }
  function back() {
    screen.hidden = false;
    document.body.classList.add('multi-on');
    screen.focus();
    build();
  }
  function stop(reopen) {
    if (!M.on) return;
    M.on = false;
    for (const s of M.slots) { s.gen = (s.gen || 0) + 1; s.sid = null; release(s); s.tile = null; s.state = ''; }
    api.call('multi:end').catch(() => {});
    screen.hidden = true;
    bar.hidden = true;
    barSig = '';
    document.body.classList.remove('multi-on');
    if (document.body.classList.contains('fs')) api.call('fullscreen', false);
    if (reopen) openBuilder();
  }

  // The bar along the bottom: who's heard, layout, sound, pause, change, leave. It shows while the mouse moves.
  let barT;
  function poke() {
    if (!M.on || screen.hidden) return;
    screen.classList.add('awake');
    clearTimeout(barT);
    barT = setTimeout(() => { if (!overBar) screen.classList.remove('awake'); }, 3000);
  }
  let barSig = '';
  function menu() {
    const n = M.slots.length;
    const fs = document.body.classList.contains('fs');
    const sig = JSON.stringify([M.slots.map((s) => [name(s), s.state === 'failed']), M.sel, M.muted, M.zoom, layoutOf(n)[0], M.paused, fs]);
    if (sig === barSig && bar.childElementCount) return; // rebuilding would break a drag on the volume slider
    barSig = sig;
    bar.replaceChildren(...[
      h('div.mxchips', null, M.slots.map((s, i) => h('button.mxchip' + (i === M.sel ? '.heard' : ''), { title: `Hear this one (${i + 1})`, onclick: () => { hear(i); if (s.state === 'failed') open(i); } },
        speaker(i === M.sel && !M.muted), h('span.mxchipn', null, name(s)), s.state === 'failed' && h('small', null, 'Try again')))),
      n > 1 && h('div.mxlays', null, LAYOUTS[n].map((l) => h('button.mxlaybtn' + (layoutOf(n) === l && M.zoom < 0 ? '.on' : ''), { title: `${l[1]} (L)`, 'aria-label': l[1], onclick: () => setLayout(l[0]) }, mini(n, l)))),
      h('div.mxvol', null, h('button.mxact', { title: 'Sound on or off (M)', onclick: mute }, M.muted ? '🔇' : '🔊'),
        h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(M.vol), 'aria-label': 'Volume', oninput: (e) => volume(+e.target.value) })),
      h('button.mxact', { title: 'Pause or play all (Space)', onclick: pause }, M.paused ? 'Play' : 'Pause'),
      h('button.mxact', { title: 'Full screen (F)', onclick: () => api.call('fullscreen') }, fs ? 'Leave full screen' : 'Full screen'),
      h('button.mxact', { title: 'Add, take away or reorder (Esc)', onclick: () => stop(true) }, 'Change'),
      h('button.mxact.mxexit', { title: 'Stop watching all of them', onclick: () => stop(false) }, 'Exit')].filter(Boolean));
    bar.hidden = false;
  }
  let hintT;
  function say(t) { hint.textContent = t; hint.classList.toggle('on', !!t); clearTimeout(hintT); hintT = setTimeout(() => hint.classList.remove('on'), 4000); }
  api.on('fullscreen', () => { if (M.on) paint(); });

  // Keys while watching go to Multiview, not the page underneath. Esc while choosing goes back to Multiview.
  window.addEventListener('keydown', (e) => {
    if (M.picking && e.key === 'Escape' && !document.querySelector('.details, dialog[open]') && !Player.isFull() && !Trailer.info().open) {
      e.preventDefault(); e.stopPropagation(); cancelPick(); return;
    }
    if (!M.on || screen.hidden || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.tagName === 'INPUT' && e.key.startsWith('Arrow')) return;
    const fn = {
      ArrowLeft: () => step('ArrowLeft'), ArrowRight: () => step('ArrowRight'), ArrowUp: () => step('ArrowUp'), ArrowDown: () => step('ArrowDown'),
      1: () => hear(0), 2: () => hear(1), 3: () => hear(2), 4: () => hear(3),
      Enter: () => zoom(), z: () => zoom(), ' ': pause, k: pause, l: nextLayout, m: mute, r: () => replace(M.sel),
      f: () => api.call('fullscreen'), F11: () => api.call('fullscreen'),
      '-': () => volume(M.vol - 0.05), '=': () => volume(M.vol + 0.05), '+': () => volume(M.vol + 0.05),
      Escape: () => { if (M.zoom >= 0) zoom(); else if (document.body.classList.contains('fs')) api.call('fullscreen', false); else stop(true); }
    }[e.key];
    if (e.key !== 'Tab') { e.preventDefault(); e.stopPropagation(); }
    if (fn && !(e.repeat && e.key === 'Enter')) { if ((e.key === ' ' || e.key === 'Enter') && e.target.tagName === 'BUTTON') { e.target.click(); return; } fn(); poke(); }
  }, true);

  // ---- the button on the Sports page ----
  const view = document.getElementById('view');
  new MutationObserver(() => {
    const top = view.querySelector('.page.sports header.bar1');
    if (!top || top.querySelector('.mxopen')) return;
    top.querySelector('.grow')?.after(h('button.btn.mxopen', { title: 'Watch up to four games, channels, movies or shows at once', onclick: openBuilder }, glyph(), 'Multiview'));
  }).observe(view, { childList: true });
  window.Multiview = { open: openBuilder, state: M, start, stop };
})();
