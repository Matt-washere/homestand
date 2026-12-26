'use strict';
// Puts an add-on's sources in the order most people would pick them. best(): the best picture, from files neither
// squeezed nor huge, in the add-on's own order where they're alike. easy(): picture, people and size weighed against
// each other, so a big 4K copy comes after a sensible 1080p one. (No \p{…} here: the TV's Node can't load a file with one in it.)
const { sizeIn } = require('./ahead');

const NOT_READY = /⏳|⬇|\bdownload|\buncached\b|\bnot cached\b/i;
const CAMERA = /\b(cam(rip)?|hd-?cam|hd-?ts|telesync|telecine|hd-?tc|screener|scr)\b/i;
// Points for the picture, and the size in GB of an hour below which one that sharp has been squeezed too hard to look it.
const SHARP = [[/\b(2160p?|4k|uhd)\b/i, 3.6, 3], [/\b1440p?\b/i, 3.3, 2], [/\b(1080[pi]?|fhd)\b/i, 3, 1.2], [/\b(720p?|hd)\b/i, 1.6, 0.5], [/\b(576|540|480|360)p?\b|\b(sd|dvd-?rip)\b/i, 0, 0.2]];
const FREE = 1.2;   // GB an hour that cost nothing; every doubling after that counts against a file
const TV = !!process.env.HOMESTAND_SLIM; // hardly any TV box has a chip for AV1
// Some add-ons write in the bold and slanted letters meant for formulas. (normalize() can't be relied on in the TV's Node.)
const plain = (t) => String(t).replace(/[\u{1D400}-\u{1D6A3}\u{1D7CE}-\u{1D7FF}]/gu, (c) => { const n = c.codePointAt(0); if (n >= 0x1D7CE) return String((n - 0x1D7CE) % 10); const k = (n - 0x1D400) % 52; return String.fromCharCode(k < 26 ? 65 + k : 71 + k); });

