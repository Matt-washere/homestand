'use strict';
// Trailers, played inside the app with YouTube's own embedded player. On a PC that player keeps its usual
// controls; on a TV the remote drives it: OK pauses, left and right skip, Back closes.
const Trailer = (() => {
  const TV = !!window.HomestandTV;
  const box = document.body.appendChild(h('section', { id: 'trailer', hidden: true, tabindex: '-1', 'aria-label': 'Trailer' }));
  const note = h('div.trnote', { hidden: true });
  let frame = null;
  let key = '';
  let left = []; // other trailers for this title, for when one can't be played here
  let state = -1; // YouTube's: 1 playing, 2 paused, 0 ended
  let at = 0;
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
    const next = h('iframe', { src: t, allow: 'autoplay; encrypted-media; fullscreen', title: 'Trailer' });
    if (frame) frame.replaceWith(next); else box.querySelector('.trpic').append(next);
    frame = next;
    // The player only reports back once it has been spoken to.
    clearInterval(hello);
    hello = setInterval(() => tell({ event: 'listening', id: 1, channel: 'widget' }), 400);
    clearTimeout(slow);
    slow = setTimeout(() => { if (state < 0) say(TV ? 'The trailer isn’t loading. Press Back to return.' : 'The trailer isn’t loading.'); }, 15000);
  }
  async function open(id, name, then) {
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
    if (s === 1) say('');
    if (s === 0) close();
  }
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
