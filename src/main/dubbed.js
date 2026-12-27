'use strict';
// Is an anime episode out with English sound? A dub often comes weeks after the episode, and nobody keeps an open list of
// which are out, so this goes by what the viewer's own add-ons offer. Their labels can't simply be believed: made-up
// "BluRay, Dual Audio" files are listed the day an episode airs, and "Dual Audio" may mean Russian or Spanish.
const fs = require('fs');
const store = require('./store');
const DAY = 86400e3;

const SAYS = /\beng(lish)?[ ._-]?dub(bed)?\b|\bdub(bed)?[ ._-]?eng(lish)?\b|\beng(lish)?\s?[/&+]\s?(jpn?|jap|japanese)[ ._-]?dub/i; // says so outright
const TWO = /\b(dual|multi)[ ._-]?audio\b/i; // English is the usual second language, but not always
const OTHER = /[\u0400-\u04FF]|\b(vf|vff|french|truefrench|hindi|tamil|telugu|spanish|latino|castellano|portuguese|dublado|german|italian|polish|russian|turkish|arabic)[ ._-]*(dub|audio|vf|sub|\))/i;
// AIOStreams lists the audio languages after a globe, up to the subtitles' sign.
function foreign(text) {
  if (OTHER.test(text)) return true;
  const g = /🌐([^📝\n]*)/u.exec(text);
  return !!g && /[\u{1F1E6}-\u{1F1FF}]{2}|💃|🌎/u.test(g[1]) && !/\u{1F1EC}\u{1F1E7}|\u{1F1FA}\u{1F1F8}/u.test(g[1]);
}
// list: the sources, { name, text, file }. at: when the episode came out. One that says it outright will do, or two
// different ones with a second language.
function said(list, at, now = Date.now()) {
  const some = new Set();
  for (const s of list) {
    const t = [s.name, s.text, s.file].filter(Boolean).join('\n');
    if (at && now - at < 45 * DAY && /\b(blu-?ray|bdrip|bdremux)\b/i.test(t)) continue; // no disc is out this soon
    if (SAYS.test(t)) return true;
    if (TWO.test(t) && !foreign(t)) some.add(t.toLowerCase().replace(/[^a-z]+/g, ' ').slice(0, 200));
  }
  return some.size > 1;
}

// Remembered, so an episode is hardly ever asked about twice: episode -> when a dub was found, which never changes back,
// or minus when none was.
let kept = null;
const all = () => kept || (kept = (() => { try { return JSON.parse(fs.readFileSync(store.file('dubbed.json'), 'utf8')) || {}; } catch { return {}; } })());
let saving = null;
function keep(id, yes) {
  const k = all();
  k[id] = yes ? Date.now() : -Date.now();
  for (const x of Object.keys(k).sort((a, b) => Math.abs(k[b]) - Math.abs(k[a])).slice(4000)) delete k[x];
  clearTimeout(saving);
  saving = setTimeout(() => fs.promises.writeFile(store.file('dubbed.json'), JSON.stringify(k)).catch(() => {}), 1500);
}
// What's known already: true, false, or undefined when it has to be asked. A new episode is looked at again after a few hours.
function known(id, at, now = Date.now()) {
  const v = all()[id];
  if (v > 0) return true;
  return v && now + v < (at && now - at < 60 * DAY ? 4 / 24 : 14) * DAY ? false : undefined;
}

const proved = new Map(); // add-on -> how often it had the proof: those are asked first
const resting = new Map(); // add-on -> until when it's left alone, after it failed or was too busy
// vod: where the sources come from. One add-on at a time, and no more once there's proof: most ask a debrid service in turn,
// and those only take so many questions. null: couldn't tell.
async function look(vod, ref, at) {
  const have = known(ref.id, at);
  if (have !== undefined) return have;
  const who = (await vod.streamers(ref)).sort((a, b) => (proved.get(b.id) || 0) - (proved.get(a.id) || 0));
  const got = [];
  let failed = !who.length;
  for (const a of who) {
    if ((resting.get(a.id) || 0) > Date.now()) { failed = true; continue; }
    let t;
    const l = await Promise.race([vod.offers({ addon: a.id, ref }).catch(() => null), new Promise((ok) => { t = setTimeout(ok, 12e3, null); })]);
    clearTimeout(t);
    if (!l) { failed = true; resting.set(a.id, Date.now() + 10 * 60e3); continue; }
    got.push(...l);
    if (said(got, at)) { proved.set(a.id, (proved.get(a.id) || 0) + 1); keep(ref.id, true); return true; }
  }
  if (failed) return null;
  keep(ref.id, false);
  return false;
}
module.exports = { said, look, known };