// How many are sharing it, which is the only measure of popularity add-ons give. -1 when it isn't said.
function users(text) {
  const m = /(?:👤|👥|🌱|\bseed(?:er)?s?\b\s*:?)\s*(\d[\d,]*)/iu.exec(text) || /(\d[\d,]*)\s*seed(?:er)?s?\b/i.exec(text);
  return m ? +m[1].replace(/,/g, '') : -1;
}
// hours: roughly how long it runs, as a film's file is bigger than an episode's for the same picture
function score({ how, name = '', text = '', file = '', size = 0 }, hours = 1) {
  name = plain(name);
  text = plain(text);
  const all = `${name}\n${file}\n${text}`;
  const sharp = SHARP.find(([re]) => re.test(name)) || SHARP.find(([re]) => re.test(`${file}\n${text}`));
  let n = sharp ? sharp[1] : 1;
  const gb = (size || sizeIn(text) || sizeIn(name)) / 1e9 / hours;
  const least = sharp ? sharp[2] : 0.5;
  if (gb) n -= 0.6 * Math.max(0, Math.log2(gb / FREE)) + 1.2 * Math.min(3, Math.max(0, Math.log2(least / gb)));
  else n -= 1; // unknown: about what a middling file loses
  const u = users(all);
  if (u > 0) n += 0.5 * Math.log10(1 + u);
  if (CAMERA.test(all)) n -= 5;
  if (TV && /\bav1\b/i.test(all)) n -= 1.5;
  if (NOT_READY.test(name)) n -= 4; // would have to be fetched first
  return how === 'play' ? n : n - 100;
}
// The rest of what tells copies of the same sharpness apart. least: GB an hour under which it's squeezed too hard.
const FLOOR = { 4: 2, 3: 1.4, 2: 0.9, 1: 0.45, 0: 0.2 };
const ENGLISH = /\u{1F1EC}\u{1F1E7}|\u{1F1FA}\u{1F1F8}|\benglish\b|\beng?\b|\bmulti\b|\bdual\b/iu;
const TONGUE = /[\u{1F1E6}-\u{1F1FF}]{2}|\b(hindi|tamil|telugu|polish|russian|french|german|italian|spanish|latino|castellano|portuguese|turkish|arabic|ukrainian|truefrench|vostfr|dublado|lektor)\b/iu;
function facts({ how, name = '', text = '', file = '', size = 0 }, hours = 1) {
  name = plain(name);
  text = plain(text);
  const all = `${name}\n${file}\n${text}`;
  const at = SHARP.findIndex(([re]) => re.test(name));
  const i = at >= 0 ? at : SHARP.findIndex(([re]) => re.test(`${file}\n${text}`));
  const tier = i < 0 ? 0.5 : 4 - i; // 4: 4K, 3: 1440p, 2: 1080p, 1: 720p, 0: less
  const bytes = size || sizeIn(text) || sizeIn(name);
  const gb = bytes / 1e9 / hours;
  const floor = FLOOR[Math.floor(tier)];
  const u = users(all);
  // Told only in other languages, a cinema recording, 3D side by side, not there yet, no chip for it, or far too small to be what it says.
  const long = /⏱\uFE0F?\s*(?:(\d+)h:?\s*)?(\d+)m/u.exec(text);
  const poor = how !== 'play' || /\b(trailer|sample)\b|трейлер/i.test(all) || (long && (+long[1] || 0) * 60 + +long[2] < hours * 20) || CAMERA.test(all) || /\b(3d|h-?sbs|half-?ou|h-?ou)\b/i.test(all) || NOT_READY.test(name) || (TV && /\bav1\b/i.test(all)) || (gb > 0 && gb < floor * 0.4) || (TONGUE.test(text) && !ENGLISH.test(all));
  const fit = (gb ? -0.6 * Math.max(0, Math.log2(gb / floor)) - 1.2 * Math.max(0, Math.log2(floor / gb)) : -1.5) + (u > 0 ? 0.5 * Math.log10(1 + u) : 0);
  return { tier, bytes, u, poor, fit };
}
// GB an hour between which a copy that sharp looks as it should: less has been squeezed, more is weight nobody sees. TVs get lighter ones.
const IDEAL = TV ? { 4: [4, 14], 3: [3, 9], 2: [1.8, 7], 1: [0.8, 3], 0: [0.3, 1.5] } : { 4: [7.5, 30], 3: [4, 16], 2: [3, 13], 1: [1.2, 5], 0: [0.4, 2] };
// How good it should look: its sharpness, less for being squeezed (a 4K one at half the least it needs falls behind a good 1080p) or huge.
function looks({ tier, bytes }, hours) {
  const gb = bytes / 1e9 / hours;
  if (!gb) return tier - 1;
  const [least, most] = IDEAL[Math.floor(tier)];
  return tier - 2.2 * Math.max(0, Math.log2(least / gb)) - Math.max(0, Math.log2(gb / most));
}
// The best looking first, and between ones that should look alike, the add-on's own order. Three of those, then a good one
// that's a step less sharp in case they're too much for the connection, then the rest.
function best(list, hours = 1) {
  const all = list.map((x, i) => { const f = facts(x, hours); return { x, i, n: score(x, hours), ...f, look: Math.round(looks(f, hours) * 2) / 2 }; });
  const good = all.filter((a) => !a.poor).sort((p, q) => q.look - p.look || p.i - q.i);
  const lead = [];
  for (const a of good) {
    if (lead.length >= 3) break;
    if (a.bytes && lead.some((b) => b.tier === a.tier && Math.abs(b.bytes - a.bytes) < a.bytes * 0.01)) continue; // the same file, found again elsewhere
    lead.push(a);
  }
  const down = lead.length && good.find((a) => a.tier < Math.min(...lead.map((b) => b.tier)));
  if (down) lead.push(down);
  const rest = [...good.filter((a) => !lead.includes(a)), ...all.filter((a) => a.poor).sort((a, b) => b.n - a.n || a.i - b.i)];
  return [...lead, ...rest].map(({ x }) => x);
}
// A lighter copy to go on with when the one playing stutters: as sharp in a clearly smaller file, or else a step less sharp.
// now: the one playing, as listed. bytes: its real size, when known. down: that has been tried, so go a step down.
function lighter(list, now, hours, bytes, down) {
  const me = facts(now, hours);
  const size = bytes || me.bytes;
  const ok = list.filter((x) => x !== now).map((x, i) => ({ x, i, ...facts(x, hours) })).filter((a) => !a.poor && a.bytes && (!size || a.bytes < size * 0.65));
  const top = (l) => l.sort((a, b) => b.fit - a.fit || a.i - b.i)[0];
  const same = down ? null : top(ok.filter((a) => a.tier === me.tier));
  if (same) return same;
  const under = ok.filter((a) => a.tier < me.tier && a.tier >= 1);
  return under.length ? top(under.filter((a) => a.tier === Math.max(...under.map((b) => b.tier)))) : null;
}
// What to try after copies that wouldn't open (tried): no sharper than the last of those and not much bigger, as that may
// have been chosen for a reason, then whatever else there is. Never one that would have to be fetched first.
function after(list, tried, hours) {
  const bad = list.filter((x) => tried.has(x.file || x.text || x.name));
  const ok = best(list.filter((x) => !bad.includes(x)), hours).filter((x) => !facts(x, hours).poor);
  const was = bad.length && facts(bad[bad.length - 1], hours);
  const like = was && ok.filter((x) => { const f = facts(x, hours); return f.tier <= was.tier && (!was.bytes || !f.bytes || f.bytes < was.bytes * 1.4); });
  const same = like && like.filter((x) => facts(x, hours).tier === was.tier);
  return (same && same[0]) || (like && like[0]) || ok[0] || null;
}
// Equal ones stay in the add-on's own order.
const easy = (list, hours) => list.map((x, i) => ({ x, i, n: score(x, hours) })).sort((a, b) => b.n - a.n || a.i - b.i).map(({ x }) => x);
module.exports = { best, easy, lighter, after, facts, score, users };
