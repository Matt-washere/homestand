'use strict';
// Picture in picture: a second stream in a small window over whatever is playing, or over the app.
// The main player keeps everything it can do; this one can be moved, resized, heard, swapped with it, or closed.
(() => {
  if (window.HomestandTV) return;
  const SHAPE = 16 / 9;
  let cur = null;      // { ref, meta, sid, gen }
  let gen = 0;
  let picking = false;
  let heard = false;
  const video = h('video', { disablePictureInPicture: true });
  const state = h('div.pipstate');
  const name = h('span.pipname');
  const act = (label, fn, text) => h('button', { title: label, 'aria-label': label, onclick: (e) => { e.stopPropagation(); fn(); } }, text);
  const soundB = act('Hear this one instead', () => hear(!heard), '\u{1F507}');
  const box = h('div.pip', { hidden: true, ondblclick: (e) => { e.stopPropagation(); swap(); } }, video, state, name,
    h('div.piptools', null, soundB, act('Swap with the big picture (double-click)', () => swap(), 'Swap'), act('Show something else here', () => choose(), 'Change'), act('Close (I)', () => close(), icon('close', 14))));
  document.body.append(box);
  Float.attach(box, () => true, SHAPE);
  const place = () => { if (!box.hidden) Float.put(box, SHAPE); };
  window.addEventListener('resize', place);

  const say = (...x) => state.replaceChildren(...x);
  const sp = new StreamPlayer(video, {
    busy: (b) => { if (cur) say(...(b ? [h('div.spin')] : [])); },
    error: (msg) => failed(msg),
    ended: () => say(h('b', null, 'Finished')),
    playing: () => say()
  });
  function failed(msg) {
    if (!cur) return;
    const c = cur;
    say(h('b', null, "Couldn't play this"), h('small', null, msg), h('button.btn', { onclick: (e) => { e.stopPropagation(); open(c.ref, c.meta, 0); } }, 'Try again'));
  }

  // ---- choosing ----
  const banner = h('div.mxpick', { hidden: true }, h('b', null, 'Picture in picture'), h('span', null, 'Choose a channel, game, movie or episode for the small window. Esc cancels.'), h('button.btn', { onclick: () => endPick(true) }, 'Cancel'));
  document.body.append(banner);
  function choose() {
    if (!Player.active() || window.Multiview?.state.on) return;
    picking = true;
    banner.hidden = false;
    wasFs = Player.isFull() && document.body.classList.contains('fs');
    if (Player.isFull()) Player.shrink();
  }
  let wasFs = false;
  function endPick(back) {
    if (!picking) return;
    picking = false;
    banner.hidden = true;
    for (const e of document.querySelectorAll('.details, .more')) e.remove();
    if (back && Player.active()) { full(); if (wasFs) api.call('fullscreen', true); }
    wasFs = false;
  }
  const play = Player.play;
  Player.play = (ref, meta, start) => {
    if (!picking) return play(ref, meta, start);
    endPick(true);
    if (ref.id === Player.active()?.ref.id) { toast("That's already playing"); return undefined; }
    return open(ref, meta || {}, start);
  };
  const full = Player.full;
  Player.full = () => { if (picking) { endPick(true); return undefined; } return full(); };

  // Clicking the shrunken player while choosing means never mind.
  document.getElementById('player').addEventListener('click', (e) => { if (picking && !e.target.closest('button')) endPick(false); }, true);

  // ---- watching ----
  async function open(ref, meta, start) {
    const my = ++gen;
    shut();
    cur = { ref, meta, sid: null };
    box.hidden = false;
    name.textContent = meta.title || '';
    place();
    say(h('div.spin'));
    hear(false);
    try {
      const info = await api.call('pip:open', ref);
      if (my !== gen) { api.call('pip:close', info.sid).catch(() => {}); return; }
      cur.sid = info.sid;
      info.subs = [];
      sp.load(info, { start: start || 0, audio: englishAudio(info.audio), sdr: !App.settings.hdr, tile: true });
    } catch (e) { if (my === gen) failed(e.message === 'PICK_SOURCE' ? 'Choose a source for it first.' : e.message); }
  }
  function shut() {
    sp.stop();
    const sid = cur?.sid;
    cur = null;
    return sid ? api.call('pip:close', sid).catch(() => {}) : Promise.resolve();
  }
  function close() {
    gen++;
    hear(false);
    box.hidden = true;
    return shut();
  }
  let was = false; // whether the big picture was already silent
  function hear(on) {
    if (on !== heard) {
      if (on) was = Player.video.muted;
      heard = true; // so the player doesn't take this for the viewer's own choice
      Player.video.muted = on ? true : was;
    }
    heard = on;
    video.muted = !on;
    video.volume = Math.min(1, +(localStorage.vol ?? 1));
    box.classList.toggle('heard', on);
    soundB.textContent = on ? '\u{1F50A}' : '\u{1F507}';
    soundB.title = on ? 'Hear the big picture again' : 'Hear this one instead';
  }
  async function swap() {
    if (!cur) return;
    const small = { ...cur, at: cur.ref.kind === 'live' ? 0 : sp.time() };
    const a = Player.active();
    const big = a && { ref: a.ref, meta: a.meta, at: a.ref.kind === 'live' ? 0 : Player.sp.time() };
    await close(); // first, so the provider never sees a third stream
    const my = gen;
    await play(small.ref, small.meta, small.at);
    if (big && my === gen && Player.active()?.ref.id === small.ref.id) open(big.ref, big.meta, big.at);
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && picking && !document.querySelector('.details, dialog[open]')) { e.preventDefault(); e.stopPropagation(); endPick(true); }
  }, true);
  window.Pip = { toggle: () => (cur ? close() : choose()), choose, open, close, swap, hear, heard: () => heard, active: () => cur, sp, video, box, picking: () => picking };
})();
