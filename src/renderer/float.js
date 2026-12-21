'use strict';
// A small picture that can be dragged anywhere and resized from any corner, keeping its shape.
// Its place is kept as parts of the area it floats over, and is shared by Multiview and Picture in picture.
window.Float = (() => {
  const MIN = 0.14, MOST = 0.7;
  const load = () => { try { const f = JSON.parse(localStorage.floatBox); if ([f.x, f.y, f.w].every(Number.isFinite)) return f; } catch { /* first time */ } return { x: 0.7, y: 0.66, w: 0.28 }; };
  // shape: width over height. tall(w): the height, as a part of the area, for a width of w.
  const tall = (w, area, shape) => (w * area.clientWidth) / shape / area.clientHeight;
  function fit(f, area, shape) {
    let w = Math.min(MOST, Math.max(MIN, f.w));
    const t = tall(w, area, shape);
    if (t > 0.9) w *= 0.9 / t;
    return { x: Math.min(1 - w, Math.max(0, f.x)), y: Math.min(1 - tall(w, area, shape), Math.max(0, f.y)), w };
  }
  function put(el, shape) {
    const area = el.offsetParent || document.documentElement;
    if (!area.clientHeight) return;
    const f = fit(load(), area, shape);
    Object.assign(el.style, { left: f.x * 100 + '%', top: f.y * 100 + '%', width: f.w * 100 + '%', height: tall(f.w, area, shape) * 100 + '%' });
  }
  // on(): whether it floats right now
  function attach(el, on, shape) {
    for (const c of ['nw', 'ne', 'sw', 'se']) { const g = document.createElement('i'); g.className = 'fgrip ' + c; g.dataset.c = c; el.append(g); }
    let d = null;
    el.addEventListener('pointerdown', (e) => {
      if (!on() || e.button || e.target.closest('button, input')) return;
      const area = el.offsetParent || document.documentElement;
      d = { x: e.clientX, y: e.clientY, f: fit(load(), area, shape), area, c: e.target.dataset?.c || '', moved: false, id: e.pointerId };
      // A corner is right at the edge, so pulling it outwards leaves the picture at once: hold on to the pointer from the start.
      if (d.c) el.setPointerCapture(e.pointerId);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', done);
      window.addEventListener('pointercancel', done);
    });
    const move = (e) => {
      if (!d || e.pointerId !== d.id) return;
      if (!(e.buttons & 1)) { done(); return; } // let go somewhere that didn't tell us
      const px = e.clientX - d.x, py = e.clientY - d.y;
      if (!d.moved && Math.hypot(px, py) < 5) return;
      if (!d.moved) { d.moved = true; el.setPointerCapture(e.pointerId); el.classList.add('moving'); }
      const { f, area, c } = d;
      const dx = px / area.clientWidth, dy = py / area.clientHeight;
      let n;
      if (!c) n = { x: f.x + dx, y: f.y + dy, w: f.w };
      else {
        // The opposite corner stays where it is.
        const right = f.x + f.w, low = f.y + tall(f.w, area, shape);
        const room = Math.min(c.includes('w') ? right : 1 - f.x, (c.includes('n') ? low : 1 - f.y) / tall(1, area, shape));
        const w = Math.min(room, MOST, Math.max(MIN, f.w + (c.includes('w') ? -dx : dx)));
        n = { w, x: c.includes('w') ? right - w : f.x, y: c.includes('n') ? low - tall(w, area, shape) : f.y };
      }
      localStorage.floatBox = JSON.stringify(fit(n, area, shape));
      put(el, shape);
    };
    const done = (e) => {
      if (e && d && e.pointerId !== d.id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      if (d?.moved) {
        el.classList.remove('moving');
        // Letting go isn't a click on the picture.
        const eat = (x) => { x.stopPropagation(); x.preventDefault(); };
        window.addEventListener('click', eat, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', eat, true), 50);
      }
      d = null;
    };
  }
  return { load, put, attach };
})();
