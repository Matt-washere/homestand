'use strict';
// Trailers, played inside the app with YouTube's own embedded player. On a PC that player keeps its usual
// controls; on a TV the remote drives it: OK pauses, left and right skip, Back closes.

// YouTube picks the quality by how big its player is, and nothing else can ask for more. So the player is laid
// out at least as wide as the screen, and never under 1080p, then shrunk to the place it's shown in.
function trailerFrame(src, props) {
  const frame = h('iframe', { src, title: 'Trailer', ...props });
  const el = h('div.tvid', null, frame);
  let zoom = 1; // more than 1 for a trailer that isn't widescreen, to fill the space
  const fit = (z) => {
    if (typeof z === 'number') zoom = z;
    const w = el.clientWidth;
    if (!w) return;
    const wide = Math.max(w, window.HomestandTV ? 1920 / devicePixelRatio : Math.max(1920, screen.width * devicePixelRatio));
    const k = w / wide;
    frame.style.cssText = `width:${wide}px;height:${el.clientHeight / k}px;transform:translate(${(1 - zoom) * 50 * k}%,${(1 - zoom) * 50 * k}%) scale(${k * zoom})`;
  };
  new ResizeObserver(() => fit()).observe(el);
  return { el, frame, fit };
}
// Subtitles start off. Its subtitles load a moment after the picture does, so it's told more than once.
function trailerQuiet(send) { for (const ms of [0, 300, 900, 2000]) setTimeout(() => send('setOption', 'captions', 'track', {}), ms); }

const Trailer = (() => {
  const TV = !!window.HomestandTV;
  const box = document.body.appendChild(h('section', { id: 'trailer', hidden: true, tabindex: '-1', 'aria-label': 'Trailer' }));
  const note = h('div.trnote', { hidden: true });
  let frame = null;
  let pic = null;
  let key = '';
  let left = []; // other trailers for this title, for when one can't be played here
  let state = -1; // YouTube's: 1 playing, 2 paused, 0 ended
  let at = 0;
  let fresh = true; // hasn't played yet
  let back = null;
  let after = null; // what to do when it closes
  let hello;
  let slow;
  const tell = (m) => frame?.contentWindow?.postMessage(JSON.stringify(m), '*');
  const send = (func, ...args) => tell({ event: 'command', func, args });
  const say = (text) => { note.hidden = !text; note.replaceChildren(...(text ? [h('p', null, text), !TV && h('button.btn', { onclick: () => api.call('vod:trailer:web', key) }, 'Open it on YouTube')].filter(Boolean) : [])); };

  function load() {
    const t = left.shift();
    if (!t) { say(TV ? 'This trailer can’t be played here. Press Back to return.' : 'This trailer can’t be played inside other apps.'); return; }
    state = -1;
    at = 0;
    say('');
    fresh = true;
    pic?.remove();
    ({ el: pic, frame } = trailerFrame(t, { allow: 'autoplay; encrypted-media; fullscreen' }));
    box.querySelector('.trpic').append(pic);
    // The player only reports back once it has been spoken to.
    clearInterval(hello);
    hello = setInterval(() => tell({ event: 'listening', id: 1, channel: 'widget' }), 400);
    clearTimeout(slow);
    slow = setTimeout(() => { if (state < 0) say(TV ? 'The trailer isn’t loading. Press Back to return.' : 'The trailer isn’t loading.'); }, 15000);
  }
  async function open(id, name, then) {
    Preview.off(true);
    const urls = await api.call('vod:trailer', id).catch((e) => { toast(e.message); return []; });
    if (!urls.length) { toast('No trailer was found.'); then?.(); return; }
    after = then || null;
    if (Player.active() && Player.sp?.wantPlay) Player.sp.pause(); // a channel or film in the corner
    key = id;
    left = [...urls];
    back = document.activeElement;
    frame = null;
    box.replaceChildren(...[!TV && h('header', null, h('button.btn', { onclick: close }, icon('left', 16), 'Back'), h('b', null, name)), h('div.trpic', null, note)].filter(Boolean));
    box.hidden = false;
    document.body.classList.add('trailing');
    load();
    if (!TV) box.querySelector('.btn').focus();
  }
  function close() {
    if (box.hidden) return false;
    clearInterval(hello);
    clearTimeout(slow);
    frame = null;
    box.hidden = true;
    box.replaceChildren(); // takes the player away, so nothing carries on in the background
    document.body.classList.remove('trailing');
    if (back?.isConnected) back.focus({ preventScroll: true });
    const f = after;
    after = null;
    f?.();
    return true;
  }
  addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow) return;
    let d;
    try { d = JSON.parse(e.data); } catch { return; }
    const i = d.info;
    if (d.event === 'onError') { load(); return; }
    if (i && typeof i === 'object') { if (Number.isFinite(i.currentTime)) at = i.currentTime; if (Number.isFinite(i.playerState)) move(i.playerState); }
    if (d.event === 'onStateChange') move(d.info);
  });
  function move(s) {
    if (s === state) return;
    state = s;
    if (s >= 0) clearInterval(hello);
    if (s === 1) { say(''); if (fresh) { fresh = false; const f = frame; trailerQuiet((...a) => { if (frame === f) send(...a); }); } }
    if (s === 0) close();
  }
  if (!TV) api.on('minimized', () => { if (!box.hidden && state === 1) send('pauseVideo'); });
  const skip = (n) => { at = Math.max(0, at + n); send('seekTo', at, true); };
  // Returns true when the key was used.
  function press(k) {
    if (box.hidden) return false;
    if (k === 'Back' || k === 'Escape') close();
    else if (k === 'Enter' || k === 'PlayPause' || k === ' ') send(state === 2 ? 'playVideo' : 'pauseVideo');
    else if (k === 'ArrowLeft' || k === 'Rewind') skip(-10);
    else if (k === 'ArrowRight' || k === 'Forward') skip(10);
    return true;
  }
  return { open, close, press, info: () => ({ open: !box.hidden, state, at, left: left.length, note: note.hidden ? '' : note.textContent }) };
})();

