'use strict';
// Tiny DOM helpers. Playlist text is untrusted, so everything goes through textContent.
// With several sound tracks, the English one: by its language tag, or by its name when the tag is missing.
// Commentary and described-video tracks are passed over. -1 when there's no choice to make.
function englishAudio(list) {
  if (!list || list.length < 2) return -1;
  const extra = /comment|descri|\bAD\b|narrat|isolated|music only/i;
  const tagged = (a) => /^(en|eng|english)$/i.test(a.lang || '');
  const named = (a) => (!a.lang || /^(und|unk|mis|zxx)$/i.test(a.lang)) && /\benglish\b|\beng\b|\ben\b/i.test(a.title || '');
  const pick = list.find((a) => tagged(a) && !extra.test(a.title || '')) || list.find((a) => named(a) && !extra.test(a.title || ''));
  return pick ? pick.index : -1;
}
// Whether subtitles come on by themselves. at: the sound track that's playing, -1 for the first.
function wantSubs(info, s, at) {
  if (s.subWhen === 'off') return false;
  if (s.subWhen !== 'foreign') return true;
  const a = info.audio.find((x) => x.index === at) || info.audio[0] || {};
  const lang = a.lang && !/^(und|unk|mis|mul|zxx)$/i.test(a.lang) ? a.lang : /\benglish\b|\beng\b/i.test(a.title || '') ? 'en' : '';
  if (!lang) return !!info.anime && !info.dub; // it doesn't say: only anime is likely to be in another language
  return ![s.subLang, s.subLang2].filter(Boolean).map(langName).includes(langName(lang));
}
function h(tag, props, ...kids) {
  const [t, ...cls] = tag.split('.');
  const el = document.createElement(t || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}

const ICONS = {
  home: 'M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5',
  sort: 'M4 6h10M4 12h7M4 18h4M17 4v16M13.5 16.5 17 20l3.5-3.5',
  live: 'M4 6h16v11H4zM8 21h8M12 17v4',
  guide: 'M4 5h16v14H4zM4 10h16M4 14.5h16M9.5 10v9',
  sports: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.5 5M17 6h3c0 3-1 5-3.5 5M12 14v4M9.5 18h5v3h-5z',
  sources: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  movies: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9.7h4M4 14.3h4M16 9.7h4M16 14.3h4',
  shows: 'M3 8h18v12H3zM8 3l4 5 4-5',
  cog: 'M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zM10.4 3h3.2l.5 2.5 1.8.8 2.1-1.4 2.2 2.2-1.4 2.1.8 1.8 2.4.5v3.1l-2.4.5-.8 1.8 1.4 2.1-2.2 2.2-2.1-1.4-1.8.8-.5 2.4h-3.2l-.5-2.4-1.8-.8L6 21.2 3.800 19l1.4-2.100-.8-1.800L2 14.600v-3.100l2.400-.5.8-1.800L3.800 7.100 6 4.900l2.100 1.400 1.800-.8z',
  pin: 'M12 21s7-6.200 7-11.500A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21zM12 7a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5.5M12 7.6v.1',
  lib: 'M4 10h16v10H4zM6 6.500h12M8 3.500h8',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  thumb: 'M7 10.500v9H3.500v-9zM7 10.500L11 3.500c1.500 0 2.500 1 2.500 2.500L13 9.500h5.500c1.200 0 2 1 1.800 2.200l-1.300 6c-.2 1-1 1.800-2 1.800H7',
  heart: 'M12 20S3.500 15 3.500 9a4.500 4.500 0 0 1 8.500-2 4.500 4.500 0 0 1 8.500 2c0 6-8.500 11-8.500 11z',
  clap: 'M3.500 10h17v10h-17zM3.500 10l-.7-3.500L19 3.300l.7 3.400zM8 5.500l2.500 3.200M13 4.500l2.500 3.200',
  grid: 'M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z',
  keys: 'M3 6h18v12H3zM6.500 9.500h.1M10 9.500h.1M14 9.500h.1M17.500 9.500h.1M7.500 14.500h9',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z',
  play: 'M7 4l13 8-13 8z',
  pause: 'M8 5v14M16 5v14',
  back10: 'M4 5v5h5M4.5 10a8 8 0 1 1-.5 5',
  fwd10: 'M20 5v5h-5M19.5 10a8 8 0 1 0 .5 5',
  vol: 'M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11',
  mute: 'M4 9v6h4l5 4V5L8 9zM17 9.5l5 5M22 9.5l-5 5',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  exit: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  close: 'M5 5l14 14M19 5L5 19',
  cc: 'M3 5h18v14H3zM10.5 10.2a2.4 2.4 0 1 0 0 3.6M17.5 10.2a2.4 2.4 0 1 0 0 3.6',
  list: 'M4 6h16M4 12h16M4 18h16',
  next: 'M5 4l11 8-11 8zM19 4v16',
  mini: 'M3 5h18v14H3zM12 12h7v5h-7z',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  up: 'M5 15l7-7 7 7',
  again: 'M20 12a8 8 0 1 1-2.4-5.7L20 8.5M20 4v4.5h-4.5',
  down: 'M5 9l7 7 7-7',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  check: 'M4 12.5l5.5 5.5L20 6.5',
  star: 'M12 3.5l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17.3l-5.4 2.9 1.1-6.1L3.2 9.9l6.1-.8z'
};
function icon(name, size = 20) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  s.classList.add('i', 'i-' + name);
  return s;
}

