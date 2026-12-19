'use strict';
// The player screen: fills the window, shrinks to a corner while you browse.
const langName = (() => {
  const d = new Intl.DisplayNames(['en'], { type: 'language' });
  return (c) => {
    if (!c || c === 'und') return '';
    if (c === 'pob') c = 'pt-BR'; // OpenSubtitles' own code
    try { const n = d.of(c); return n === c ? c.toUpperCase() : n; } catch { return c; }
  };
})();
// A language the way its own speakers write it.
const ownName = (c) => { if (c === 'pob') c = 'pt-BR'; try { const n = new Intl.DisplayNames([c], { type: 'language' }).of(c); return n === c ? langName(c) : n[0].toLocaleUpperCase(c) + n.slice(1); } catch { return langName(c); } };

const Player = (() => {
  const root = document.getElementById('player');
  const quiet = (fn) => (e) => { e.stopPropagation(); fn(e); };
  const btn = (name, label, fn, cls = '') => h('button.pb' + cls, { title: label, 'aria-label': label, onclick: quiet(fn) }, picon(name));

  const video = h('video', { disablePictureInPicture: true });
  const track = video.addTextTrack('subtitles', 'Subtitles');
  const title = h('div.ptitle');
  const sub = h('div.psub');
  const hdrTag = h('span.phdr', { hidden: true }, 'HDR');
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
  const volB = btn('vol', 'Mute (M)', () => mute());
  const volTip = h('span.voltip');
  const vol = h('input.vol', { type: 'range', min: '0', max: '2', step: '0.01', 'aria-label': 'Volume', oninput: () => setVol(Math.abs(vol.value - 1) < 0.04 ? 1 : +vol.value) });
  const volBox = h('div.volbox', { onwheel: (e) => { e.preventDefault(); setVol(level + (e.deltaY < 0 ? 0.05 : -0.05)); } }, vol, volTip);
  const nextB = btn('next', 'Next episode (N)', () => next());
  const listB = btn('list', 'Channel list', () => drawerToggle());
  const epsB = btn('eps', 'Episodes', () => drawerToggle());
  const speedB = btn('speed', 'Playback speed ([ and ])', () => menuToggle('speed'));
  const ccB = btn('subs', 'Subtitles (C turns them on or off)', () => menuToggle('subs'));
  const audioB = btn('wave', 'Audio', () => menuToggle('audio'));
  const cogB = btn('cog', 'Quality', () => menuToggle('quality'));
  const starB = btn('star', 'Favorite', () => fav());
  const fullB = btn('full', 'Full screen (F)', () => api.call('fullscreen'));
  const sideB = h('button.sidetab', { title: 'Episodes', 'aria-label': 'Episodes', onclick: quiet(() => drawerToggle()) }, icon('left', 26));
  const menu = h('div.pmenu', { hidden: true, onclick: (e) => e.stopPropagation() });
  const drawer = h('aside.drawer', { hidden: true, onclick: (e) => e.stopPropagation() });
  const upnext = h('button.upnext', { hidden: true, onclick: quiet(() => next()) });
  const controls = h('div.controls', { onclick: (e) => e.stopPropagation() }, seekrow,
    h('div.ctlrow', null, playB, nextB, volB, volBox, liveB, h('div.grow'), speedB, ccB, audioB, starB, listB, epsB, cogB,
      btn('mini', 'Keep watching while you browse (Esc)', () => mini(true))));
  const top = h('div.ptop', null, h('div.pdrag'), btn('left', 'Back (Esc)', () => mini(true)), h('div.ptext', null, title, sub), hdrTag, h('div.grow'), fullB);
  const miniPlay = btn('pause', 'Pause', () => toggle());
  const miniTitle = h('span');
  root.append(video, spin, err, top, controls, sideB, menu, drawer, upnext,
    h('div.minibar', null, miniPlay, miniTitle, btn('close', 'Stop', () => stop())));

  let now = null; // { ref, meta, info }
  let opening = 0;
  let hideT;
  let lastSave = 0;
  let drawerGrid = null;
  let useT; // a minute of watching counts towards what Home leads with
  const sp = new StreamPlayer(video, {
    busy: (b) => { spin.hidden = !b; },
    playing: () => { err.hidden = true; },
    error: (m) => fail(m),
    ended: () => {
      if (now?.info?.notice) { const { ref } = now; stop(true); toast("That was a short message from the source, not the video. It may still be getting ready. Try again later, or choose another."); App.chooseSource(ref); return; }
      save(true); if (now?.meta.next?.() && App.settings.autoNext) next(); else stop(true);
    }
  });

  // Up to 100% is the ordinary volume. Past that the sound itself is amplified, which needs an audio
  // graph; it's only built the first time it's asked for, so ordinary playback is untouched.
  let level = Math.max(0, Math.min(2, +(localStorage.vol ?? 1) || 0));
  let boost = null;
  function amplify(v) {
    if (!boost) {
      if (v <= 1) return;
      const ctx = new AudioContext({ latencyHint: 'playback' });
      const out = ctx.destination;
      out.channelCount = Math.min(6, out.maxChannelCount); // keep 5.1 when there are speakers for it
      const gain = ctx.createGain();
      ctx.createMediaElementSource(video).connect(gain);
      if (out.channelCount > 2) gain.connect(out);
      else {
        const limit = new DynamicsCompressorNode(ctx, { threshold: -2, knee: 0, ratio: 20, attack: 0.002, release: 0.15 }); // loud moments don't crackle
        gain.connect(limit).connect(out);
      }
      boost = { ctx, gain };
      video.addEventListener('play', () => ctx.resume());
    }
    boost.ctx.resume();
    boost.gain.gain.value = Math.max(1, v);
  }
  function setVol(v) {
    level = Math.round(Math.max(0, Math.min(2, v)) * 100) / 100;
    video.muted = false;
    video.volume = Math.min(1, level);
    amplify(level);
    showVol();
  }
  const sayVol = () => { volBox.classList.add('say'); clearTimeout(sayT); sayT = setTimeout(() => volBox.classList.remove('say'), 1200); };
  let sayT;
  function mute() { if (!level) setVol(0.5); else video.muted = !video.muted; }
  video.volume = Math.min(1, level);
  video.muted = localStorage.mute === '1';
  function showVol() {
    const v = video.muted ? 0 : level;
    vol.value = v;
    vol.setAttribute('aria-valuetext', `${Math.round(v * 100)}%`);
    volTip.textContent = `${Math.round(v * 100)}%`;
    volTip.style.left = `${8 + v / 2 * 124}px`;
    volB.replaceChildren(picon(v ? 'vol' : 'mute'));
    localStorage.vol = level;
    localStorage.mute = video.muted ? '1' : '0';
  }
  video.addEventListener('volumechange', showVol);
  showVol();
  function showPlay() {
    const paused = !sp.wantPlay;
    playB.replaceChildren(icon(paused ? 'play' : 'pause', 32));
    playB.title = paused ? 'Play (Space)' : 'Pause (Space)';
    playB.setAttribute('aria-label', playB.title);
    miniPlay.replaceChildren(icon(paused ? 'play' : 'pause', 18));
  }
  video.addEventListener('play', showPlay);
  video.addEventListener('play', () => { if (level > 1) amplify(level); });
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
    speedB.hidden = live;
    epsB.hidden = ref.kind !== 'episode';
    sideB.hidden = ref.kind === 'movie';
    sideB.title = live ? 'Channel list' : 'Episodes';
    sideB.setAttribute('aria-label', sideB.title);
    hdrTag.hidden = ccB.hidden = audioB.hidden = cogB.hidden = true;
    starB.classList.toggle('on', !!meta.fav);
    if (!keepDrawer) closeDrawer();
    paint();
    poke();
    clearTimeout(useT);
    useT = setTimeout(() => { if (my === opening && sp.wantPlay) api.call('used', live ? meta.use || 'live' : 'vod'); }, 60000);
    if (live) speed(1);
    try {
      const info = await api.call('open', ref);
      if (my !== opening) return;
      now.info = info;
      info.subs = info.subs || [];
      Object.assign(outside, { list: [], lang: '', at: -1, shift: 0, cues: [] });
      sp.keepCues = false;
      const s = prefs().map((l) => info.subs.find((x) => x.type === 'text' && !x.forced && langName(x.lang) === l)).find(Boolean);
      hdrTag.hidden = !info.video?.hdr;
      ccB.hidden = live && !info.subs.length;
      audioB.hidden = info.audio.length < (live ? 2 : 1);
      cogB.hidden = !(info.qualities?.length > 1);
      side = -1;
      lastSub = null;
      clearCues();
      if (info.sidecar) {
        sp.load(info, { start: start || 0, ...pickQuality(info.qualities) });
        if (s) sideSubs(s.index);
      } else sp.load(info, { start: start || 0, sub: s ? s.index : -1, audio: englishAudio(info.audio), sdr: !hdrOn() });
      showPlay();
      if (!live) findOutside(info.sid, s ? [] : prefs());
    } catch (e) {
      if (my !== opening || e.message === 'superseded') return;
      if (e.message === 'PICK_SOURCE') { stop(true); App.chooseSource(ref); } else fail(e.message);
    }
  }

  // Subtitle languages in order of preference, by name.
  const prefs = () => [App.settings.subLang, App.settings.subLang2].filter(Boolean).map(langName);
  const wanted = (name) => { const p = prefs(); return !App.settings.subOnly || !p.length || p.includes(name); };
  let lastSub = null;
  function toggleSubs() {
    if (!now?.info || now.ref.kind === 'live') return;
    const inside = now.info.sidecar ? side : sp.sub;
    const pickIn = (i) => (now.info.sidecar ? sideSubs(i) : sp.setTracks({ sub: i }));
    if (outside.at >= 0) { lastSub = { out: outside.at }; useOutside(-1); toast('Subtitles off'); return; }
    if (inside >= 0) { lastSub = { in: inside }; pickIn(-1); toast('Subtitles off'); return; }
    const order = [...prefs(), langName(navigator.language.slice(0, 2))];
    const own = order.map((l) => now.info.subs.find((s) => !s.forced && langName(s.lang) === l)).find(Boolean);
    const ext = order.map((l) => outside.list.find((s) => s.name === l)).find(Boolean);
    const go = lastSub || (own ? { in: own.index } : ext ? { out: ext.n } : now.info.subs[0] ? { in: now.info.subs[0].index } : outside.list[0] ? { out: outside.list[0].n } : null);
    if (!go) { toast('No subtitles for this one'); return; }
    if (go.out != null) useOutside(go.out); else pickIn(go.in);
    toast('Subtitles on');
  }
  function nudge(d) {
    if (outside.at < 0) { toast('Timing can be changed for subtitles from add-ons'); return; }
    shiftOutside(d);
    toast(outside.shift ? `Subtitles ${Math.abs(outside.shift)}s ${outside.shift > 0 ? 'later' : 'earlier'}` : 'Subtitles on time');
  }
  function subSize(d) {
    const n = Math.max(50, Math.min(200, App.settings.subSize + d));
    App.save({ subSize: n });
    toast(`Subtitle size ${n}%`);
  }
  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  // Loading a new stream resets the rate to the default one, so set both.
  function speed(r) { video.defaultPlaybackRate = video.playbackRate = r; speedB.classList.toggle('on', r !== 1); }
  function faster(by) { const i = SPEEDS.indexOf(video.defaultPlaybackRate); const r = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? 3 : i) + by))]; speed(r); toast(`Speed ${r}×`); }
  const look = document.head.appendChild(h('style'));
  let cueLine = -3;
  function restyle(s) {
    look.textContent = `video::cue{${subCss(s)}font-family:'Segoe UI',sans-serif;font-size:${s.subSize}%}`;
    cueLine = s.subLine;
    // While the controls are up, subtitles that would sit behind them move just above.
    root.style.setProperty('--lift', `${((-cueLine - 1) * 6.6 * s.subSize / 100).toFixed(2)}vh`);
    for (const c of [...(track.cues || [])]) c.line = cueLine;
  }

  // ---- subtitles from add-ons ----
  const outside = { list: [], lang: '', at: -1, shift: 0, cues: [] };
  async function findOutside(sid, want, again) {
    const { list, more } = await api.call('subs:find', sid).catch(() => ({ list: [] }));
    if (now?.info?.sid !== sid || outside.at >= 0) return; // the numbers belong to the list already in use
    if (more && !again) setTimeout(() => { if (now?.info?.sid === sid && outside.at < 0) findOutside(sid, want, true); }, 15000);
    if (!list.length) return;
    outside.list = list.map((s) => ({ ...s, name: langName(s.lang) || 'Unknown' }));
    const auto = sp.sub < 0 && side < 0 && outside.at < 0 && want.map((w) => outside.list.find((s) => s.name === w)).find(Boolean);
    if (auto) useOutside(auto.n, true);
    redrawSubs();
  }
  async function useOutside(n, quietly) {
    const { sid } = now.info;
    outside.at = n;
    outside.shift = 0;
    side = -1;
    sp.keepCues = n >= 0; // these cover the whole film, so seeking needn't clear them
    clearCues();
    if (n < 0) return;
    if (sp.sub >= 0) sp.setTracks({ sub: -1 });
    try {
      const cues = await api.call('subs:load', n);
      if (now?.info?.sid !== sid || outside.at !== n) return;
      outside.cues = cues;
      clearCues();
      addCues(cues);
    } catch (e) { if (outside.at === n) { outside.at = -1; sp.keepCues = false; if (!quietly) toast(e.message); redrawSubs(); } }
  }
  function shiftOutside(d) {
    outside.shift = d ? Math.round((outside.shift + d) * 100) / 100 : 0;
    clearCues();
    addCues(outside.cues.map((c) => ({ ...c, s: Math.max(0, c.s + outside.shift), e: Math.max(0.1, c.e + outside.shift) })));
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
  const addCues = (cues, show = true) => { if (show) track.mode = 'showing'; for (const c of cues) { const q = new VTTCue(c.s, c.e, c.t); q.line = cueLine; track.addCue(q); } };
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
      now?.ref.id.startsWith('a|') && h('button.btn', { onclick: quiet(() => { const { ref } = now; stop(true); App.chooseSource(ref); }) }, 'Choose another source'),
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
    if (!dockEl || !root.classList.contains('dock')) { for (const k of ['left', 'top', 'width', 'height']) root.style[k] = ''; return; }
    const r = dockEl.getBoundingClientRect();
    Object.assign(root.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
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
    if (!now || now.ref.kind === 'live' || !now.info?.duration || now.info.notice || (!done && sp.target != null)) return;
    const pos = done ? now.info.duration : video.currentTime;
    if (pos < 5) return;
    lastSave = Date.now();
    api.call('progress', { key: now.ref.id, ref: now.ref, title: now.meta.title, sub: now.meta.sub || '', logo: now.meta.logo || '', pos, dur: now.info.duration });
  }

  const long = (s) => [s / 3600, s / 60 % 60, s % 60].map((x) => String(Math.max(0, Math.floor(x))).padStart(2, '0')).join(':');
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
    cur.textContent = long(t);
    dur.textContent = D ? long(D) : '';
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

  const hide = () => { if (sp.wantPlay && menu.hidden && drawer.hidden && err.hidden && !dragging) root.classList.add('idle'); };
  function poke() {
    root.classList.remove('idle');
    clearTimeout(hideT);
    hideT = setTimeout(hide, controls.matches(':hover') || top.matches(':hover') ? 3500 : 1400); // longer while the pointer rests on something
  }
  root.addEventListener('mousemove', poke);
  api.on('cursor', (c) => { if (c.moved && isFull()) poke(); if (c.left && isFull()) { clearTimeout(hideT); hideT = setTimeout(hide, 150); } }); // gone as soon as the pointer leaves the window
  root.addEventListener('click', () => {
    if (!isFull()) { mini(false); return; }
    if (!menu.hidden || !drawer.hidden) { menu.hidden = true; closeDrawer(); return; }
    toggle();
  });
  root.addEventListener('dblclick', (e) => { if (isFull() && (e.target === video || e.target === root)) api.call('fullscreen'); });

  function menuToggle(which) {
    poke();
    if (!menu.hidden && menu.dataset.which === which) { menu.hidden = true; return; }
    closeDrawer();
    menu.dataset.which = which;
    menu.className = 'pmenu ' + which;
    ({ subs: subsPanel, audio: audioPanel, speed: speedPanel, quality: qualityPanel })[which]();
    menu.hidden = false;
    for (const l of menu.querySelectorAll('.plist')) { const on = l.querySelector('.on'); if (on) l.scrollTop = on.offsetTop - l.offsetTop - 60; }
  }
  const column = (name, ...rows) => h('div.pcol', null, h('h3', null, name), h('div.plist', null, ...rows));
  const opt = (name, on, use, small) => h('button.opt' + (on ? '.on' : ''), { 'aria-pressed': String(!!on), onclick: use }, h('span', null, name, small && h('small', null, small)), on && h('i.dot'));
  const closing = (fn) => () => { menu.hidden = true; fn(); };
  function speedPanel() {
    const at = video.defaultPlaybackRate;
    menu.replaceChildren(column('Playback Speed', ...SPEEDS.map((r) => opt(r === 1 ? 'Normal' : `${r}x`, r === at, closing(() => speed(r))))));
  }
  function audioPanel() {
    const { audio } = now.info;
    const a0 = sp.audio < 0 ? audio[0]?.index : sp.audio;
    const CH = { 1: 'Mono', 2: 'Stereo', 6: '5.1', 8: '7.1' };
    menu.replaceChildren(column('Audio Tracks', ...audio.map((a, i) => {
      const l = langName(a.lang);
      return opt(l || a.title || `Track ${i + 1}`, a.index === a0, closing(() => { if (a.index !== a0) sp.setTracks({ audio: a.index }); }), [l && a.title !== l && a.title, CH[a.ch] || `${a.ch} channels`].filter(Boolean).join(' · '));
    })));
  }
  function qualityPanel() {
    const { qualities } = now.info;
    menu.replaceChildren(column('Quality', ...[...new Set(qualities.map((q) => q.size))].map((size) => {
      const want = forSize(qualities, size);
      const q = qualities[want.quality];
      return opt(size, q.i === sp.quality, closing(() => { localStorage.size = size; sp.setTracks(want); }), [q.hdr && !want.sdr ? 'HDR' : '', `${q.mbps < 10 ? q.mbps.toFixed(1) : Math.round(q.mbps)} Mbps`].filter(Boolean).join(' · '));
    })));
  }
  // Three columns: languages, the versions on offer in that language, and how they look and line up.
  let subLang = '';
  const redrawSubs = () => { if (!menu.hidden && menu.dataset.which === 'subs') subsPanel(true); };
  function subsPanel(again) {
    const { sidecar } = now.info;
    const inside = outside.at >= 0 ? -1 : sidecar ? side : sp.sub;
    const pick = (i) => { if (outside.at >= 0) useOutside(-1); if (sidecar) sideSubs(i); else if (i !== sp.sub) sp.setTracks({ sub: i }); };
    const all = [...now.info.subs.map((s) => ({ name: langName(s.lang) || 'Unknown', lang: s.lang, title: s.title || (s.forced ? 'Forced' : ''), from: 'Embedded', on: s.index === inside, use: () => pick(s.index) })),
      ...outside.list.map((s) => ({ name: s.name, lang: s.lang, title: s.title, from: s.from, on: s.n === outside.at, use: () => useOutside(s.n) }))];
    const active = all.find((s) => s.on);
    const mine = [...prefs(), langName(navigator.language.slice(0, 2))];
    const names = [...new Set(all.map((s) => s.name))].filter((n) => wanted(n) || active?.name === n);
    const rank = (n) => (mine.includes(n) ? mine.indexOf(n) : n === 'Unknown' ? 99 : 50);
    names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    if (!again || (active && !subLang)) subLang = active?.name || '';
    const own = (n) => (n === 'Unknown' ? n : ownName(all.find((s) => s.name === n).lang));
    const langs = column('Subtitles Languages', opt('OFF', !active, () => { subLang = ''; pick(-1); subsPanel(true); }),
      ...names.map((n) => opt(own(n), active?.name === n, () => { subLang = n; if (active?.name !== n) all.find((s) => s.name === n).use(); subsPanel(true); })));
    const some = all.filter((s) => s.name === subLang);
    const kinds = column('Subtitles Variants', ...some.map((s) => opt(s.title || own(s.name), s.on, () => { if (!s.on) s.use(); subsPanel(true); }, s.from)),
      !some.length && h('p', null, all.length ? 'Choose a language.' : 'No subtitles found.'));
    const S = App.settings;
    const step = (name, value, less, more) => h('div.step', null, h('small', null, name), h('div', null,
      h('button', { 'aria-label': `${name}: less`, disabled: !less, onclick: () => { less(); subsPanel(true); } }, icon('minus', 20)), h('b' + (less || more ? '' : '.off'), null, value),
      h('button', { 'aria-label': `${name}: more`, disabled: !more, onclick: () => { more(); subsPanel(true); } }, icon('plus', 20))));
    const ext = outside.at >= 0;
    const size = (d) => () => App.save({ subSize: S.subSize = Math.max(50, Math.min(200, S.subSize + d)) });
    const line = (d) => () => App.save({ subLine: S.subLine += d });
    const looks = h('div.pcol.looks', null, h('h3', null, 'Subtitles Settings'),
      step('Delay', ext ? `${outside.shift.toFixed(2)}s` : '--', ext && (() => shiftOutside(-0.25)), ext && (() => shiftOutside(0.25))),
      step('Size', `${S.subSize}%`, S.subSize > 50 && size(-5), S.subSize < 200 && size(5)),
      step('Vertical Position', `${(-S.subLine - 1) * 5}%`, S.subLine < -1 && line(1), S.subLine > -11 && line(-1)));
    const focus = again && menu.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : '';
    const tops = again ? [...menu.querySelectorAll('.plist')].map((l) => l.scrollTop) : [];
    const before = menu.dataset.lang;
    menu.dataset.lang = subLang;
    menu.replaceChildren(langs, kinds, looks);
    [...menu.querySelectorAll('.plist')].forEach((l, i) => { l.scrollTop = i && before !== subLang ? 0 : tops[i] || 0; });
    if (focus) [...menu.querySelectorAll('.step button')].find((b) => b.getAttribute('aria-label') === focus && !b.disabled)?.focus();
  }
  api.on('subs', ({ sid, n, cues }) => {
    if (!now?.info || sid !== now.info.sid || +n !== sp.gen || outside.at >= 0) return;
    addCues(cues, sp.sub >= 0); // kept while hidden, so turning them back on is instant
  });

  function closeDrawer() { drawer.hidden = true; drawerGrid?.destroy(); drawerGrid = null; }
  function drawerToggle() {
    if (!drawer.hidden) { closeDrawer(); return; }
    menu.hidden = true;
    if (now.ref.kind === 'episode') { episodeList(); return; }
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
  async function episodeList() {
    const { ref } = now;
    drawer.replaceChildren(h('h3', null, 'Episodes'), h('div.spin.inline'));
    drawer.hidden = false;
    const d = await api.call('details', { kind: 'series', id: ref.show }).catch((e) => { toast(e.message); return null; });
    if (now?.ref !== ref || drawer.hidden) return;
    if (!d?.eps) { closeDrawer(); return; }
    const seasons = [...new Set(d.eps.map((e) => e.s))];
    const list = h('div.vscroll');
    const show = (s) => {
      list.replaceChildren(...d.eps.map((e, i) => [e, i]).filter(([e]) => e.s === s && !e.soon).map(([e, i]) => h('button.drow.ep' + (e.id === ref.id ? '.on' : ''), { onclick: () => { closeDrawer(); if (e.id !== ref.id) App.playFrom(d, i); } },
        art(e.logo, String(e.e), 'dstill'), h('div', null, h('b', null, `${e.e}. ${e.title || `Episode ${e.e}`}`), d.progress[e.id]?.done && h('small', null, 'Watched')))));
      const on = list.querySelector('.on');
      list.scrollTop = on ? on.offsetTop - list.offsetTop - 80 : 0;
    };
    const at = d.eps.find((e) => e.id === ref.id)?.s ?? seasons[0];
    drawer.replaceChildren(h('h3', null, now.meta.title), ...(seasons.length > 1 ? [h('select', { 'aria-label': 'Season', onchange: (e) => show(+e.target.value) }, seasons.map((s) => h('option', { value: s, selected: s === at }, s ? `Season ${s}` : 'Specials')))] : []), list);
    show(at);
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
      m: mute, c: toggleSubs, g: () => !live && nudge(-0.5), h: () => !live && nudge(0.5),
      '-': () => subSize(-10), '=': () => subSize(10), '[': () => !live && faster(-1), ']': () => !live && faster(1),
      // Holding the key stops at 100%; going louder than that takes separate presses.
      ArrowUp: () => { if (level < 1 || !e.repeat) setVol(level < 1 ? Math.min(1, level + 0.05) : level + 0.05); sayVol(); },
      ArrowDown: () => { setVol(level - 0.05); sayVol(); },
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
    fullB.replaceChildren(icon(on ? 'exit' : 'full', 30));
  });
  api.on('minimized', () => { if (now && App.settings.pauseMin && sp.src && sp.wantPlay) toggle(); });
  window.addEventListener('beforeunload', () => save());
  return { restyle, setDock, full: () => mini(false), play, stop, key, isFull, active: () => now, sp, video };
})();
