'use strict';
// The player screen: fills the window, shrinks to a corner while you browse.
const langName = (() => {
  const d = new Intl.DisplayNames(['en'], { type: 'language' });
  return (c) => {
    if (!c || c === 'und') return '';
    try { const n = d.of(c); return n === c ? c.toUpperCase() : n; } catch { return c; }
  };
})();

const Player = (() => {
  const root = document.getElementById('player');
  const quiet = (fn) => (e) => { e.stopPropagation(); fn(e); };
  const btn = (name, label, fn, cls = '') => h('button.pb' + cls, { title: label, 'aria-label': label, onclick: quiet(fn) }, icon(name, 22));

  const video = h('video', { disablePictureInPicture: true });
  const track = video.addTextTrack('subtitles', 'Subtitles');
  const title = h('div.ptitle');
  const sub = h('div.psub');
  const spin = h('div.spin', { hidden: true });
  const err = h('div.perr', { hidden: true });
  const cur = h('span.ptime');
  const dur = h('span.ptime');
  const fill = h('div.fill');
  const buf = h('div.buf');
  const tip = h('div.tip');
  const bar = h('div.bar', { role: 'slider', tabindex: '0', 'aria-label': 'Position' }, buf, fill, tip);
  const seekrow = h('div.seekrow', null, cur, bar, dur);
  const playB = btn('pause', 'Pause (Space)', () => toggle(), '.big');
  const liveB = h('button.livepill', { title: 'Jump to live', onclick: quiet(() => { sp.goLive(); showPlay(); }) }, 'LIVE');
  const volB = btn('vol', 'Mute (M)', () => { video.muted = !video.muted; });
  const vol = h('input.vol', { type: 'range', min: '0', max: '1', step: '0.02', 'aria-label': 'Volume', oninput: () => { video.volume = +vol.value; video.muted = false; } });
  const b10 = btn('back10', 'Back 10 seconds (Left arrow)', () => skip(-10));
  const f10 = btn('fwd10', 'Forward 10 seconds (Right arrow)', () => skip(10));
  const nextB = btn('next', 'Next episode (N)', () => next());
  const listB = btn('list', 'Channel list', () => drawerToggle());
  const ccB = btn('cc', 'Audio and subtitles', () => menuToggle('cc'));
  const cogB = btn('cog', 'Quality', () => menuToggle('quality'));
  const starB = btn('star', 'Favorite', () => fav());
  const fullB = btn('full', 'Full screen (F)', () => api.call('fullscreen'));
  const menu = h('div.pmenu', { hidden: true, onclick: (e) => e.stopPropagation() });
  const drawer = h('aside.drawer', { hidden: true, onclick: (e) => e.stopPropagation() });
  const upnext = h('button.upnext', { hidden: true, onclick: quiet(() => next()) });
  const controls = h('div.controls', { onclick: (e) => e.stopPropagation() }, seekrow,
    h('div.ctlrow', null, playB, b10, f10, nextB, liveB, volB, vol, h('div.grow'), starB, listB, ccB, cogB,
      btn('mini', 'Keep watching while you browse (Esc)', () => mini(true)), fullB));
  const top = h('div.ptop', null, h('div.pdrag'), btn('left', 'Back (Esc)', () => mini(true)), h('div.ptext', null, title, sub));
  const miniPlay = btn('pause', 'Pause', () => toggle());
  const miniTitle = h('span');
  root.append(video, spin, err, top, controls, menu, drawer, upnext,
    h('div.minibar', null, miniPlay, miniTitle, btn('close', 'Stop', () => stop())));

  let now = null; // { ref, meta, info }
  let opening = 0;
  let hideT;
  let lastSave = 0;
  let drawerGrid = null;
  const sp = new StreamPlayer(video, {
    busy: (b) => { spin.hidden = !b; },
    playing: () => { err.hidden = true; },
    error: (m) => fail(m),
    ended: () => { save(true); if (now?.meta.next?.() && App.settings.autoNext) next(); else stop(true); }
  });

  video.volume = +(localStorage.vol ?? 1);
  video.muted = localStorage.mute === '1';
  function showVol() {
    vol.value = video.muted ? 0 : video.volume;
    vol.style.setProperty('--v', vol.value * 100 + '%');
    volB.replaceChildren(icon(video.muted || !video.volume ? 'mute' : 'vol', 22));
    localStorage.vol = video.volume;
    localStorage.mute = video.muted ? '1' : '0';
  }
  video.addEventListener('volumechange', showVol);
  showVol();
  function showPlay() {
    const paused = !sp.wantPlay;
    playB.replaceChildren(icon(paused ? 'play' : 'pause', 28));
    playB.title = paused ? 'Play (Space)' : 'Pause (Space)';
    playB.setAttribute('aria-label', playB.title);
    miniPlay.replaceChildren(icon(paused ? 'play' : 'pause', 18));
  }
  video.addEventListener('play', showPlay);
  video.addEventListener('pause', showPlay);

  // meta: { title, sub, logo, cat, fav, prog(): current programme, next(): { ref, meta } | null }
  async function play(ref, meta, start) {
    const my = ++opening;
    const keepDrawer = !drawer.hidden && ref.kind === 'live';
    save();
    sp.stop();
    now = { ref, meta, info: null };
    root.hidden = false;
    if (meta.docked && dockEl) mini(true, true);
    else if (!isFull() || !document.body.classList.contains('watching')) mini(false);
    err.hidden = true;
    menu.hidden = true;
    upnext.hidden = true;
    spin.hidden = false;
    const live = ref.kind === 'live';
    root.classList.toggle('live', live);
    title.textContent = meta.title;
    sub.textContent = meta.sub || '';
    miniTitle.textContent = meta.title;
    nextB.hidden = !meta.next?.();
    starB.hidden = listB.hidden = liveB.hidden = !live;
    b10.hidden = f10.hidden = live;
    ccB.hidden = cogB.hidden = true;
    starB.classList.toggle('on', !!meta.fav);
    if (!keepDrawer) closeDrawer();
    paint();
    poke();
    try {
      const info = await api.call('open', ref);
      if (my !== opening) return;
      now.info = info;
      const pref = App.settings.subLang;
      const s = pref && info.subs.find((x) => x.type === 'text' && !x.forced && langName(x.lang) === langName(pref));
      ccB.hidden = info.audio.length < 2 && !info.subs.length;
      cogB.hidden = !(info.qualities?.length > 1);
      side = -1;
      clearCues();
      if (info.sidecar) {
        sp.load(info, { start: start || 0, ...pickQuality(info.qualities) });
        if (s) sideSubs(s.index);
      } else sp.load(info, { start: start || 0, sub: s ? s.index : -1, sdr: !hdrOn() });
      showPlay();
    } catch (e) { if (my === opening && e.message !== 'superseded') fail(e.message); }
  }
  // Remembers the last quality chosen; otherwise the best ordinary (non-HDR) picture up to 1080p.
  function pickQuality(q) {
    const sizes = [...new Set(q.map((x) => x.size))];
    const size = sizes.includes(localStorage.size) ? localStorage.size : sizes.includes('1080p') ? '1080p' : (q.find((x) => x.w < 2200) || q[q.length - 1]).size;
    return forSize(q, size);
  }
  // One entry per size: real HDR when this monitor is showing HDR, otherwise the ordinary version,
  // or the HDR one converted when that's all there is.
  const hdrScreen = matchMedia('(dynamic-range: high)');
  const hdrOn = () => App.settings.hdr && hdrScreen.matches;
  function forSize(q, size) {
    const hdr = q.find((x) => x.size === size && x.hdr);
    const sdr = q.find((x) => x.size === size && !x.hdr);
    const x = hdrOn() ? hdr || sdr : sdr || hdr;
    return { quality: x.i, sdr: !hdrOn() };
  }
  hdrScreen.addEventListener('change', () => {
    const q = now?.info?.qualities;
    if (!q || !sp.src) return;
    const want = forSize(q, q[sp.quality].size);
    if (want.quality !== sp.quality || (q[want.quality].hdr && want.sdr !== sp.sdr)) sp.setTracks(want);
  });
  let side = -1; // subtitle track loaded as its own file
  const clearCues = () => { track.mode = 'hidden'; for (const c of [...(track.cues || [])]) track.removeCue(c); };
  const addCues = (cues) => { track.mode = 'showing'; for (const c of cues) { const q = new VTTCue(c.s, c.e, c.t); q.line = -3; track.addCue(q); } };
  async function sideSubs(index) {
    side = index;
    clearCues();
    if (index < 0) return;
    const { sid } = now.info;
    try {
      const cues = await api.call('subtitle', { sid, index });
      if (now?.info?.sid === sid && side === index) addCues(cues);
    } catch (e) { side = -1; toast(e.message); }
  }
  function fail(msg) {
    const at = !sp.src || sp.src.live ? 0 : sp.time();
    spin.hidden = true;
    err.hidden = false;
    err.replaceChildren(h('p', null, msg), h('div.row', null,
      h('button.btn.primary', { onclick: quiet(() => play(now.ref, now.meta, at)) }, 'Try again'),
      h('button.btn', { onclick: quiet(() => stop()) }, 'Close')));
    poke();
  }
  function stop(saved) {
    if (!saved) save();
    opening++;
    now = null;
    sp.stop();
    closeDrawer();
    menu.hidden = true;
    root.hidden = true;
    document.body.classList.remove('watching');
    api.call('close');
    api.call('fullscreen', false);
    App.resumed();
  }
  // While the guide is open the small player sits in its preview box instead of the corner.
  let dockEl = null;
  const place = () => {
    if (!dockEl || !root.classList.contains('dock')) { root.style.cssText = ''; return; }
    const r = dockEl.getBoundingClientRect();
    root.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
  };
  const dockWatch = new ResizeObserver(place);
  function setDock(el) {
    dockWatch.disconnect();
    dockEl = el;
    if (el) { dockWatch.observe(el); dockWatch.observe(document.body); }
    if (now && !isFull()) mini(true, true);
  }
  function mini(on, quiet) {
    if (!now) return;
    root.classList.toggle('mini', on && !dockEl);
    root.classList.toggle('dock', on && !!dockEl);
    place();
    document.body.classList.toggle('watching', !on);
    if (!on) { root.focus(); return; }
    if (quiet) return;
    menu.hidden = true;
    closeDrawer();
    save();
    api.call('fullscreen', false);
    App.resumed();
  }
  const isFull = () => !!now && !root.classList.contains('mini') && !root.classList.contains('dock');
  function toggle() {
    if (!sp.src) return;
    if (sp.wantPlay) sp.pause(); else sp.play();
    showPlay();
    save();
    poke();
  }
  function skip(d) { if (sp.src && !sp.src.live) { sp.seek(sp.time() + d); paint(); poke(); } }
  function next() { const n = now?.meta.next?.(); if (n) play(n.ref, n.meta, 0); }
  async function fav() {
    const it = now;
    const on = await api.call('fav', { kind: 'live', id: it.ref.id });
    it.meta.fav = on;
    if (now === it) starB.classList.toggle('on', on);
  }
  function save(done) {
    if (!now || now.ref.kind === 'live' || !now.info?.duration || (!done && sp.target != null)) return;
    const pos = done ? now.info.duration : video.currentTime;
    if (pos < 5) return;
    lastSave = Date.now();
    api.call('progress', { key: now.ref.id, ref: now.ref, title: now.meta.title, sub: now.meta.sub || '', logo: now.meta.logo || '', pos, dur: now.info.duration });
  }

  function paint() {
    if (!now || dragging) return;
    const D = now.info?.duration || 0;
    const t = sp.src ? sp.time() : 0;
    if (now.ref.kind === 'live') {
      const p = now.meta.prog?.();
      seekrow.hidden = !p;
      if (p) {
        fill.style.width = Math.min(100, Math.max(0, (Date.now() - p.s) / (p.e - p.s) * 100)) + '%';
        buf.style.width = '0';
        cur.textContent = clock(p.s);
        dur.textContent = clock(p.e);
        sub.textContent = p.t;
      }
      const b = video.buffered;
      const lag = b.length ? b.end(b.length - 1) - video.currentTime : 0;
      liveB.classList.toggle('behind', !sp.wantPlay || lag > 25);
      return;
    }
    seekrow.hidden = false;
    fill.style.width = D ? t / D * 100 + '%' : '0';
    buf.style.width = D ? Math.min(100, (t + sp.ahead()) / D * 100) + '%' : '0';
    cur.textContent = hms(t);
    dur.textContent = D ? hms(D) : '';
    bar.setAttribute('aria-valuetext', hms(t));
    const n = D > 300 && D - t < 40 && now.meta.next?.();
    if (n && upnext.hidden) upnext.replaceChildren(icon('next', 18), 'Next: ' + (n.meta.sub || n.meta.title));
    upnext.hidden = !n;
    if (Date.now() - lastSave > 5000 && !video.paused) save();
  }
  let dragging = false;
  setInterval(paint, 250);
  const at = (e) => { const r = bar.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const canSeek = () => now?.info?.duration > 0;
  bar.addEventListener('pointermove', (e) => {
    if (!canSeek()) return;
    tip.textContent = hms(at(e) * now.info.duration);
    tip.style.left = at(e) * 100 + '%';
    if (dragging) fill.style.width = at(e) * 100 + '%';
  });
  bar.addEventListener('pointerdown', (e) => { if (canSeek()) { dragging = true; bar.setPointerCapture(e.pointerId); fill.style.width = at(e) * 100 + '%'; } });
  bar.addEventListener('pointerup', (e) => { if (dragging) { dragging = false; if (canSeek()) sp.seek(at(e) * now.info.duration); paint(); } });
  bar.addEventListener('pointercancel', () => { dragging = false; });

  function poke() {
    root.classList.remove('idle');
    clearTimeout(hideT);
    hideT = setTimeout(() => { if (sp.wantPlay && menu.hidden && drawer.hidden && err.hidden && !dragging) root.classList.add('idle'); }, 2800);
  }
  root.addEventListener('mousemove', poke);
  api.on('cursor', (c) => { if (c.moved && isFull()) poke(); });
  root.addEventListener('click', () => {
    if (!isFull()) { mini(false); return; }
    if (!menu.hidden || !drawer.hidden) { menu.hidden = true; closeDrawer(); return; }
    toggle();
  });
  root.addEventListener('dblclick', (e) => { if (isFull() && (e.target === video || e.target === root)) api.call('fullscreen'); });

  function menuToggle(which) {
    poke();
    if (!menu.hidden && menu.dataset.which === which) { menu.hidden = true; return; }
    menu.dataset.which = which;
    const { audio, qualities, sidecar } = now.info;
    // Your own language first; some titles carry sixty tracks.
    const mine = langName(App.settings.subLang || navigator.language.slice(0, 2));
    const subs = [...now.info.subs].sort((a, b) => (langName(b.lang) === mine) - (langName(a.lang) === mine));
    const onSub = sidecar ? side : sp.sub;
    const setSub = (i) => (sidecar ? sideSubs(i) : sp.setTracks({ sub: i }));
    const opt = (label, on, fn) => h('button.opt' + (on ? '.on' : ''), { onclick: () => { menu.hidden = true; fn(); } }, label);
    const a0 = sp.audio < 0 ? audio[0]?.index : sp.audio;
    const label = (x, i, extra) => {
      const l = langName(x.lang);
      const t = x.title && x.title !== l ? (l && x.title.startsWith(l) ? x.title.slice(l.length).trim() : x.title) : '';
      return [l || `Track ${i + 1}`, t, extra].filter(Boolean).join(' · ');
    };
    menu.replaceChildren();
    if (which === 'quality') {
      menu.append(h('h4', null, 'Quality'), ...[...new Set(qualities.map((q) => q.size))].map((size) => {
        const want = forSize(qualities, size);
        const q = qualities[want.quality];
        const note = [q.hdr && !want.sdr ? 'HDR' : '', `${q.mbps < 10 ? q.mbps.toFixed(1) : Math.round(q.mbps)} Mbps`].filter(Boolean).join('  ·  ');
        return opt([h('span', null, size), h('small', null, note)], q.i === sp.quality, () => { localStorage.size = size; sp.setTracks(want); });
      }));
      menu.hidden = false;
      return;
    }
    if (audio.length > 1) menu.append(h('h4', null, 'Audio'), ...audio.map((a, i) => opt(label(a, i, a.ch > 2 ? '5.1' : ''), a.index === a0, () => sp.setTracks({ audio: a.index }))));
    if (subs.length) {
      menu.append(h('h4', null, 'Subtitles'), opt('Off', onSub < 0, () => setSub(-1)),
        ...subs.map((s, i) => opt(label(s, i, s.forced ? 'Forced' : ''), s.index === onSub, () => setSub(s.index))));
    }
    menu.hidden = false;
  }
  api.on('subs', ({ sid, n, cues }) => {
    if (!now?.info || sid !== now.info.sid || +n !== sp.gen) return;
    addCues(cues);
  });

  function closeDrawer() { drawer.hidden = true; drawerGrid?.destroy(); drawerGrid = null; }
  function drawerToggle() {
    if (!drawer.hidden) { closeDrawer(); return; }
    const cat = now.meta.cat;
    const list = h('div.vscroll');
    drawer.replaceChildren(h('h3', null, cat === '★' ? 'Favorites' : cat || 'All channels'), list);
    drawer.hidden = false;
    drawerGrid = new VirtualGrid(list, {
      single: true, height: 56, gap: 4,
      fetch: (offset, limit) => api.call('list', { kind: 'live', cat, offset, limit }),
      render: (c) => {
        const row = h('button.drow' + (c.id === now?.ref.id ? '.on' : ''), {
          onclick: () => { App.playLive(c, cat); drawer.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); row.classList.add('on'); }
        }, art(c.logo, c.name.slice(0, 3), 'dlogo'), h('div', null, h('b', null, c.name), h('small', null, c.epg?.now?.t || '')));
        return row;
      }
    });
  }
  async function zap(d) {
    const { cat } = now.meta;
    const { items } = await api.call('list', { kind: 'live', cat, offset: 0, limit: 1e6 });
    const i = items.findIndex((x) => x.id === now?.ref.id);
    if (i >= 0) App.playLive(items[(i + d + items.length) % items.length], cat);
  }

  // Returns true when the key was used.
  function key(e) {
    if (!isFull()) return false;
    if (e.key === 'Escape') {
      if (!menu.hidden || !drawer.hidden) { menu.hidden = true; closeDrawer(); }
      else if (root.classList.contains('fs')) api.call('fullscreen', false);
      else mini(true);
      return true;
    }
    if (e.target === vol && e.key.startsWith('Arrow')) return false;
    const live = now.ref.kind === 'live';
    const fn = {
      ' ': toggle, k: toggle, ArrowLeft: () => skip(-10), ArrowRight: () => skip(10), j: () => skip(-30), l: () => skip(30),
      f: () => api.call('fullscreen'), F11: () => api.call('fullscreen'), n: next,
      m: () => { video.muted = !video.muted; },
      ArrowUp: () => { video.muted = false; video.volume = Math.min(1, video.volume + 0.05); },
      ArrowDown: () => { video.volume = Math.max(0, video.volume - 0.05); },
      PageUp: () => live && zap(-1), PageDown: () => live && zap(1)
    }[e.key];
    // Space/Enter on a focused button should press that button.
    if (!fn || (e.key === ' ' && e.target.tagName === 'BUTTON')) return false;
    fn();
    poke();
    return true;
  }
  api.on('fullscreen', (on) => {
    root.classList.toggle('fs', on);
    document.body.classList.toggle('fs', on);
    fullB.replaceChildren(icon(on ? 'exit' : 'full', 22));
  });
  window.addEventListener('beforeunload', () => save());
  return { setDock, full: () => mini(false), play, stop, key, isFull, active: () => now, sp, video };
})();