// Image that falls back to the title when the provider's artwork is missing or broken.
function art(src, text, cls) {
  const box = h('div.' + cls);
  const fail = () => { box.replaceChildren(h('span.noart', null, text)); };
  if (/^(https?:|data:image\/)/i.test(src || '')) box.append(h('img', { src, alt: '', decoding: 'async', loading: 'lazy', draggable: false, onerror: fail }));
  else fail();
  return box;
}

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const hms = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const p = (n) => String(n).padStart(2, '0');
  const hh = Math.floor(s / 3600);
  return (hh ? `${hh}:${p(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)) + ':' + p(s % 60);
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 4000);
}

// Scroll list that only keeps visible cells in the page, so 100,000 titles scroll like 100.
// aspect: cell height = width * aspect + height. single: one full-width column.
class VirtualGrid {
  constructor(host, { minW, height, gap = 14, aspect, fetch, render, empty, single, above }) {
    Object.assign(this, { host, minW, height, gap, aspect, fetch, render, empty, single, above }); // above: something that scrolls away with the cards
    this.pages = new Map();
    this.cells = new Map();
    this.total = null;
    this.gen = 0;
    this.PAGE = 60;
    this.inner = h('div.vinner', null, h('div.spin.inline'));
    host.replaceChildren(...[above, this.inner].filter(Boolean));
    this.onScroll = () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); };
    host.addEventListener('scroll', this.onScroll);
    this.ro = new ResizeObserver(() => { const was = this.cw; this.measure(); if (!window.HomestandTV || this.cw !== was) this.clear(); this.draw(); }); // on a TV a change of height keeps the highlighted card
    this.ro.observe(host);
    this.measure();
    this.load(0);
  }
  destroy() { this.gen++; this.dead = true; clearTimeout(this.againT); this.ro.disconnect(); this.host.removeEventListener('scroll', this.onScroll); }
  measure() {
    const w = this.inner.clientWidth;
    this.cols = this.single ? 1 : Math.max(1, Math.floor((w + this.gap) / (this.minW + this.gap)));
    this.cw = (w - this.gap * (this.cols - 1)) / this.cols;
    this.ch = this.aspect ? this.cw * this.aspect + this.height : this.height;
    if (this.total != null) this.inner.style.height = Math.ceil(this.total / this.cols) * (this.ch + this.gap) + 'px';
  }
  // How far down the cards it's scrolled.
  down() { return this.host.scrollTop - (this.above ? this.inner.getBoundingClientRect().top - this.host.getBoundingClientRect().top + this.host.scrollTop : 0); }
  clear() { for (const c of this.cells.values()) c.remove(); this.cells.clear(); }
  showEmpty() { this.clear(); this.inner.replaceChildren(h('div.empty', null, this.empty || 'Nothing here yet.')); }
  async load(p) {
    if (this.pages.has(p)) return;
    this.pages.set(p, null);
    const gen = this.gen;
    let r;
    try { r = await this.fetch(p * this.PAGE, this.PAGE); }
    catch (e) { if (gen === this.gen) { this.pages.delete(p); if (!this.missed) toast(e.message); this.again(); } return; }
    if (gen !== this.gen) return;
    this.missed = 0;
    this.pages.set(p, r.items);
    if (this.total == null) this.inner.replaceChildren();
    if (this.total !== r.total) { this.total = r.total; this.measure(); }
    if (!this.total) { this.showEmpty(); return; }
    for (let i = p * this.PAGE; i < (p + 1) * this.PAGE; i++) {
      const c = this.cells.get(i);
      if (c) { c.remove(); this.cells.delete(i); }
    }
    this.draw();
  }
  // A part that didn't come is asked for again, a little later each time. Otherwise the list would stay empty for good.
  again() {
    this.missed = (this.missed || 0) + 1;
    clearTimeout(this.againT);
    this.againT = setTimeout(() => { if (this.dead) return; if (this.total == null) this.load(0); else this.draw(); }, Math.min(10e3, 500 * 2 ** this.missed));
  }
  // Re-query in place (guide moved on, favorites changed) without losing the scroll position.
  async refresh() {
    const gen = ++this.gen;
    const row = Math.max(0, Math.floor(this.down() / (this.ch + this.gap)));
    const first = Math.floor(row * this.cols / this.PAGE);
    const r = await this.fetch(first * this.PAGE, this.PAGE).catch(() => null);
    if (this.dead) return;
    if (!r) { // what was being fetched before this was dropped, so ask for it again
      if (gen === this.gen) { for (const [p, l] of this.pages) if (!l) this.pages.delete(p); this.again(); }
      return;
    }
    if (gen !== this.gen && this.total != null) return; // a newer one is coming; with nothing on screen yet, this will do
    this.missed = 0;
    this.pages = new Map([[first, r.items]]);
    if (this.total == null) this.inner.replaceChildren();
    this.total = r.total;
    if (!this.total) { this.showEmpty(); return; }
    this.inner.querySelector('.empty')?.remove();
    this.measure();
    this.clear();
    this.draw();
  }
  draw() {
    if (!this.total || this.cw <= 0) return;
    const rh = this.ch + this.gap;
    const extra = window.HomestandTV && this.single ? 6 : 2; // on a TV, the rows a remote reaches next are ready before they're seen
    const y = this.down();
    const a = Math.max(0, Math.floor(y / rh) - extra) * this.cols;
    const b = Math.min(this.total, (Math.max(0, Math.ceil((y + this.host.clientHeight) / rh)) + extra) * this.cols);
    // Ask for the next page early too, so holding the button doesn't run into rows still loading.
    const ahead = Math.floor(Math.min(this.total - 1, b + this.PAGE / 2) / this.PAGE);
    if (!this.pages.has(ahead)) this.load(ahead);
    for (const [i, c] of this.cells) {
      if ((i < a || i >= b) && !c.contains(document.activeElement)) { c.remove(); this.cells.delete(i); }
    }
    for (let i = a; i < b; i++) {
      if (this.cells.has(i)) continue;
      const p = Math.floor(i / this.PAGE);
      const page = this.pages.get(p);
      if (!page) this.load(p);
      const item = page && page[i - p * this.PAGE];
      const cell = item ? this.render(item, i) : h('div.skel');
      Object.assign(cell.style, {
        position: 'absolute', width: this.cw + 'px', height: this.ch + 'px',
        left: (i % this.cols) * (this.cw + this.gap) + 'px', top: Math.floor(i / this.cols) * rh + 'px'
      });
      this.inner.append(cell);
      this.cells.set(i, cell);
    }
  }
}

// Anime episodes that aren't part of the story.
const FILLER = { filler: 'Filler', recap: 'Recap' };
const dubTag = (on) => on && h('span.filler.dubbed', { title: 'One of your add-ons has it with English sound' }, 'Dub available');
const fillerTag = (k) => FILLER[k] && h('span.filler.' + k, { title: k === 'filler' ? 'Not from the original manga, so it can be skipped' : 'Mostly goes over earlier episodes' }, FILLER[k]);

// The file's own subtitles to use for the first of these languages it has: all the dialogue, rather than only signs and songs.
function ownSub(subs, names, images) {
  const part = (s) => /\b(signs?|songs?|forced|commentary)\b/i.test(s.title || '');
  for (const n of names) {
    const l = subs.filter((s) => (images || s.type === 'text') && !s.forced && (langName(s.lang) || 'Unknown') === n);
    if (l.length) return l.find((s) => !part(s)) || l[0];
  }
  return null;
}

// The year a season started, or '' when its episodes have no dates.
function seasonYear(eps, n) {
  const at = Math.min(...eps.filter((e) => e.s === n && e.at > 0).map((e) => e.at));
  return n > 0 && Number.isFinite(at) ? String(new Date(at).getUTCFullYear()) : '';
}
