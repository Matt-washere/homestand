'use strict';
// The player's side of a film that mpv plays (see src/main/film.js). To the player it's a remote, the way another device
// in the house is: it answers for the video element, and nothing is loaded into the page.
// o: { sp, video, root, full(): it fills the window, set(): what sound and picture should be like, cues(): an add-on's
//      subtitles or null, busy(on, why), playing(), ended(), failed(at, blind) }
function makeFilm(o) {
  const { sp, video, root } = o;
  const words = h('div.cues', { 'aria-hidden': 'true' });
  root.insertBefore(words, root.children[1]);
  let on = null;
  let busyT;
  const act = (...a) => { if (on?.n) api.call('film:do', a).catch(() => {}); };
  const which = (list, index) => { const n = list.findIndex((x) => x.index === index); return n < 0 ? null : { index, n: list[n].n ?? n }; };
  // -1 means the first one, as everywhere else in the player. Passed on as it is, mpv would play without any sound.
  const sound = (list, index) => which(list, index) || (list.length ? which(list, list[0].index) : null);
  const own = () => on.info.subs.find((s) => s.index === sp.sub);

  function remote(c) {
    return {
      time: () => (c.want != null ? c.want : c.at + (c.going ? (performance.now() - c.seen) / 1000 * video.defaultPlaybackRate : 0)),
      ahead: () => c.ahead,
      limits: () => ({ front: c.most || 60, back: 0 }),
      seek(t) { c.want = t; c.ahead = 0; wait(true, 'seek'); if (c.n) act('seek', t); else c.late = t; },
      play(go) { act('set', 'pause', !go); },
      changed() {
        if (sp.audio !== c.audio) { c.audio = sp.audio; act('track', 'audio', sound(c.info.audio, sp.audio)); }
        if (sp.sub !== c.sub) { c.sub = sp.sub; if (sp.sub >= 0 && sp.sub !== c.held) { c.held = sp.sub; c.text = ''; act('track', 'sub', which(c.info.subs, sp.sub)); } act('set', 'sub-visibility', own()?.type === 'image'); }
        write();
      }
    };
  }
  // A skip takes about a fifth of a second, so nothing is said about it unless it takes longer.
  function wait(yes, why) {
    clearTimeout(busyT);
    if (yes) busyT = setTimeout(() => { if (on) o.busy(true, why); }, 350); else o.busy(false);
  }
  async function open(info, { at = 0, audio = -1, sub = -1, ready = -1 }) {
    close();
    const c = on = { info, n: 0, at, seen: performance.now(), going: false, want: at || null, ahead: 0, most: 0, audio, sub, held: sub >= 0 ? sub : ready, // the subtitles mpv reads along, shown or not: turning those on takes no time
      text: '', shown: false, set: {} };
    Object.assign(sp, { src: info, wantPlay: true, audio, sub, quality: -1, tc: false });
    sp.textSub = sp.standby = -1;
    sp.lend(remote(c));
    o.busy(true, 'load');
    // Something it can't open, or never gets to: the page's own player has a go.
    c.slow = setTimeout(() => { if (on === c && !c.shown) giveUp(); }, 30000);
    const start = o.set();
    c.set = { ...start };
    try {
      const n = await api.call('film:open', { sid: info.sid, start: at, audio: sound(info.audio, audio), sub: which(info.subs, c.held), set: { ...start, 'sub-visibility': own()?.type === 'image' }, paused: !sp.wantPlay });
      if (on !== c) return;
      c.n = n;
      act('set', 'pause', !sp.wantPlay);
      if (c.late != null) act('seek', c.late);
      c.audio = audio;
      c.sub = sub;
      sp.remote.changed();
      sync();
    } catch { if (on === c) giveUp(); }
  }
  function giveUp(blind) {
    const at = sp.remote ? sp.remote.time() : 0;
    close();
    sp.remote = null;
    o.failed(at, blind);
  }
  // Sound, speed and how the picture fills the window: only what changed is passed on.
  function sync() {
    if (!on?.n) return;
    for (const [k, v] of Object.entries(o.set())) if (on.set[k] !== v) { on.set[k] = v; act('set', k, v); if (k === 'af') on.gain = 0; }
    gain();
  }
  function gain() { if (on?.shown && on.gain !== o.gain()) act('gain', on.gain = o.gain()); }
  api.on('film', (d) => {
    const c = on;
    if (!c || (c.n && d.n !== c.n)) return;
    if (d.started) { c.want = null; c.fresh = true; if (!c.shown) { c.shown = true; clearTimeout(c.slow); layout(); o.playing(); } c.gain = 0; gain(); wait(false); return; }
    if (d.end === 'blind') { giveUp(true); return; } // sound, but nothing on the screen
    if (d.end) {
      const at = c.want ?? c.at;
      // A connection that drops looks like the end, or like an error. Carry on from there, twice in a minute at most.
      if (c.shown && d.end !== 'gone' && c.info.duration - at > 60) {
        c.drops = (c.drops || []).filter((t) => performance.now() - t < 60000);
        if (c.drops.push(performance.now()) > 2) { giveUp(); return; }
        Object.assign(c, { want: at, going: false, ahead: 0 });
        wait(true, 'load');
        setTimeout(() => { if (on === c) act('again', c.want ?? c.at); }, c.drops.length * 1000);
        return;
      }
      if (d.end === 'eof') { c.going = false; o.ended(); } else giveUp();
      return;
    }
    if (d.at != null && (c.want == null || c.fresh)) { c.at = d.at; c.seen = performance.now(); }
    c.going = d.going && !d.waiting;
    c.ahead = d.ahead;
    if (d.full) c.most = Math.max(5, d.ahead);
    if (c.shown && c.want == null) wait(d.waiting && !d.going, 'load');
    c.text = d.text;
    write();
  });

  // ---- where the picture is ----
  let last = '';
  function layout() {
    if (!on?.shown) return;
    const full = o.full();
    let where = 'full';
    if (!full) {
      const r = video.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      where = r.width && root.contains(top) ? { x: r.left, y: r.top, width: r.width, height: r.height } : null; // something lies over it
    }
    sync();
    const key = JSON.stringify(where);
    if (key === last) return;
    const lifted = last === '"full"';
    last = key;
    // The page is see-through only while it's on the layer: after getting there, and until before it leaves.
    const go = () => api.call('film:place', where).catch(() => {});
    if (full) go().then(() => { if (on && last === '"full"') document.documentElement.classList.add('film'); });
    else if (!lifted) go(); // dragged about: straight away, or the picture trails behind
    else { document.documentElement.classList.remove('film'); requestAnimationFrame(() => requestAnimationFrame(() => { if (last === key) go(); })); }
  }
  setInterval(() => { if (on) { layout(); write(); } }, 100);

  // ---- moving and resizing the window by the page on top of it (see grab in src/main/film.js) ----
  const lifted = () => document.documentElement.classList.contains('film');
  let holding = false;
  const letGo = () => { if (holding) { holding = false; api.call('window:do', ['drop']); } };
  addEventListener('pointermove', (e) => { if (!e.buttons) letGo(); }, true); // the button came up where the page couldn't hear it
  function handle(el, edge) {
    el.addEventListener('pointerdown', (e) => { if (!lifted() || e.button) return; e.preventDefault(); el.setPointerCapture(e.pointerId); holding = true; api.call('window:do', ['grab', edge]); });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, letGo);
    for (const n of ['click', 'dblclick']) el.addEventListener(n, (e) => { if (lifted()) e.stopPropagation(); });
  }
  root.append(h('div.edges', null, ...['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((k) => { const el = h('i.' + k); handle(el, k); return el; })));
  for (const el of root.querySelectorAll('.pdrag, .wipdrag')) handle(el, '');
  root.querySelector('.pdrag').addEventListener('dblclick', () => { if (lifted()) api.call('window:do', ['max']); });

  // ---- subtitles: written by the page, so they look as chosen in Settings. Picture-based ones mpv draws. ----
  let written = '';
  const plain = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\{[^}]*\}/g, (m) => (/\\i1/.test(m) ? '<i>' : /\\i0/.test(m) ? '</i>' : '')).replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
  function write() {
    let l = [];
    const theirs = on?.shown && o.full() ? o.cues() : null;
    if (theirs) { const t = sp.time(); l = theirs.filter((c) => t >= c.s && t < c.e).map((c) => c.t); } else if (on?.shown && o.full() && on.sub >= 0 && on.text && own()?.type === 'text') l = [plain(on.text)];
    const key = l.join('\n\n');
    if (key === written) return;
    written = key;
    words.replaceChildren(...l.map((t) => h('div', null, h('span', null, new VTTCue(0, 1, t).getCueAsHTML()))));
  }
  function close() {
    if (!on) return;
    clearTimeout(on.slow);
    clearTimeout(busyT);
    on = null;
    last = '';
    write();
    document.documentElement.classList.remove('film');
    api.call('film:close').catch(() => {});
  }
  return { open, close, sync, layout, get on() { return !!on; } };
}
