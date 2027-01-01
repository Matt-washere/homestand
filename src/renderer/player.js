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
  const fpsTag = h('span.phdr', { hidden: true, title: 'Pictures a second in this video. Films are 24, most shows 24 to 30, and sports usually 60.' });
  const spin = h('div.spin', { hidden: true });
  const err = h('div.perr', { hidden: true });
  const cur = h('span.ptime');
  const dur = h('span.ptime');
  const fill = h('div.fill');
  const buf = h('div.buf');
  const tipPic = h('img', { alt: '', hidden: true, draggable: false });
  const tipTime = h('span');
  const tip = h('div.tip', null, tipPic, tipTime);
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
  const FITS = ['Fit', 'Crop', 'Stretch'];
  const fitB = btn('fit', 'Picture: Fit (Z)', () => fitNext());
  const castB = btn('cast', 'Play on another device', () => menuToggle('cast'));
  const moreB = btn('more', 'More', () => menuToggle('more'));
  const cogB = btn('cog', 'Quality', () => menuToggle('quality'));
  const starB = btn('star', 'Favorite', () => fav());
  const fullB = btn('full', 'Full screen (F)', () => fullScreen());
  const fullScreen = () => { if (small.on) small(false); else api.call('fullscreen'); };
  const menu = h('div.pmenu', { hidden: true, onclick: (e) => e.stopPropagation() });
  const drawer = h('aside.drawer', { hidden: true, onclick: (e) => e.stopPropagation() });
  const upnext = h('button.upnext', { hidden: true, onclick: quiet(() => next()) });
  const skipB = h('button.skipb', { hidden: true, onclick: quiet(() => skipPart()) });
  const controls = h('div.controls', { onclick: (e) => e.stopPropagation() }, seekrow,
    h('div.ctlrow', null, h('div.pgroup', null, playB, nextB, volB, volBox, liveB), h('div.grow'), h('div.pgroup', null, speedB, ccB, audioB, starB, listB, epsB, cogB, fitB, castB,
      btn('pip', 'Picture in picture: add a channel, game or show (I)', () => window.Pip?.toggle()),
      btn('popout', 'Small window on top of other apps (Shift+I)', () => small(true)), moreB)));
  const top = h('div.ptop', null, h('div.pdrag'), btn('left', 'Back (Esc)', () => mini(true)), h('div.ptext', null, title, sub), hdrTag, fpsTag, h('div.grow'), fullB);
  // The small window's own few controls.
  const wipPlay = btn('pause', 'Pause (Space)', () => toggle(), '.big');
  const wip = h('div.wip', { onclick: (e) => e.stopPropagation() }, h('div.wipdrag'), btn('exit', 'Back to the full window (Esc)', () => small(false), '.wipback'),
    h('div.wiprow', null, btn('back10', 'Back 10 seconds', () => skip(-10), '.vodonly'), wipPlay, btn('fwd10', 'Forward 10 seconds', () => skip(10), '.vodonly')));
  const elsewhere = h('div.elsewhere', { hidden: true });
  const miniPlay = btn('pause', 'Pause', () => toggle());
  const miniTitle = h('span');
  const waiting = makeWaiting(video, spin);
  // While mpv plays a film this page lies over it in a window of its own, without Windows' three buttons.
  const winB = h('div.winb', { onclick: (e) => e.stopPropagation() }, ...[['min', 'Minimize', 'M0 5h10'], ['max', 'Maximize', 'M.5.5h9v9h-9z'], ['close', 'Close', 'M0 0l10 10M10 0L0 10']].map(([k, name, d]) => {
    const b = h('button', { title: name, 'aria-label': name, onclick: () => api.call('window:do', [k]) });
    b.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"><path d="${d}"/></svg>`;
    return b;
  }));
  root.append(video, waiting.still, elsewhere, waiting.logo, spin, err, top, winB, controls, wip, menu, drawer, upnext, skipB,
    h('div.minibar', null, miniPlay, miniTitle, btn('close', 'Stop', () => stop())));

  let now = null; // { ref, meta, info }
  let opening = 0;
  let hideT;
  let lastSave = 0;
  let drawerGrid = null;
  let useT; // a minute of watching counts towards what Home leads with
  const sp = new StreamPlayer(video, {
    busy: (b, why) => waiting.busy(b, now?.ref.kind === 'live' ? 'load' : why),
    still: () => waiting.hold(cropped),
    playing: () => { err.hidden = true; },
    error: (m) => fail(m),
    ended: () => over()
  });
  function over() {
      if (now?.info?.notice) { const { ref } = now; stop(true); toast("That was a short message from the source, not the video. It may still be getting ready. Try again later, or choose another."); App.chooseSource(ref); return; }
      save(true); if (!Sleep.ended() && now?.meta.next?.() && App.settings.autoNext) next(); else stop(true);
  }

  // Up to 100% is the ordinary volume. Past that the sound itself is amplified, which needs an audio
  // graph; it's only built the first time it's asked for, so ordinary playback is untouched.
  let level = Math.max(0, Math.min(2, +(localStorage.vol ?? 1) || 0));
  let boost = null;
  // Night sound goes the same way: quiet parts come up and loud ones down.
  const night = () => !!App.settings?.night;
  function amplify(v) {
    if (film?.on) { film.sync(); return; }
    if (!boost) {
      if (v <= 1 && !night()) return;
      const ctx = new AudioContext({ latencyHint: 'playback' });
      const out = ctx.destination;
      out.channelCount = Math.min(6, out.maxChannelCount); // keep 5.1 when there are speakers for it
      const gain = ctx.createGain();
      ctx.createMediaElementSource(video).connect(gain);
      const limit = new DynamicsCompressorNode(ctx, { threshold: -2, knee: 0, ratio: 20, attack: 0.002, release: 0.15 }); // loud moments don't crackle
      limit.connect(out);
      const even = new DynamicsCompressorNode(ctx, { threshold: -42, knee: 18, ratio: 6, attack: 0.004, release: 0.35 }); // makes up the loudness it takes by itself
      const cap = new DynamicsCompressorNode(ctx, { threshold: -3, knee: 0, ratio: 20, attack: 0.001, release: 0.1 });
      even.connect(cap).connect(out);
      const usual = out.channelCount > 2 ? out : limit;
      let on = null;
      const route = () => { if (on === night()) return; on = night(); gain.disconnect(); gain.connect(on ? even : usual); };
      boost = { ctx, gain, route };
      video.addEventListener('play', () => ctx.resume());
    }
    boost.route();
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
  // Movies and shows on a PC are played by mpv, outside the page.
  let boosted = false; // louder than 100% at some point: that part of the chain stays in, as adding it interrupts the film
  const film = window.HomestandTV || typeof makeFilm === 'undefined' ? null : makeFilm({
    sp, video, root,
    full: () => isFull(),
    // mpv's volume runs along a curve, as an ear hears it; this one's a plain share of the sound.
    set: () => ({
      volume: Math.round(1000 * Math.cbrt(Math.min(1, level))) / 10,
      mute: video.muted,
      speed: video.defaultPlaybackRate,
      af: [night() && 'acompressor=threshold=0.008:ratio=6:knee=8:attack=4:release=350:makeup=10', (boosted ||= level > 1) && 'volume=1', (night() || boosted) && 'alimiter=limit=0.8:level=false'].filter(Boolean).map((f) => `${f === 'volume=1' ? '@gain:' : ''}lavfi=[${f}]`).join(','),
      panscan: isFull() && fitAt === 1 ? 1 : 0,
      keepaspect: !(isFull() && fitAt === 2),
      'video-crop': isFull() && fitAt && cropped && now?.info?.video ? cut(now.info.video, cropped) : ''
    }),
    gain: () => Math.max(1, level),
    cues: () => (outside.at >= 0 ? outside.cues.map((c) => (outside.shift ? { ...c, s: c.s + outside.shift, e: c.e + outside.shift } : c)) : null),
    busy: (b, why) => waiting.busy(b, why),
    playing: () => { err.hidden = true; waiting.busy(false); },
    ended: () => over(),
    failed: (at, blind) => {
      if (blind) { App.settings.mpv = false; toast('The picture didn’t show, so Homestand switched to its earlier player. You can change that in Settings, Player, Advanced.'); }
      if (now?.info) { now.info.film = false; inPage(now.info, at); }
    }
  });
  const cut = (v, c) => { const even = (n) => Math.round(n / 2) * 2; return `${even(v.w * c.w)}x${even(v.h * c.h)}+${even(v.w * c.l)}+${even(v.h * c.t)}`; };
  // The page's own player, for what mpv doesn't play.
  function inPage(info, at) {
    const { audio } = sp;
    const sub = sp.sub;
    const ready = ownSub(info.subs, mine(), sp.images)?.index ?? -1;
    sp.load(info, { start: at, sub, ready, audio, sdr: !hdrOn() });
    showPlay();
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
    vol.style.setProperty('--v', `${v * 50}%`); // the bar runs to 200%
    localStorage.vol = level;
    if (!window.Pip?.heard()) localStorage.mute = video.muted ? '1' : '0'; // silent only while the small window is heard
  }
  video.addEventListener('volumechange', showVol);
  video.addEventListener('volumechange', () => film?.sync());
  showVol();
  function showPlay() {
    const paused = !sp.wantPlay;
    playB.replaceChildren(picon(paused ? 'play' : 'pause'));
    playB.title = paused ? 'Play (Space)' : 'Pause (Space)';
    playB.setAttribute('aria-label', playB.title);
    miniPlay.replaceChildren(picon(paused ? 'play' : 'pause', 18));
    wipPlay.replaceChildren(picon(paused ? 'play' : 'pause', 34));
    wipPlay.title = playB.title;
  }
  video.addEventListener('play', showPlay);
  video.addEventListener('play', () => { if (level > 1 || night()) amplify(level); });
  video.addEventListener('pause', showPlay);

  // meta: { title, sub, logo, art (the title's own lettering), cat, fav, prog(): current programme, next(): { ref, meta } | null }
  async function play(ref, meta, start) {
    const my = ++opening;
    const keepDrawer = !drawer.hidden && ref.kind === 'live';
    save();
    film?.close();
    sp.stop();
    now = { ref, meta, info: null };
    root.hidden = false;
    if (meta.docked && dockEl) mini(true, true);
    else if (!isFull() || !document.body.classList.contains('watching')) mini(false);
    err.hidden = true;
    menu.hidden = true;
    upnext.hidden = skipB.hidden = true;
    const live = ref.kind === 'live';
    waiting.clear();
    waiting.title(meta.art, meta.title);
    waiting.busy(true, 'load');
    useFit();
    root.classList.toggle('live', live);
    root.classList.remove('canrewind');
    title.textContent = meta.title;
    sub.textContent = meta.sub || '';
    miniTitle.textContent = meta.title;
    nextB.hidden = !meta.next?.();
    starB.hidden = listB.hidden = liveB.hidden = !live;
    speedB.hidden = live;
    epsB.hidden = ref.kind !== 'episode';
    fpsTag.hidden = hdrTag.hidden = ccB.hidden = audioB.hidden = cogB.hidden = true;
    castB.classList.toggle('on', !!cast.on);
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
      Object.assign(outside, { list: [], lang: '', at: -1, shift: 0, cues: [], want: [], kept: new Map() });
      sides.clear();
      sp.keepCues = false;
      const auto = live || wantSubs(info, App.settings, englishAudio(info.audio));
      const s = auto && ownSub(info.subs, prefs());
      // Off, but fetched all the same, so that turning them on doesn't interrupt the picture.
      const ready = (live ? null : (ownSub(info.subs, mine(), sp.images) || info.subs.find((x) => x.type === 'text'))?.index) ?? -1;
      hdrTag.hidden = !info.video?.hdr;
      const fps = Math.round((info.video?.fps || 0) * (info.video?.interlaced && info.video.fps < 31 ? 2 : 1));
      fpsTag.hidden = !fps;
      fpsTag.textContent = fps + ' fps';
      ccB.hidden = live && !info.subs.length;
      audioB.hidden = info.audio.length < 1;
      cogB.hidden = !(info.qualities?.length > 1);
      side = -1;
      lastSub = null;
      clearCues();
      if (cast.on) { // the next one goes to the same device
        Object.assign(sp, { src: info, wantPlay: true, audio: englishAudio(info.audio), sub: -1, standby: ready, textSub: ready, quality: -1, sdr: true, tc: false, ...(info.sidecar ? pickQuality(info.qualities) : {}) });
        await castTo(cast.on, start || 0);
      } else if (info.sidecar) {
        sp.load(info, { start: start || 0, ...pickQuality(info.qualities) });
        if (s) sideSubs(s.index);
        else if (ready >= 0) setTimeout(() => { if (now?.info === info) sideCuesOf(ready).catch(() => {}); }, 4000); // once the picture is going
      } else if (film && info.film) film.open(info, { at: start || 0, audio: englishAudio(info.audio), sub: s ? s.index : -1, ready });
      else sp.load(info, { start: start || 0, sub: s ? s.index : -1, ready, audio: englishAudio(info.audio), sdr: !hdrOn() });
      showPlay();
      outside.want = auto && !s ? prefs() : [];
      if (!live) findOutside(info.sid);
      if (ref.kind === 'episode') findParts(info);
    } catch (e) {
      if (my !== opening || e.message === 'superseded') return;
      if (e.message === 'PICK_SOURCE') { stop(true); App.chooseSource(ref); } else fail(e.message);
    }
  }

  // ---- skipping the intro and recap ----
  async function findParts(info) {
    const { ahead, ...parts } = await api.call('skips', { sid: info.sid, chapters: info.chapters || [], duration: info.duration }).catch(() => ({}));
    if (now?.info?.sid !== info.sid) return;
    if (ahead) shareLine(info.sid);
    now.parts = now.parts?.heard ? { ...parts, intro: now.parts.intro, heard: true } : parts;
  }
  // The next episodes' sound is being fetched to learn the theme (ahead.js): only while this one has plenty loaded.
  async function shareLine(sid) {
    for (let ok = false; now?.info?.sid === sid; await new Promise((r) => setTimeout(r, 1000))) {
      ok = !!sp.src && sp.ahead() >= (ok ? 8 : Math.min(25, sp.limits().front / 2));
      if (await api.call('skips:ahead', { sid, ok }).catch(() => 'gone') !== 'working') return;
    }
  }
  // The theme recognised by its sound (heard.js), which beats any time from online.
  api.on('heard', ({ sid, intro }) => { if (now?.info?.sid === sid && intro) now.parts = { ...(now.parts || {}), intro, heard: true }; });
  const NAMES = { recap: 'Skip recap', intro: 'Skip intro', ending: 'Skip ending' };
  // Timings from online were measured on someone else's copy, which can start its intro a little later than this one.
  // So the button shows up to LEAD seconds early. Pressed before the time given, that moment is taken as the real start:
  // the end moves by as much, and the difference is kept for this show and release (chapters in the file need none).
  const LEAD = 30;
  function partNow(t) {
    const p = now?.parts;
    if (!p) return null;
    const lead = (x) => ('shift' in p && !p.heard && !p[x].sure && x !== 'ending' ? LEAD : 0);
    const k = ['recap', 'intro', 'ending'].find((x) => p[x] && p[x].e - p[x].s >= 5 && t >= p[x].s - lead(x) && t < p[x].e - 2);
    return k ? { kind: k, ...p[k] } : null;
  }
  function skipPart() {
    const t = sp.src ? sp.time() : 0;
    const p = sp.src && partNow(t);
    if (!p) return false;
    const early = 'shift' in now.parts && !now.parts.heard && !p.sure && t < p.s - 1 ? t - p.s : 0;
    if (early) {
      const by = early;
      now.parts = { ...Object.fromEntries(Object.entries(now.parts).filter(([k]) => k !== 'shift').map(([k, v]) => [k, v.sure ? v : { s: Math.max(0, v.s + by), e: Math.max(0, v.e + by) }])), shift: (now.parts.shift || 0) + by };
      api.call('skips:learn', { sid: now.info.sid, shift: now.parts.shift }).catch(() => {});
      toast(`Intro times moved ${Math.round(-by)}s earlier for this show`);
    }
    sp.seek(p.e + early);
    skipB.hidden = true;
    paint();
    return true;
  }

  // Subtitle languages in order of preference, by name.
  const prefs = () => [App.settings.subLang, App.settings.subLang2].filter(Boolean).map(langName);
  const mine = () => [...prefs(), langName(navigator.language.slice(0, 2))];
  const wanted = (name) => { const p = prefs(); return !App.settings.subOnly || !p.length || p.includes(name); };
  let lastSub = null;
  // The sound was changed to another language: subtitles follow, when that's what was asked for.
  function soundTo(i, was) {
    sp.setTracks({ audio: i });
    if (App.settings.subWhen !== 'foreign' || !prefs().length || now.ref.kind === 'live') return;
    const on = wantSubs(now.info, App.settings, i);
    if (on !== wantSubs(now.info, App.settings, was) && on !== (outside.at >= 0 || side >= 0 || sp.sub >= 0)) toggleSubs();
  }
  // The subtitles that turning them on would use. Picture-based ones come last where they have to be drawn into the video.
  function likely() {
    const { subs } = now.info;
    const own = ownSub(subs, mine(), sp.images);
    const ext = mine().map((l) => outside.list.find((s) => s.name === l)).find(Boolean);
    const last = ownSub(subs, mine(), true) || subs.find((s) => s.type === 'text') || subs[0];
    return own ? { in: own.index } : ext ? { out: ext.n } : last ? { in: last.index } : outside.list[0] ? { out: outside.list[0].n } : null;
  }
  function toggleSubs() {
    if (!now?.info || now.ref.kind === 'live') return;
    outside.want = [];
    const inside = now.info.sidecar ? side : sp.sub;
    const pickIn = (i) => (now.info.sidecar ? sideSubs(i) : sp.setTracks({ sub: i }));
    if (outside.at >= 0) { lastSub = { out: outside.at }; useOutside(-1); toast('Subtitles off'); return; }
    if (inside >= 0) { lastSub = { in: inside }; pickIn(-1); toast('Subtitles off'); return; }
    const go = lastSub || likely();
    if (!go) { toast('No subtitles for this one'); return; }
    if (go.out != null) useOutside(go.out); else pickIn(go.in);
    toast('Subtitles on');
  }
  function nudge(d) {
    if (outside.at < 0) { toast('Timing can be changed for subtitles from add-ons'); return; }
    shiftOutside(d);
    toast(outside.shift ? `Subtitles ${Math.abs(outside.shift)}s ${outside.shift > 0 ? 'later' : 'earlier'}` : 'Subtitles on time');
  }
  // Shown at once, and saved when the pressing stops, so quick presses all count.
  let tweaks = {};
  let tweakT;
  function tweak(key, value) {
    App.settings[key] = tweaks[key] = value;
    restyle(App.settings);
    clearTimeout(tweakT);
    tweakT = setTimeout(async () => {
      const was = tweaks;
      await App.save(was).catch(() => {});
      if (JSON.stringify(was) === JSON.stringify(tweaks)) tweaks = {}; else { Object.assign(App.settings, tweaks); restyle(App.settings); }
    }, 400);
  }
  function subSize(d) {
    const n = Math.max(50, Math.min(200, App.settings.subSize + d));
    tweak('subSize', n);
    toast(`Subtitle size ${n}%`);
  }
  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  // Loading a new stream resets the rate to the default one, so set both.
  function speed(r) { video.defaultPlaybackRate = video.playbackRate = r; film?.sync(); speedB.classList.toggle('on', r !== 1); }
  function faster(by) { const i = SPEEDS.indexOf(video.defaultPlaybackRate); const r = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (i < 0 ? 3 : i) + by))]; speed(r); toast(`Speed ${r}×`); }
  const look = document.head.appendChild(h('style'));
  let cueLine = -3;
  function restyle(s) {
    look.textContent = `video::cue{${subCss(s)}font-family:'Segoe UI',sans-serif;font-size:${s.subSize}%}.cues span{${subCss(s)}}`;
    root.style.setProperty('--subsize', s.subSize / 100);
    cueLine = s.subLine;
    // While the controls are up, subtitles that would sit behind them move just above.
    root.style.setProperty('--lift', `${((-cueLine - 1) * 6.6 * s.subSize / 100).toFixed(2)}vh`);
    for (const c of [...(track.cues || [])]) c.line = cueLine;
  }

  // ---- subtitles from add-ons ----
  const outside = { list: [], lang: '', at: -1, shift: 0, cues: [], want: [], kept: new Map() }; // want: languages that come on by themselves once found. kept: ones already fetched
  function outsideCues(n) {
    const { kept } = outside;
    if (!kept.has(n)) { kept.set(n, api.call('subs:load', n)); kept.get(n).catch(() => kept.delete(n)); }
    return kept.get(n);
  }
  async function findOutside(sid, again) {
    const { list, more } = await api.call('subs:find', sid).catch(() => ({ list: [] }));
    if (now?.info?.sid !== sid || outside.at >= 0) return; // the numbers belong to the list already in use
    if (more && !again) setTimeout(() => { if (now?.info?.sid === sid && outside.at < 0) findOutside(sid, true); }, 15000);
    if (!list.length) return;
    const next = list.map((s) => ({ ...s, name: langName(s.lang) || 'Unknown' }));
    if (JSON.stringify(next) !== JSON.stringify(outside.list)) { outside.kept = new Map(); if (lastSub?.out != null) lastSub = null; } // numbered afresh
    outside.list = next;
    const auto = sp.sub < 0 && side < 0 && outside.at < 0 && outside.want.map((w) => outside.list.find((s) => s.name === w)).find(Boolean);
    if (auto) useOutside(auto.n, true);
    else if (sp.sub < 0 && side < 0 && likely()?.out != null) outsideCues(likely().out).catch(() => {}); // ready for when they're turned on
    redrawSubs();
  }
  async function useOutside(n, quietly) {
    const { sid } = now.info;
    outside.at = n;
    outside.shift = 0;
    side = -1;
    sp.keepCues = n >= 0; // these cover the whole film, so seeking needn't clear them
    clearCues();
    outside.cues = [];
    if (n < 0) { ownBack(); sp.remote?.changed(); return; }
    if (sp.sub >= 0) sp.setTracks({ sub: -1 });
    try {
      const cues = await outsideCues(n);
      if (now?.info?.sid !== sid || outside.at !== n) return;
      outside.cues = cues;
      clearCues();
      addCues(cues);
      sp.remote?.changed();
    } catch (e) { if (outside.at === n) { outside.at = -1; sp.keepCues = false; ownBack(); if (!quietly) toast(e.message); redrawSubs(); } }
  }
  function shiftOutside(d) {
    outside.shift = d ? Math.round((outside.shift + d) * 100) / 100 : 0;
    clearCues();
    addCues(outside.cues.map((c) => ({ ...c, s: Math.max(0, c.s + outside.shift), e: Math.max(0.1, c.e + outside.shift) })));
    sp.remote?.changed();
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
  let sideCues = [];
  let side = -1; // subtitle track loaded as its own file
  const clearCues = () => { track.mode = 'hidden'; for (const c of [...(track.cues || [])]) track.removeCue(c); };
  const addCues = (cues, show = true) => { if (show) track.mode = 'showing'; for (const c of cues) { const q = new VTTCue(c.s, c.e, c.t); q.line = cueLine; track.addCue(q); } };
  const sides = new Map(); // those already fetched
  function sideCuesOf(index) {
    if (!sides.has(index)) { const p = api.call('subtitle', { sid: now.info.sid, index }); sides.set(index, p); p.catch(() => { if (sides.get(index) === p) sides.delete(index); }); }
    return sides.get(index);
  }
  async function sideSubs(index) {
    side = index;
    clearCues();
    sideCues = [];
    if (index < 0) { sp.remote?.changed(); return; }
    const { sid } = now.info;
    try {
      const cues = await sideCuesOf(index);
      if (now?.info?.sid === sid && side === index) { addCues(cues); sideCues = cues; sp.remote?.changed(); }
    } catch (e) { side = -1; toast(e.message); }
  }
  function fail(msg) {
    const at = !sp.src || sp.src.live ? 0 : sp.time();
    waiting.busy(false);
    err.hidden = false;
    err.replaceChildren(h('p', null, msg), h('div.row', null,
      h('button.btn.primary', { onclick: quiet(() => play(now.ref, now.meta, at)) }, 'Try again'),
      now?.ref.id.startsWith('a|') && h('button.btn', { onclick: quiet(() => { const { ref } = now; stop(true); App.chooseSource(ref); }) }, 'Choose another source'),
      h('button.btn', { onclick: quiet(() => stop()) }, 'Close')));
    poke();
  }
  function stop(saved) {
    if (!saved) save();
    if (small.on) small(false);
    castEnd();
    opening++;
    now = null;
    film?.close();
    sp.stop();
    waiting.clear();
    closeDrawer();
    menu.hidden = true;
    root.hidden = true;
    document.body.classList.remove('watching');
    api.call('close');
    api.call('fullscreen', false);
    App.resumed();
  }
  // The small player stays where it was dragged to, kept as parts of the room there is, so it's never off the window.
  // Clear of the edges, and of Windows' own buttons along the top.
  const EDGE = 20, TOP = 44;
  const room = () => ({ x: Math.max(1, innerWidth - root.offsetWidth - EDGE * 2), y: Math.max(1, innerHeight - root.offsetHeight - TOP - EDGE) });
  function corner() {
    let at;
    try { at = JSON.parse(localStorage.miniAt); } catch { /* never moved */ }
    if (!at || ![at.x, at.y].every((n) => n >= 0 && n <= 1)) return;
    const m = room();
    root.style.left = Math.round(EDGE + at.x * m.x) + 'px';
    root.style.top = Math.round(TOP + at.y * m.y) + 'px';
  }
  addEventListener('resize', () => { if (root.classList.contains('mini')) place(); });
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (e.button || !root.classList.contains('mini') || e.target.closest('button')) return;
    const r = root.getBoundingClientRect();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, moved: false };
    root.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!root.classList.contains('mini')) { letGo(); return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    root.classList.add('moving');
    const m = room(), part = (n) => Math.min(1, Math.max(0, n));
    localStorage.miniAt = JSON.stringify({ x: part((drag.left + dx - EDGE) / m.x), y: part((drag.top + dy - TOP) / m.y) });
    corner();
    film?.layout();
  });
  function letGo() {
    if (drag?.moved) {
      root.classList.remove('moving');
      // Letting go isn't a click on the picture, which would open it.
      const eat = (x) => { x.stopPropagation(); x.preventDefault(); };
      addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', eat, true), 50);
    }
    drag = null;
  }
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(n, letGo);
  // While the guide is open the small player sits in its preview box instead of the corner.
  let dockEl = null;
  const place = () => {
    setTimeout(() => film?.layout());
    if (!dockEl || !root.classList.contains('dock')) { for (const k of ['left', 'top', 'width', 'height']) root.style[k] = ''; if (root.classList.contains('mini')) corner(); return; }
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
    if (on && small.on) small(false);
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
  // ---- how the picture fills the window ----
  // Fit shows all of it. Crop fills the window and loses the edges; Stretch fills it and changes the shape. Both leave out
  // black bars that are part of the video itself, as old 4:3 shows often have. Kept for each show and film.
  let fitAt = 0;
  let cropped = null; // the part of the video in use
  const finder = new BarFinder();
  const fitKey = () => now && (now.ref.show || now.ref.id);
  const fits = () => { try { return JSON.parse(localStorage.fits) || {}; } catch { return {}; } };
  function useFit() { fitAt = fits()[fitKey()] || 0; finder.reset(); barsFor = ''; cropped = null; showFit(); }
  function showFit() {
    root.dataset.fit = FITS[fitAt].toLowerCase();
    const c = fitAt ? cropped : null;
    video.style.objectViewBox = c ? `inset(${c.t * 100}% ${(1 - c.l - c.w) * 100}% ${(1 - c.t - c.h) * 100}% ${c.l * 100}%)` : '';
    fitB.replaceChildren(picon(['fit', 'crop', 'stretch'][fitAt]));
    fitB.title = `Picture: ${FITS[fitAt]} (Z)`;
    fitB.setAttribute('aria-label', fitB.title);
    fitB.classList.toggle('on', fitAt > 0);
    film?.sync();
  }
  function fitNext() {
    if (!now) return;
    fitAt = (fitAt + 1) % 3;
    const all = Object.entries(fits()).filter(([k]) => k !== fitKey()).slice(-300);
    localStorage.fits = JSON.stringify(Object.fromEntries(fitAt ? [...all, [fitKey(), fitAt]] : all));
    lookForBars();
    showFit();
    toast(['Fit: the whole picture', 'Crop: fills the window, edges cut off', 'Stretch: fills the window'][fitAt]);
  }
  // mpv's pictures can't be read from here, so a few of the small ones over the bar show where the black bars are.
  let barsFor = '';
  async function filmBars() {
    const { info } = now || {};
    if (!info?.peek || barsFor === info.sid) return;
    barsFor = info.sid;
    for (const f of [0.3, 0.5, 0.7]) {
      const r = await api.call('peekAt', { sid: info.sid, at: info.duration * f, ahead: true }).catch(() => null);
      if (now?.info !== info) return;
      if (!r) continue;
      const pic = h('img', { src: r.pic });
      await pic.decode().catch(() => {});
      cropped = finder.look({ videoWidth: pic.naturalWidth, videoHeight: pic.naturalHeight, readyState: pic.naturalWidth ? 4 : 0 }, pic);
    }
    showFit();
  }
  function lookForBars() {
    if (fitAt && film?.on) { filmBars(); return; }
    if (!fitAt || !sp.src || sp.remote || sp.target != null) return;
    const was = JSON.stringify(cropped);
    cropped = finder.look(video);
    if (JSON.stringify(cropped) !== was) showFit();
  }
  setInterval(() => { if (!video.paused || film?.on) lookForBars(); }, 700);

  // ---- a small window of its own, on top of every other program ----
  const shape = () => (film?.on ? now.info.video.w / now.info.video.h : video.videoWidth / video.videoHeight);
  async function small(on) {
    if (on === small.on || (on && !now)) return;
    small.on = on;
    menu.hidden = true;
    closeDrawer();
    if (on) mini(false);
    root.classList.toggle('wpip', on);
    document.body.classList.toggle('wpip', on);
    await api.call('window:small', on ? { w: (cropped && fitAt ? 1 : shape()) > 1.2 ? shape() : 16 / 9 } : null).catch((e) => toast(e.message));
    poke();
  }
  small.on = false;
  api.on('window:small', (x) => { if (x.close && small.on) { if (sp.wantPlay) toggle(); small(false); } });

  // ---- playing on another device ----
  const cast = { on: null, list: [], looking: false, state: null };
  // Stands in for the video element while a device in the house plays this.
  function castRemote() {
    let changeT;
    let want = null; // where it was asked to go, until it says it's there
    const r = {
      at: 0, seen: 0, playing: false,
      time: () => (want != null ? want : r.at + (r.playing ? (performance.now() - r.seen) / 1000 : 0)),
      seek(t) { want = t; waiting.busy(true, 'seek'); clearTimeout(changeT); changeT = setTimeout(() => castLoad(t), 350); },
      play(on) { api.call('cast:do', { do: on ? 'play' : 'pause' }).catch((e) => toast(e.message)); },
      changed() { const t = r.time(); clearTimeout(changeT); changeT = setTimeout(() => castLoad(t), 350); }, // other sound or subtitles
      told(s) { r.at = s.at; r.seen = performance.now(); r.playing = s.state === 'PLAYING'; if (s.state === 'PLAYING' || s.state === 'PAUSED') want = null; }
    };
    return r;
  }
  const castLoad = (at) => {
    const inside = now?.info?.subs.find((s) => s.index === sp.sub);
    if (inside?.type === 'text' && !now.info.sidecar) toast("Subtitles inside the video can't be shown on the other device. Subtitles from an add-on can.");
    const cues = outside.at >= 0 ? outside.cues.map((c) => ({ ...c, s: c.s + outside.shift, e: c.e + outside.shift })) : side >= 0 ? sideCues : [];
    return api.call('cast:play', { sid: now.info.sid, at, audio: sp.audio, sub: inside?.type === 'image' ? sp.sub : -1, quality: sp.quality, cues, paused: !sp.wantPlay, title: now.meta.title, subtitle: now.meta.sub || '', image: /^https?:/.test(now.meta.logo || '') ? now.meta.logo : '' });
  };
  async function castTo(dev, at) {
    if (!now?.info) return;
    const from = at ?? sp.time();
    const { ref } = now;
    if (film?.on) { film.close(); sp.remote = null; } else if (!sp.remote) waiting.hold(cropped);
    const remote = castRemote();
    remote.at = from;
    remote.seen = performance.now();
    sp.lend(remote);
    cast.on = dev;
    castB.classList.add('on');
    waiting.busy(true, 'load');
    elsewhere.hidden = false;
    elsewhere.replaceChildren(picon('cast', 40), h('b', null, `Connecting to ${dev.name}…`));
    try {
      await api.call('cast:connect', dev.id);
      if (now?.ref !== ref || cast.on !== dev) return;
      await castLoad(from);
    } catch (e) { if (now?.ref === ref && cast.on === dev) { castEnd(true); toast(e.message); } }
  }
  // back: carry on here from where the device was
  function castEnd(back) {
    if (!cast.on) return;
    const at = sp.time();
    cast.on = null;
    castB.classList.remove('on');
    elsewhere.hidden = true;
    api.call('cast:end').catch(() => {});
    sp.remote = null;
    if (back && now?.info) { if (film && now.info.film) film.open(now.info, { at, audio: sp.audio, sub: sp.sub, ready: ownSub(now.info.subs, mine(), sp.images)?.index ?? -1 }); else sp.takeBack(at); }
  }
  api.on('cast', (d) => {
    if (d.list) { cast.list = d.list; cast.looking = d.looking; if (!menu.hidden && menu.dataset.which === 'cast') castPanel(); }
    if (!d.state || !cast.on || !sp.remote || !now?.info || d.sid !== now.info.sid) return;
    if (d.state === 'GONE') { castEnd(true); toast(d.why || `${d.name} stopped.`); return; }
    if (d.state === 'ENDED') { save(true); if (!Sleep.ended() && now.meta.next?.() && App.settings.autoNext) next(); else stop(true); return; }
    sp.remote.told(d);
    if (d.state !== 'BUFFERING' && (d.state === 'PLAYING') !== sp.wantPlay) { sp.wantPlay = d.state === 'PLAYING'; showPlay(); } // someone used the TV's remote
    waiting.busy(d.state === 'BUFFERING', 'load');
    if (d.state !== 'BUFFERING') elsewhere.replaceChildren(picon('cast', 40), h('b', null, `Playing on ${cast.on.name}`));
  });
  function castPanel() {
    const here = cast.on;
    menu.replaceChildren(column('Play on', here && opt('This PC', false, closing(() => castEnd(true))),
      ...cast.list.map((d) => opt(d.name, here?.id === d.id, closing(() => { if (here?.id !== d.id) castTo(d); }), d.model)),
      cast.looking && h('div.looking', null, h('div.spin.tiny'), h('span', null, 'Looking for devices…')),
      !cast.looking && !cast.list.length && h('p', null, 'No devices found. They need to be on, on the same network as this PC, and support Google Cast, like a SHIELD, Chromecast or Google TV.')));
  }

  // ---- the stream's link, and downloading ----
  let saved = []; // everything downloaded or on its way
  api.on('downloads', (l) => { saved = l; if (!menu.hidden && menu.dataset.which === 'more') morePanel(); });
  function morePanel() {
    const live = now.ref.kind === 'live';
    const d = saved.find((x) => x.ref.id === now.ref.id);
    const pc = d && d.size ? ` ${Math.floor(d.got / d.size * 100)}%` : '';
    const words = !d ? '' : d.state === 'done' ? 'Downloaded. It’s in your Library.' : d.state === 'failed' ? d.error : d.state === 'paused' ? `Paused at${pc}` : d.state === 'waiting' ? d.why || 'Waiting its turn' : `Downloading${pc}`;
    menu.replaceChildren(column('More', opt('Copy stream link', false, closing(() => api.call('stream:copy', now.info?.sid).then(() => toast('Stream link copied'), (e) => toast(e.message)))),
      !live && opt(d?.state === 'done' ? 'Downloaded' : 'Download this video', d?.state === 'done', closing(() => { if (d?.state === 'done') toast('This is already in your Library, under Downloaded.'); else if (d?.state === 'going') toast('This is already downloading. See Library, under Downloaded.'); else download(); }), words)),
      column('Sleep timer', ...Sleep.choices(!live).map(([v, t]) => opt(t, Sleep.is(v), closing(() => Sleep.set(v)), Sleep.is(v) && Sleep.left()))));
  }
  async function download() {
    if (!now?.info) { toast('Wait until the video has opened.'); return; }
    const { ref, meta, info } = now;
    if (info.notice) { toast("This is a short message from the source, so there's nothing to download."); return; }
    // The subtitles in use, and a couple in each preferred language, so there's something to choose from offline.
    const own = [...prefs(), langName(navigator.language.slice(0, 2))];
    const subs = [...new Set([outside.at, ...own.flatMap((l) => outside.list.filter((s) => s.name === l).slice(0, 2).map((s) => s.n))])].filter((n) => n >= 0).slice(0, 6);
    try {
      const r = await api.call('download:add', { sid: info.sid, ref, meta: { title: meta.title, sub: meta.sub || '', logo: meta.logo || '', still: meta.still || '', art: meta.art || '' }, subs });
      toast(r.why || 'Downloading. It’s in your Library, under Downloaded.');
    } catch (e) { toast(e.message); }
  }
  function skip(d) { if (sp.src && (!sp.src.live || (sp.src.rewind && sp.range()))) { sp.seek(sp.time() + d); paint(); poke(); } }
  function next() { const n = now?.meta.next?.(); if (n) play(n.ref, n.meta, 0); }
  async function fav() {
    const it = now;
    const on = await api.call('fav', { kind: 'live', id: it.ref.id });
    it.meta.fav = on;
    if (now === it) starB.classList.toggle('on', on);
  }
  function save(done) {
    if (!now || now.ref.kind === 'live' || !now.info?.duration || now.info.notice || (!done && sp.target != null)) return;
    const pos = done ? now.info.duration : sp.remote ? sp.time() : video.currentTime;
    if (pos < 5) return;
    lastSave = Date.now();
    api.call('progress', { key: now.ref.id, ref: now.ref, title: now.meta.title, sub: now.meta.sub || '', logo: now.meta.logo || '', pos, dur: now.info.duration });
  }

  const long = (s) => [s / 3600, s / 60 % 60, s % 60].map((x) => String(Math.max(0, Math.floor(x))).padStart(2, '0')).join(':');
  const write = (el, t) => { if (el.textContent !== t) el.textContent = t; }; // the same words again would still be drawn again
  function paint() {
    if (!now || dragging) return;
    const D = now.info?.duration || 0;
    const t = sp.src ? sp.time() : 0;
    if (now.ref.kind === 'live') {
      const p = now.meta.prog?.();
      const w = span();
      seekrow.hidden = !w;
      if (w) {
        const x = (ms) => Math.min(100, Math.max(0, (ms - w.lo) / (w.hi - w.lo) * 100));
        fill.style.width = x(w.r ? w.at : Date.now()) + '%';
        buf.style.left = w.r ? x(w.from) + '%' : '0'; // how far back it goes, up to live
        buf.style.width = w.r ? x(w.to) - x(w.from) + '%' : '0';
        write(cur, clock(w.lo));
        write(dur, clock(w.hi));
      }
      if (p) write(sub, p.t);
      root.classList.toggle('canrewind', !!w?.r);
      const b = video.buffered;
      const late = w?.r ? sp.late() : 0;
      liveB.classList.toggle('behind', !sp.wantPlay || (w?.r ? late > 12 : b.length > 0 && b.end(b.length - 1) - video.currentTime > 25));
      write(liveB, late > 12 ? `LIVE  −${hms(late)}` : 'LIVE');
      return;
    }
    seekrow.hidden = false;
    buf.style.left = '0';
    fill.style.width = D ? t / D * 100 + '%' : '0';
    buf.style.width = D ? Math.min(100, (t + sp.ahead()) / D * 100) + '%' : '0';
    write(cur, long(t));
    write(dur, D ? long(D) : '');
    bar.setAttribute('aria-valuetext', hms(t));
    const p = partNow(t);
    if (p && skipB.dataset.kind !== p.kind) { skipB.dataset.kind = p.kind; skipB.replaceChildren(NAMES[p.kind], h('kbd', null, 'S')); }
    skipB.hidden = !p;
    const credits = now.parts?.outro && D - now.parts.outro.s < 600 && t >= now.parts.outro.s; // end credits known: offer the next one when they start
    const n = D > 300 && (D - t < 40 || credits) && !Sleep.last() && now.meta.next?.();
    if (n && upnext.hidden) upnext.replaceChildren(icon('next', 18), 'Next: ' + (n.meta.sub || n.meta.title));
    upnext.hidden = !n;
    if (Date.now() - lastSave > 5000 && (sp.remote ? sp.wantPlay : !video.paused)) save();
  }
  // The times a live channel's bar goes between: the program that's on, or just what can be gone back to.
  // With r, it can be moved along: from and to are the ends of what's kept, and at is what's on the screen.
  function span() {
    const p = now.meta.prog?.();
    const r = sp.src?.rewind && !sp.remote ? sp.range() : null;
    if (!r) return p ? { lo: p.s, hi: p.e } : null;
    const wall = (t) => Date.now() - (r.to - t) * 1000;
    const w = { r, from: wall(r.from), to: Date.now(), at: wall(sp.time()) };
    const lo = p && w.at >= p.s ? p.s : w.from; // gone back to before this program began
    return { ...w, lo, hi: Math.max(p ? p.e : 0, w.to) };
  }
  const liveAt = (f) => { const w = span(); return w?.r ? Math.min(w.to, Math.max(w.from, w.lo + f * (w.hi - w.lo))) : 0; };
  let dragging = false;
  setInterval(paint, 250);
  // Small pictures over the bar. The nearest one there is shows at once, and the right one takes its place when it's ready.
  // While plenty of the video is loaded, many more spread over it are fetched ahead, so there's always one near.
  const Peeks = (() => {
    let sid = '';
    let have = new Map(); // seconds -> picture
    let want = -1;
    let busy = false;
    let t;
    let ahead = 0;
    const SPREAD = 127; // in a film of two and a half hours, one every 70 seconds
    const ok = () => !!now?.info?.peek && !cast.on;
    function reset() { sid = now?.info?.sid || ''; have = new Map(); want = -1; ahead = 0; tipPic.hidden = true; tipPic.removeAttribute('src'); }
    const near = (s) => { let best = null; for (const k of have.keys()) if (best === null || Math.abs(k - s) < Math.abs(best - s)) best = k; return best; };
    function draw(s) {
      const k = near(s);
      if (k === null) return;
      if (tipPic.src !== have.get(k)) tipPic.src = have.get(k);
      tipPic.hidden = false;
    }
    async function get(s, early) {
      const mine = sid;
      if (early) busy = true;
      const r = await api.call('peekAt', { sid: mine, at: s, ahead: !!early }).catch(() => null);
      if (early) busy = false;
      if (mine !== sid) return;
      if (r) have.set(r.n * r.step, r.pic);
      if (want >= 0) { draw(want); }
    }
    function show(s) {
      if (!ok()) { tipPic.hidden = true; return; }
      if (now.info.sid !== sid) reset();
      want = s;
      draw(s);
      clearTimeout(t);
      const step = Math.max(5, now.info.duration / 240);
      const k = near(s);
      if (k === null || Math.abs(k - s) > step / 2 + 0.01) t = setTimeout(() => get(s), 60);
    }
    // Out of the middle first: 1/2, then quarters, eighths and so on.
    const spot = (n) => { let f = 0; let d = 0.5; for (let i = n + 1; i; i >>= 1, d /= 2) if (i & 1) f += d; return f; };
    setInterval(() => {
      if (!ok() || busy || App.settings.light) return;
      if (now.info.sid !== sid) reset();
      if (ahead >= SPREAD || !sp.src || sp.ahead() < Math.min(40, sp.limits().front * 0.6)) return;
      get(spot(ahead++) * now.info.duration, true);
    }, 700);
    return { show, leave: () => { want = -1; clearTimeout(t); } };
  })();
  bar.addEventListener('pointerleave', () => Peeks.leave());
  const at = (e) => { const r = bar.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const canSeek = () => !!sp.src && (now?.info?.duration > 0 || !!(now?.ref.kind === 'live' && span()?.r));
  bar.addEventListener('pointermove', (e) => {
    if (!canSeek()) return;
    if (sp.src.live) { const w = liveAt(at(e)); const s = (Date.now() - w) / 1000; tipTime.textContent = s < 10 ? 'Live' : `${clock(w)}  −${hms(s)}`; } else tipTime.textContent = hms(at(e) * now.info.duration);
    Peeks.show(at(e) * now.info.duration);
    // With a picture it's wide, so it stops at the ends of the bar.
    const half = tipPic.hidden ? 0 : tip.offsetWidth / 2;
    const r = bar.getBoundingClientRect();
    tip.style.left = Math.min(r.width - half, Math.max(half, at(e) * r.width)) + 'px';
    if (dragging) fill.style.width = at(e) * 100 + '%';
  });
  bar.addEventListener('pointerdown', (e) => { if (canSeek()) { dragging = true; bar.setPointerCapture(e.pointerId); fill.style.width = at(e) * 100 + '%'; } });
  bar.addEventListener('pointerup', (e) => { if (dragging) { dragging = false; if (canSeek()) sp.seek(sp.src.live ? sp.range().to - (Date.now() - liveAt(at(e))) / 1000 : at(e) * now.info.duration); paint(); } });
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
  root.addEventListener('dblclick', (e) => { if (isFull() && !small.on && (e.target === video || e.target === root || e.target === waiting.still)) api.call('fullscreen'); });

  function menuToggle(which) {
    poke();
    if (!menu.hidden && menu.dataset.which === which) { menu.hidden = true; return; }
    closeDrawer();
    if (which === 'more') api.call('downloads').then((l) => { saved = l; if (!menu.hidden && menu.dataset.which === 'more') morePanel(); }).catch(() => {});
    if (which === 'cast') { cast.looking = true; api.call('cast:look').catch((e) => { cast.looking = false; toast(e.message); }); }
    menu.dataset.which = which;
    menu.className = 'pmenu ' + which;
    ({ subs: subsPanel, audio: audioPanel, speed: speedPanel, quality: qualityPanel, cast: castPanel, more: morePanel })[which]();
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
      return opt(l || a.title || `Track ${i + 1}`, a.index === a0, closing(() => { if (a.index !== a0) soundTo(a.index, a0); }), [l && a.title !== l && a.title, CH[a.ch] || `${a.ch} channels`].filter(Boolean).join(' · '));
    }), h('hr'), opt('Night sound', night(), () => { App.save({ night: App.settings.night = !night() }); amplify(level); audioPanel(); }, 'Evens out loud and quiet parts')));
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
    const pick = (i) => { outside.want = []; if (outside.at >= 0) useOutside(-1); if (sidecar) sideSubs(i); else if (i !== sp.sub) sp.setTracks({ sub: i }); };
    const all = [...now.info.subs.map((s) => ({ name: langName(s.lang) || 'Unknown', lang: s.lang, title: s.title || (s.forced ? 'Forced' : ''), from: 'Embedded', at: s.index, on: s.index === inside, use: () => pick(s.index) })),
      ...outside.list.map((s) => ({ name: s.name, lang: s.lang, title: s.title, from: s.from, on: s.n === outside.at, use: () => useOutside(s.n) }))];
    const active = all.find((s) => s.on);
    const first = mine();
    const names = [...new Set(all.map((s) => s.name))].filter((n) => wanted(n) || active?.name === n);
    const rank = (n) => (first.includes(n) ? first.indexOf(n) : n === 'Unknown' ? 99 : 50);
    names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    if (!again || (active && !subLang)) subLang = active?.name || '';
    const own = (n) => (n === 'Unknown' ? n : ownName(all.find((s) => s.name === n).lang));
    // Choosing a language takes the subtitles already here, then the file's own, then an add-on's.
    const best = (n) => { const l = all.filter((s) => s.name === n); const i = ownSub(now.info.subs, [n], sp.images)?.index; return l.find((s) => s.at >= 0 && s.at === sp.textSub) || l.find((s) => s.at >= 0 && s.at === i) || l.find((s) => s.at == null) || l[0]; };
    const langs = column('Subtitles Languages', opt('OFF', !active, () => { subLang = ''; pick(-1); subsPanel(true); }),
      ...names.map((n) => opt(own(n), active?.name === n, () => { subLang = n; if (active?.name !== n) best(n).use(); subsPanel(true); })));
    const some = all.filter((s) => s.name === subLang);
    const kinds = column('Subtitles Variants', ...some.map((s) => opt(s.title || own(s.name), s.on, () => { if (!s.on) s.use(); subsPanel(true); }, s.from)),
      !some.length && h('p', null, all.length ? 'Choose a language.' : 'No subtitles found.'));
    const S = App.settings;
    const step = (name, value, less, more) => h('div.step', null, h('small', null, name), h('div', null,
      h('button', { 'aria-label': `${name}: less`, disabled: !less, onclick: () => { less(); subsPanel(true); } }, icon('minus', 20)), h('b' + (less || more ? '' : '.off'), null, value),
      h('button', { 'aria-label': `${name}: more`, disabled: !more, onclick: () => { more(); subsPanel(true); } }, icon('plus', 20))));
    const ext = outside.at >= 0;
    const size = (d) => () => tweak('subSize', Math.max(50, Math.min(200, S.subSize + d)));
    const line = (d) => () => tweak('subLine', S.subLine + d);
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
  api.on('rewind', ({ sid, from, to }) => { if (sid === now?.info?.sid) sp.kept = { from, to, at: Date.now() }; });
  // The file's own subtitles, as they arrive with the picture. Kept while hidden, or while an add-on's are showing, so turning them on is instant.
  const arrived = { gen: -1, cues: [], have: new Set() };
  const ownBack = () => { if (arrived.gen === sp.gen && !now.info.sidecar) addCues(arrived.cues, false); };
  api.on('subs', ({ sid, n, cues }) => {
    if (!now?.info || sid !== now.info.sid || +n !== sp.gen) return;
    if (arrived.gen !== sp.gen) Object.assign(arrived, { gen: sp.gen, cues: [], have: new Set() });
    const fresh = cues.filter((c) => { const k = c.s.toFixed(1) + c.t; return !arrived.have.has(k) && arrived.have.add(k); }); // the stretch loaded behind can repeat one
    arrived.cues.push(...fresh);
    if (outside.at < 0) addCues(fresh, sp.sub >= 0);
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
      else if (small.on) small(false);
      else if (root.classList.contains('fs')) api.call('fullscreen', false);
      else mini(true);
      return true;
    }
    if (e.target === vol && e.key.startsWith('Arrow')) return false;
    const live = now.ref.kind === 'live';
    const fn = {
      s: () => skipPart(),
      i: () => window.Pip?.toggle(), I: () => small(!small.on), z: fitNext,
      ' ': toggle, k: toggle, ArrowLeft: () => skip(-10), ArrowRight: () => skip(10), j: () => skip(-30), l: () => skip(30),
      f: fullScreen, F11: fullScreen, n: next,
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
  api.on('minimized', () => { if (now && !cast.on && App.settings.pauseMin && sp.src && sp.wantPlay) toggle(); });
  window.addEventListener('beforeunload', () => save());
  return { night: () => amplify(level), restyle, setDock, full: () => mini(false), shrink: () => mini(true), play, stop, key, isFull, active: () => now, sp, video };
})();