// Trailers that start by themselves behind a featured title or a title's page (Settings → Player, off to begin
// with). The player loads out of sight and only fades in once it's really playing; if it's slow or can't play,
// the picture simply stays. It's kept between titles, because giving it another video is much quicker than
// loading it again.
// In a slideshow, a title whose trailer is showing gets this long before the next one. The filling bar is the timer,
// so it carries on from where it is, only slower.
function trailerTurn(bar, on) {
  const a = bar?.getAnimations({ subtree: true }).find((x) => x.animationName);
  if (!a || on === a.playbackRate < 1) return;
  const left = a.effect.getComputedTiming().endTime - (a.currentTime || 0);
  a.playbackRate = on ? Math.min(0.99, Math.max(1, left) / 30000) : 1;
}
const Preview = (() => {
  const WAIT = 450;    // rest on a title this long before anything is fetched
  const CLEAN = 4300;  // YouTube shows its own title and buttons for this long (and again after any seek); it fades in once they've gone
  const GIVE_UP = 9000;
  const AWAY = 5 * 60000; // nobody has touched anything for this long: don't start another
  let box = null;
  let hold = null;     // told true while a trailer is showing, so a slideshow can wait
  let frame = null;
  let pic = null;
  let state = -1;
  let ids = [];
  let fit = null;
  let zooms = {};
  let zoom = 1;
  let lastUrl = '';
  let busy = false;    // loading or playing
  let shown = false;
  let since = 0;
  let played = 0;      // when it began to play, out of sight
  let turn = 0;
  let stopped = 0;
  let touched = Date.now();
  let startT, slowT, hello, watch, stillT;
  const TV = !!window.HomestandTV;
  let loud = false;    // whether this one can be heard; the next goes back to the setting
  let alone = false;   // focused: the trailer fills the window and everything else is out of the way
  let came = null;     // what was highlighted before that
  const ctl = h('div.tctl');
  const mode = () => App.settings?.autoTrailer || '';
  const tell = (m) => frame?.contentWindow?.postMessage(JSON.stringify(m), '*');
  const send = (func, ...args) => tell({ event: 'command', func, args });
  // Not while another window is being used, or this one is minimized. (A TV has only the one.)
  const inUse = () => !Sleep.over && (TV || document.hasFocus()); // and not to someone the sleep timer has just turned things off for
  let last = null;     // what it was asked to play, for when the viewer comes back
  let left = false;    // stopped, or not started, because they were away
  const may = () => {
    if (!inUse()) { left = true; return false; }
    if (!mode() || !box?.isConnected || document.hidden || Player.active() || Trailer.info().open || document.querySelector('dialog[open]')) return false;
    const d = document.querySelector('.details');
    if (d && !d.contains(box)) return false;
    const r = box.getBoundingClientRect();
    return r.height > 0 && Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) > r.height * 0.45 && getComputedStyle(box).visibility !== 'hidden';
  };
  // ---- the two buttons, there only while a trailer is showing ----
  const names = () => [alone ? ['exit', 'Exit focus', () => focus(false)] : ['full', 'Focus trailer', () => focus(true)], [loud ? 'vol' : 'mute', loud ? 'Mute' : 'Unmute', () => sound(!loud)]];
  // For the TV's own rows of buttons.
  const buttons = (make) => (shown && !alone ? names().map(([pic, name, fn], i) => make(pic, name, fn, i ? 'tsound' : 'tfocus')) : []);
  function paint() {
    if (!shown) { ctl.remove(); return; }
    if (TV) ctl.replaceChildren(...(alone ? [h('span', null, h('kbd', null, 'OK'), loud ? 'Mute' : 'Unmute'), h('span', null, h('kbd', null, 'Back'), 'Exit focus')] : [h('span', null, h('kbd', null, 'Play/Pause'), 'Focus trailer')]));
    else {
      const was = [...ctl.children].indexOf(document.activeElement);
      ctl.replaceChildren(...names().map(([pic, name, fn]) => h('button', { onclick: fn }, icon(pic, 18), name)));
      if (was >= 0) ctl.children[was].focus({ preventScroll: true });
    }
    if (ctl.parentElement !== box.parentElement) box.parentElement.append(ctl);
  }
  function sound(on) {
    loud = on;
    if (on) { send('unMute'); send('setVolume', Math.max(0, Math.min(100, App.settings.trailerVol || 30))); } else send('mute');
    paint();
    hold?.(true);
  }
  // The buttons fade while nothing is touched, so only the trailer is left.
  function wake() { ctl.classList.remove('still'); document.body.classList.remove('restful'); clearTimeout(stillT); if (alone) stillT = setTimeout(() => { ctl.classList.add('still'); document.body.classList.add('restful'); }, 2600); }
  function focus(on) {
    if (on === alone || (on && !shown)) return;
    if (on) came = document.activeElement;
    alone = on;
    box?.classList.toggle('alone', on);
    fit?.(on ? 1 : zoom); // focused, all of it is shown
    document.body.classList.toggle('focusing', on);
    paint();
    wake();
    if (!on) { if (came?.isConnected && !ctl.contains(came)) came.focus({ preventScroll: true }); came = null; }
    if (shown) hold?.(true);
  }
  // Returns true when the key was used.
  function press(k) {
    if (!alone) { if (TV && shown && k === 'PlayPause') { focus(true); return true; } return false; }
    wake();
    if (k === 'Escape' || k === 'Back' || k === 'PlayPause') focus(false);
    else if (k === 'm' || k === 'M' || (TV && k === 'Enter')) sound(!loud);
    else return TV || /^(Arrow|Page|Home|End)/.test(k);
    return true;
  }
  function drop() { clearInterval(hello); clearInterval(watch); pic?.remove(); pic = null; frame = null; }
  // Stops what's playing. gone: take the player away too, rather than keep it ready for the next title.
  function off(gone) {
    turn++;
    clearTimeout(startT);
    clearTimeout(slowT);
    clearInterval(hello);
    if (busy) { send('mute'); send('pauseVideo'); stopped = Date.now(); }
    busy = false;
    state = -1;
    box?.classList.remove('in');
    const was = shown;
    shown = false;
    focus(false);
    paint();
    if (was) hold?.(false);
    if (gone) drop();
  }
  function load(first) {
    const id = ids.shift();
    if (!id) { off(true); return; }
    state = -1;
    played = 0;
    busy = true;
    if (frame) send('loadVideoById', id);
    else {
      ({ el: pic, frame, fit } = trailerFrame(first, { allow: 'autoplay; encrypted-media', tabindex: '-1', 'aria-hidden': 'true' }));
      box.replaceChildren(pic);
      clearInterval(watch);
      watch = setInterval(check, 300);
    }
    zoom = zooms[id] || 1;
    fit(zoom);
    clearInterval(hello);
    hello = setInterval(() => tell({ event: 'listening', id: 1, channel: 'widget' }), 250);
    clearTimeout(slowT);
    slowT = setTimeout(() => { if (!played) off(true); }, GIVE_UP);
  }
  function check() {
    if (busy) {
      if (!may()) { off(!mode() || !box?.isConnected || !!Player.active()); return; }
      if (!shown && state === 1 && played && Date.now() - played >= CLEAN) {
        shown = true;
        box.classList.add('in');
        if (mode() === 'sound' && App.settings.trailerVol !== 0) sound(true); else { loud = false; paint(); hold?.(true); }
      }
    } else if (!box?.isConnected || Player.active() || Date.now() - stopped > 45000) drop();
  }
  // b: the empty layer to play in. it: { id, kind }.
  function on(b, it, wait) {
    // The slideshow carries on underneath an open title page; that page's trailer comes first.
    const d = document.querySelector('.details');
    if (d && !d.contains(b)) return;
    off(b !== box);
    box = b;
    hold = wait || null;
    last = { b, it, wait };
    left = false;
    if (!mode() || !it?.id || Date.now() - touched > AWAY) return;
    since = Date.now();
    const my = turn;
    startT = setTimeout(async () => {
      if (!may()) return;
      const r = await api.call('vod:trailer:auto', { id: it.id, kind: it.kind }).catch(() => null);
      if (my !== turn || !r?.ids.length || !may()) return;
      ids = [...r.ids];
      zooms = r.zoom || {};
      lastUrl = r.url;
      load(r.url);
    }, WAIT);
  }
  addEventListener('message', (e) => {
    if (!frame || !busy || e.source !== frame.contentWindow) return;
    let d;
    try { d = JSON.parse(e.data); } catch { return; }
    if (d.event === 'onError') { drop(); retry(); return; }
    const s = d.event === 'onStateChange' ? d.info : d.info?.playerState;
    if (!Number.isFinite(s) || s === state) return;
    state = s;
    if (s >= 0) clearInterval(hello);
    if (s === 1 && !played) { played = Date.now(); trailerQuiet(send); }
    if (s === 0) off();
  });
  // That one can't be played here: try the title's next trailer.
  function retry() {
    const id = ids[0];
    if (!id) { off(true); return; }
    load(lastUrl.replace(/[\w-]{6,20}(?=\?)/, id));
  }
  if (!TV) addEventListener('blur', () => setTimeout(() => { if (busy && !inUse()) check(); }, 50)); // the trailer itself being clicked isn't leaving
  if (!TV) addEventListener('focus', () => { touched = Date.now(); if (left && !busy && last?.b.isConnected) on(last.b, last.it, last.wait); });
  const touch = () => { touched = Date.now(); if (alone) wake(); };
  for (const n of ['pointermove', 'pointerdown', 'wheel', 'keydown']) addEventListener(n, touch, { passive: true, capture: true });
  return { on, off, touch, press, buttons, info: () => ({ focus: alone, loud, busy, shown, state, frame: !!frame, ms: Date.now() - since }) };
})();
