'use strict';
// The sleep timer: stops what's playing after a while, or when the episode ends. Used by the PC's player and the TV's.
const Sleep = (() => {
  const MIN = 60e3;
  let v = 0;      // minutes, 'end' for when this episode or film is over, or 0
  let at = 0;     // when it goes off
  let t;
  let told = false;
  const me = {
    over: false,  // it went off and nothing has been touched since
    choices: (ends) => [[0, 'Off'], ...[15, 30, 45, 60, 90, 120].map((n) => [n, n < 60 ? `${n} minutes` : n === 60 ? '1 hour' : n === 90 ? '1½ hours' : '2 hours']), ...(ends ? [['end', 'When this ends']] : [])],
    is: (x) => x === v,
    on: () => v !== 0,
    last: () => v === 'end',
    left: () => (at ? `${Math.max(1, Math.ceil((at - Date.now()) / MIN))} min left` : ''),
    set(x) {
      clearInterval(t);
      v = x;
      at = x > 0 ? Date.now() + x * MIN : 0;
      told = false;
      if (at) t = setInterval(tick, 1000);
      toast(!x ? 'Sleep timer off' : x === 'end' ? 'Stopping when this ends' : `Stopping in ${me.choices().find((c) => c[0] === x)[1]}`);
    },
    // Something has played to its end. True when that was to be the last.
    ended() { if (v !== 'end') return false; off(); return true; }
  };
  function off() { clearInterval(t); v = at = 0; me.over = true; }
  function tick() {
    const ms = at - Date.now();
    if (ms <= 0) { off(); if (Player.active()) Player.stop(); } else if (ms <= MIN && !told) { told = true; if (Player.active()) toast('Sleep timer: stopping in 1 minute'); }
  }
  for (const e of ['pointermove', 'pointerdown', 'keydown', 'wheel']) addEventListener(e, () => { me.over = false; }, { capture: true, passive: true });
  return me;
})();
window.Sleep = Sleep;
