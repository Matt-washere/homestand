'use strict';
// What the player screens on the PC and the TV show while the picture waits, and working out where a picture really is.

// After a jump: the frame it was made from, with the title's own lettering gently growing and shrinking over it.
// When the video is held up for any other reason: the same still frame, with the ordinary wheel.
// The TV's player keeps its last frame on screen by itself, so there only the lettering is needed.
function makeWaiting(video, spin) {
  const still = h('canvas.still', { hidden: true });
  const logo = h('div.plogo', { hidden: true, 'aria-hidden': 'true' });
  let fresh = true; // a picture from the new place has been shown
  let timer;
  // art: the lettering as an image. Without one, or until it has loaded, the name is written out.
  function title(art, name) {
    const words = h('b', null, name || '');
    logo.replaceChildren(words);
    if (!art) return;
    const im = h('img', { src: art, alt: '', draggable: false });
    im.onload = () => { if (logo.contains(words)) logo.replaceChildren(im); };
  }
  // Called just before the video is swapped for one starting elsewhere. part: the piece of the picture in use, when it's cropped.
  function hold(part) {
    clearTimeout(timer);
    if (!video.videoWidth || video.readyState < 2) return; // nothing to copy: keep the one already up
    const c = part || { l: 0, t: 0, w: 1, h: 1 };
    const w = video.videoWidth * c.w;
    const k = Math.min(1, 1920 / w);
    still.width = Math.round(w * k);
    still.height = Math.round(video.videoHeight * c.h * k);
    still.getContext('2d').drawImage(video, video.videoWidth * c.l, video.videoHeight * c.t, w, video.videoHeight * c.h, 0, 0, still.width, still.height);
    still.hidden = false;
    fresh = false;
    setTimeout(() => video.requestVideoFrameCallback(() => { fresh = true; if (!timer) return; drop(); }), 0);
  }
  function drop() { clearTimeout(timer); timer = null; still.hidden = true; }
  function busy(on, why) {
    const jump = on && why === 'seek' && !!logo.firstChild;
    logo.hidden = !jump;
    spin.hidden = !on || jump;
    clearTimeout(timer);
    timer = null;
    if (on || still.hidden) return;
    if (fresh) drop(); else timer = setTimeout(drop, 1200); // normally the new picture's first frame takes it down
  }
  return { still, logo, title, hold, busy, clear: () => { drop(); logo.hidden = true; } };
}

// Old shows are often stored with black bars as part of the picture, so filling the screen with the whole picture changes
// nothing. This looks for bars that are there every time, and says which part of the picture is left without them.
// px: RGBA pixels. Returns { l, t, r, b } in lines of black from each side, or null when it's too dark to tell.
function blackEdges(px, w, h) {
  const lit = (x, y) => { const i = (y * w + x) * 4; return px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 > 22; };
  let bright = 0;
  for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) if (lit(x, y)) bright++;
  if (bright < w * h / 9 * 0.12) return null;
  const col = (x) => { let n = 0; for (let y = 0; y < h; y++) if (lit(x, y)) n++; return n > h * 0.02; };
  const row = (y) => { let n = 0; for (let x = 0; x < w; x++) if (lit(x, y)) n++; return n > w * 0.02; };
  const e = { l: 0, t: 0, r: 0, b: 0 };
  while (e.l < w / 2 && !col(e.l)) e.l++;
  while (e.r < w / 2 && !col(w - 1 - e.r)) e.r++;
  while (e.t < h / 2 && !row(e.t)) e.t++;
  while (e.b < h / 2 && !row(h - 1 - e.b)) e.b++;
  return e;
}
class BarFinder {
  constructor() { this.canvas = document.createElement('canvas'); this.reset(); }
  reset() { this.seen = 0; this.min = null; }
  // The part in use as { l, t, w, h } from 0 to 1, or null for all of it.
  // pic: a picture of the video, when it isn't in the page itself.
  look(video, pic = video) {
    const w = 320;
    const h = Math.round(w * video.videoHeight / video.videoWidth);
    if (!(h > 20) || video.readyState < 2) return this.part();
    Object.assign(this.canvas, { width: w, height: h });
    const g = this.canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(pic, 0, 0, w, h);
    const e = blackEdges(g.getImageData(0, 0, w, h).data, w, h);
    if (!e) return this.part();
    this.size = { w, h };
    this.seen++;
    // A dark scene can look like wider bars than there are, so the narrowest seen is the one to believe.
    this.min = this.min ? { l: Math.min(this.min.l, e.l), t: Math.min(this.min.t, e.t), r: Math.min(this.min.r, e.r), b: Math.min(this.min.b, e.b) } : e;
    return this.part();
  }
  part() {
    if (this.seen < 2) return null;
    const { w, h } = this.size;
    // Bars come in pairs. One dark side alone is part of the scene.
    const x = Math.min(this.min.l, this.min.r), y = Math.min(this.min.t, this.min.b);
    const l = x > w * 0.02 ? (x + 1) / w : 0, t = y > h * 0.02 ? (y + 1) / h : 0;
    return l || t ? { l, t, w: 1 - 2 * l, h: 1 - 2 * t } : null;
  }
}
