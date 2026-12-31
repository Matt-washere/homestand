'use strict';
// How add-on sources are listed: which ones, in what order, and what each says. Reads the details out of whatever text an
// add-on sends, so nothing is asked of the add-ons. With no setup made, sources stay exactly as the add-on wrote them.
// Shared with the engine (vod.js), so no \p{…} here: the TV's Node can't load a file with one in it.
const Looks = (() => {
  // ---- reading a source ----
  // Some add-ons write in the letters meant for formulas, or in small capitals.
  const SMALL = { ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm', ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ʀ: 'r', ꜱ: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z' };
  const plain = (t) => String(t || '').replace(/[\u{1D400}-\u{1D6A3}\u{1D7CE}-\u{1D7FF}]/gu, (c) => {
    const n = c.codePointAt(0);
    if (n >= 0x1D7CE) return String((n - 0x1D7CE) % 10);
    const k = (n - 0x1D400) % 52;
    return String.fromCharCode(k < 26 ? 65 + k : 71 + k);
  }).replace(/[ᴀ-ᴢɢɪɴʀʏʙʜʟꜰꜱ]/g, (c) => SMALL[c] || c);
  // name: [short, countries whose flag stands for it, words used in file names]
  const LANGS = {
    English: ['EN', 'GB US AU CA', 'english|eng'], Spanish: ['ES', 'ES', 'spanish|castellano|esp|spa'], French: ['FR', 'FR', 'french|truefrench|vff|vfq|fre'], German: ['DE', 'DE', 'german|deutsch|ger'], Italian: ['IT', 'IT', 'italian|ita'],
    Portuguese: ['PT', 'PT BR', 'portuguese|dublado|por'], Japanese: ['JA', 'JP', 'japanese|jpn|jap'], Korean: ['KO', 'KR', 'korean|kor'], Chinese: ['ZH', 'CN TW HK', 'chinese|mandarin|cantonese|chi'], Hindi: ['HI', 'IN', 'hindi|hin'], Russian: ['RU', 'RU', 'russian|rus'],
    Latino: ['LAT', 'MX', 'latino'], Tamil: ['TA', '', 'tamil|tam'], Telugu: ['TE', '', 'telugu|tel'], Polish: ['PL', 'PL', 'polish|lektor|pldub'], Dutch: ['NL', 'NL', 'dutch'], Turkish: ['TR', 'TR', 'turkish'], Arabic: ['AR', 'SA AE EG', 'arabic|ara'], Ukrainian: ['UK', 'UA', 'ukrainian|ukr'],
    Czech: ['CS', 'CZ', 'czech|cze'], Hungarian: ['HU', 'HU', 'hungarian|hun'], Romanian: ['RO', 'RO', 'romanian'], Greek: ['EL', 'GR', 'greek'], Hebrew: ['HE', 'IL', 'hebrew'], Swedish: ['SV', 'SE', 'swedish'], Norwegian: ['NO', 'NO', 'norwegian'], Danish: ['DA', 'DK', 'danish'], Finnish: ['FI', 'FI', 'finnish'],
    Thai: ['TH', 'TH', 'thai'], Vietnamese: ['VI', 'VN', 'vietnamese'], Indonesian: ['ID', 'ID', 'indonesian'], Malay: ['MS', 'MY', 'malay'], Persian: ['FA', 'IR', 'persian'], Bulgarian: ['BG', 'BG', 'bulgarian'], Serbian: ['SR', 'RS', 'serbian'], Croatian: ['HR', 'HR', 'croatian'], Lithuanian: ['LT', 'LT', 'lithuanian'], Slovak: ['SK', 'SK', 'slovak']
  };
  const FLAG = {};
  for (const [n, [, f]] of Object.entries(LANGS)) for (const c of f.split(' ')) if (c) FLAG[c] = n;
  const WORD = Object.entries(LANGS).map(([n, [, , w]]) => [n, new RegExp(`(^|[^a-z])(${w})(?![a-z])`, 'i')]);
  const flags = (t) => {
    const out = [];
    for (const m of t.matchAll(/[\u{1F1E6}-\u{1F1FF}]{2}|💃/gu)) {
      const n = m[0] === '💃' ? 'Latino' : FLAG[[...m[0]].map((c) => String.fromCharCode(c.codePointAt(0) - 0x1F1E6 + 65)).join('')];
      if (n && !out.includes(n)) out.push(n);
    }
    return out;
  };
  const words = (t) => WORD.filter(([, re]) => re.test(t)).map(([n]) => n);
  const DUAL = /\b(dual|multi)([ ._-]?audio)?\b/i;
  // The languages of the sound, never of the subtitles. [] when it isn't said.
  function sound(text, file) {
    for (const l of text.split('\n')) {
      const g = /(?:🌐|🗣|🔊)([^📝💬\n]*)/u.exec(l); // AIOStreams: the sound after a globe, subtitles after a pencil
      const said = g && (flags(g[1]).length ? flags(g[1]) : /🌐|🗣/u.test(l) ? words(g[1]) : []);
      if (said && said.length) return said;
      const w = /^\W*(?:lang(?:uages?)?|audio)\s*[•:|-]\s*(.+)$/i.exec(l); // PenguPlay: "lang • English » Hindi"
      if (w && words(w[1]).length) return words(w[1]);
      const t = l.trim(); // Torrentio and Comet: a line of nothing but flags
      if (/[\u{1F1E6}-\u{1F1FF}]/u.test(t) && !/[a-z0-9]{2}/i.test(t.replace(/\b(multi|dual|audio|dubbed|subs?)\b/gi, ''))) return flags(t);
    }
    const f = `${text.split('\n').filter((l) => !/[💾👤📦]/u.test(l)).join('\n')}\n${file}`.replace(/\b(e?sub(title)?s?|legendas?)\b.*$/gim, '');
    // A title can hold such a word ("The Italian Job"), so only what follows the year, the episode or the sharpness counts.
    return words(f.split('\n').map((l) => { const m = /\b(19|20)\d\d\b|\bs\d\d?e\d\d?|\b\d{3,4}p\b/i.exec(l); return m ? l.slice(m.index) : ''; }).join('\n'));
  }
  const pick = (l, t) => (l.find(([re]) => re.test(t)) || [])[1] || '';
  const SHARP = [[/\b(2160p?|4k|uhd)\b/i, '4K'], [/\b(1440p?|2k|qhd)\b/i, '1440p'], [/\b(1080[pi]?|fhd)\b/i, '1080p'], [/\b720p?\b/i, '720p'], [/\b576p?\b/i, '576p'], [/\b480p?\b/i, '480p'], [/\b360p?\b/i, '360p']];
  const FROM = [[/\b(hd-?)?cam(rip)?\b|\b(hd-?ts|telesync|telecine|hd-?tc|screener|scr)\b/i, 'CAM'], [/\bremux\b/i, 'REMUX'], [/\bblu-?ray\b|\bbd\b|\bbd25\b|\bbd50\b/i, 'BluRay'], [/\bweb-?dl\b/i, 'WEB-DL'], [/\bweb-?rip\b/i, 'WEBRip'], [/\bweb\b/i, 'WEB'], [/\bb[dr]-?rip\b/i, 'BDRip'], [/\bhdtv\b/i, 'HDTV'], [/\bdvd(-?rip)?\b/i, 'DVD']];
  const VIDEO = [[/\bav1\b/i, 'AV1'], [/\b(hevc|[xh]\.?265)\b/i, 'H.265'], [/\b(avc|[xh]\.?264)\b/i, 'H.264']];
  const CODEC = [[/\btrue-?hd\b/i, 'TrueHD'], [/\bdts-?x\b|\bdts:x\b/i, 'DTS:X'], [/\bdts-?hd\b/i, 'DTS-HD'], [/\bdts\b/i, 'DTS'], [/\bdd\+|\bddp(a)?(?![a-z])|\be-?ac-?3\b/i, 'DD+'], [/\bdd(?![a-z+])|\bac-?3\b/i, 'DD'], [/\bflac\b/i, 'FLAC'], [/\bopus\b/i, 'Opus'], [/\baac/i, 'AAC']];
  const amount = (t) => { const m = /(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)\b/i.exec(t); return m ? parseFloat(m[1].replace(',', '.')) * { T: 1000, G: 1, M: 0.001 }[m[2][0].toUpperCase()] : 0; };
  const after = (t, re) => { const m = re.exec(t); return m ? m[1].replace(/[\s|•]+$/, '').trim().slice(0, 60) : ''; };
  // s: { name, text, file, size } as the engine lists it. o: { anime, addon, dub }
  function read(s, o = {}) {
    const name = plain(s.name);
    const text = plain(s.text);
    const file = String(s.file || '');
    const all = `${name}\n${text}\n${file}`;
    const res = pick(SHARP, name) || (/\bhd\b/i.test(name) ? '720p' : '') || pick(SHARP, file) || pick(SHARP, text);
    const dv = /\b(dv|dovi|dolby ?vision)\b/i.test(all.replace(/\bdolby\.vision\b/i, 'DV'));
    const hdr = /\bhdr10\+|\bhdr10plus\b/i.test(all) ? 'HDR10+' : /\bhdr(10)?\b/i.test(all) ? 'HDR' : '';
    const langs = sound(text, file);
    // Fan-made releases call it "Dual Audio", which for anime means Japanese and English.
    if (o.anime && o.dub) for (const n of ['English', ...(DUAL.test(all) ? ['Japanese'] : [])]) if (!langs.includes(n)) langs.push(n);
    langs.sort((a, b) => (b === 'English') - (a === 'English'));
    const ch = /(^|[^\d.]|(?:[a-z]|ac3)\.)(7\.1|5\.1|2\.0)(?![\d])/i.exec(all.replace(/([a-z])(?=[257]\.[01])/gi, '$1 '));
    const codec = pick(CODEC, all);
    const seeds = /(?:👤|👥|🌱|\bseed(?:er)?s?\b\s*:?)\s*(\d[\d,]*)/iu.exec(text);
    const base = file.replace(/\.(mkv|mp4|avi|m4v|ts)$/i, '');
    const own = /\[[^\]]*\]\s*([A-Za-z][\w ]{1,24}?)\s*(?=\n|$|\d{3,4}p|4k)/i.exec(name);
    return {
      res, hdr: dv ? (hdr ? 'DV • HDR' : 'Dolby Vision') : hdr, langs, gb: (s.size || 0) / 1e9 || amount(text) || amount(name), n: seeds ? +seeds[1].replace(/,/g, '') : null,
      a: [/\batmos\b/i.test(all) ? 'Atmos' : codec, ch && ch[2]].filter(Boolean).join(' '), q: pick(FROM, all), v: pick(VIDEO, all),
      multi: langs.length > 1 || (!langs.length && DUAL.test(all)), dub: o.anime ? !!o.dub : false,
      wait: /⏳|⬇|\bdownload\b|\buncached\b|\bnot cached\b/i.test(name), ready: /⚡|\[[A-Z]{2}\+\]|\bcached\b|\binstant\b/i.test(name) && !/⏳|⬇|\bdownload\b|\buncached\b|\bnot cached\b/i.test(name),
      grp: after(text, /🏷️?\s*([^\n📡👤💾🔍🔎]+)/u) || after(base, /-([A-Za-z][\w]{1,20})(?:\[[^\]]*\])?$/) || after(base, /^\[([^\]]{2,24})\]/), site: after(text, /(?:🔍|🔎|⚙️?)\s*([^\n💾👤📦🌐]+)/u).split('|')[0],
      add: own ? own[1].trim() : o.addon || '', file: file || (text.split('\n').find((l) => /[a-z0-9]{3}/i.test(l)) || '').replace(/^[^a-z0-9[(]+/i, '').slice(0, 300), all
    };
  }

  // ---- markers: a small sign for each add-on, and one for each site they search ----
  // [name to look for, sign, color, color of the letters]
  const ADDONS = [[/^torrentio/i, 'T', '#1f9d55'], [/^comet/i, 'C', '#e8590c'], [/pengu/i, '🐧', ''], [/^meteor/i, 'M', '#7446d8'], [/^stremthru/i, 'S', '#0c8599'], [/^media ?fusion/i, 'MF', '#c2255c'], [/^jackett/i, 'J', '#5f3dc4'], [/^knight ?crawler/i, 'K', '#495057'], [/^annatar/i, 'A', '#a61e4d'],
    [/^zilean/i, 'Z', '#1971c2'], [/^debridio/i, 'D', '#2f9e44'], [/^torbox/i, 'TB', '#0b7285'], [/^peerflix/i, 'P', '#e03131'], [/^orion/i, 'O', '#364fc7'], [/^easynews/i, 'EN', '#f08c00', '#171717'], [/^torrents ?db/i, 'DB', '#5c940d'], [/^torrent ?galaxy/i, 'TG', '#862e9c'], [/^the ?pirate ?bay/i, 'PB', '#846358'], [/^sootio/i, 'So', '#d6336c'], [/^bitmagnet/i, 'BM', '#9c36b5'],
    [/^prowlarr/i, 'Pr', '#d9480f'], [/^nuvio/i, 'N', '#1864ab'], [/^web ?streamr/i, 'W', '#087f5b'], [/^nzb|usenet/i, 'NZ', '#66a80f', '#171717'], [/^jellyfin/i, 'Jf', '#8e44ad'], [/^plex/i, 'Px', '#e5a00d', '#171717'], [/^aio/i, 'AIO', '#3b5bdb'], [/elfhosted/i, 'E', '#2b8a3e']];
  const SITES = [[/^1337x/i, '13', '#c92a2a'], [/pirate ?bay|^tpb/i, 'PB', '#846358'], [/rarbg/i, 'RB', '#1864ab'], [/^yts/i, 'Y', '#2b8a3e'], [/^eztv/i, 'EZ', '#1971c2'], [/torrent ?galaxy/i, 'TG', '#862e9c'], [/^ext\b/i, 'EX', '#495057'], [/^kick ?ass/i, 'KA', '#a9713c'], [/^uindex/i, 'UI', '#5f3dc4'], [/^knaben/i, 'Kn', '#0b7285'], [/^magnetdl/i, 'MD', '#a61e4d'],
    [/^horriblesubs/i, 'HS', '#d9480f'], [/^subsplease/i, 'SP', '#5c940d'], [/^nyaa/i, 'Ny', '#0b84d8'], [/^animetosho/i, 'AT', '#c2255c'], [/^tokyotosho/i, 'TT', '#e03131'], [/^anidex/i, 'AD', '#e8590c'], [/^nekobt/i, 'nB', '#d6336c'], [/^rutor/i, 'Ru', '#364fc7'], [/^rutracker/i, 'RT', '#1c7ed6'], [/^comando/i, 'Co', '#2f9e44'], [/^bludv/i, 'BD', '#1864ab'], [/^micoleao/i, 'ML', '#e67700'],
    [/^torrent9/i, 'T9', '#087f5b'], [/^ilcorsaro/i, 'iC', '#364fc7'], [/^mejortorrent/i, 'MT', '#c92a2a'], [/^wolfmax/i, 'W4', '#495057'], [/^cinecalidad/i, 'CC', '#a61e4d'], [/^besttorrents/i, 'BT', '#c2255c'], [/^limetorrents/i, 'LT', '#66a80f', '#171717'], [/^torlock/i, 'TL', '#0c8599'], [/^demonoid/i, 'De', '#862e9c'], [/^zooqle/i, 'Zq', '#5c940d'], [/^bt-?directory/i, 'Bd', '#0c8599'],
    [/^dmm|debrid ?media/i, 'DM', '#7446d8'], [/^debrid ?account/i, '★', '#f5c518', '#171717'], [/^zilean/i, 'Zi', '#1971c2'], [/^stremthru/i, 'ST', '#0c8599'], [/^filemood/i, 'FM', '#846358'], [/^torrents\.csv/i, 'CS', '#495057'], [/^bitmagnet/i, 'BM', '#9c36b5']];
  const REST = ['#1971c2', '#2f9e44', '#c2255c', '#7446d8', '#d9480f', '#0c8599', '#846358', '#5c940d'];
  // One that isn't known gets its first letter and a color that's always the same. { t: sign, m: [color, letters], tip }
  const sign = (list, name) => {
    if (!name) return null;
    const k = list.find(([re]) => re.test(name));
    if (k) return { t: k[1], m: [k[2], k[3] || '#fff'], tip: name, site: list === SITES };
    let n = 0;
    for (const c of name) n = (n * 31 + c.charCodeAt(0)) % 9973;
    return { t: (/[a-z0-9]/i.exec(name) || ['?'])[0].toUpperCase(), m: [REST[n % REST.length], '#fff'], tip: name, site: list === SITES };
  };

  // ---- the blocks a look is made of ----
  const size = (gb) => (!gb ? '' : gb < 1 ? `${Math.round(gb * 1000)} MB` : `${gb < 100 ? +gb.toFixed(1) : Math.round(gb)} GB`);
  // [name, what it says, words of a label (which can be changed), Advanced only]
  const P = {
    mark: ['Add-on marker', (s) => sign(ADDONS, s.add)], smark: ['Site marker', (s) => sign(SITES, s.site)],
    res: ['Quality', (s) => s.res], lang: ['Languages', (s, o) => (s.langs.length ? s.langs.slice(0, 6).map((x) => (o.v === 'short' ? LANGS[x][0] : x)).join(' + ') + (s.langs.length > 6 ? ` + ${s.langs.length - 6} more` : '') : s.multi ? 'Several languages' : 'Language not stated')],
    size: ['Size', (s) => size(s.gb)], dub: ['Dub label', (s) => s.dub, 'DUB'], seed: ['Seeders', (s) => (s.n == null ? '' : `${s.n}`)], a: ['Sound', (s) => s.a], hdr: ['HDR', (s) => s.hdr], q: ['Release type', (s) => s.q], v: ['Video', (s) => s.v],
    ready: ['Ready label', (s) => s.ready, '⚡'], grp: ['Group', (s) => s.grp], add: ['Add-on', (s) => s.add], site: ['Site', (s) => s.site], file: ['File name', (s) => s.file],
    wait: ['Not ready label', (s) => s.wait, '⏳', true], multi: ['Several languages label', (s) => s.multi, 'Multi', true], only: ['English only label', (s) => s.langs.length === 1 && s.langs[0] === 'English', 'English only', true], uhd: ['4K label', (s) => s.res === '4K', '✨', true], small: ['Small file label', (s) => s.gb > 0 && s.gb < 2, 'Small', true]
  };
  const COLORS = { blue: ['#2f6fe8', '#fff'], green: ['#1f7a55', '#e6fff4'], gold: ['#f5c518', '#171717'], purple: ['#7446d8', '#fff'], pink: ['#d13f86', '#fff'], red: ['#c2362b', '#fff'], gray: ['#ffffff26', '#fff'] };
  const t = (k, c, v, b, a) => ({ k, ...(c ? { c } : {}), ...(v != null ? { v } : {}), ...(b ? { b } : {}), ...(a ? { a } : {}) });
  // Each is [top line, details]. 'As the add-on shows it' has none: the text is left alone.
  const AS_IS = 'As the add-on shows it';
  const LOOKS = {
    Homestand: [[t('mark'), ' ', t('res'), ' ', t('hdr'), '  ', t('dub', 'blue')], [t('lang'), '\n', t('size'), ' • 👤 ', t('seed'), ' • ', t('add')]],
    Badges: [[t('mark'), ' ', t('res', 'gold'), ' ', t('hdr', 'purple'), ' ', t('dub', 'blue')], [t('lang'), '\n', t('size', 'gray'), ' ', t('a', 'gray'), ' ', t('q', 'gray')]],
    'With icons': [[t('mark'), ' ', t('dub', '', '🎙️ DUB'), '  ', t('res')], ['🌐 ', t('lang'), '\n💾 ', t('size'), '   👤 ', t('seed'), '   🏷️ ', t('grp')]],
    Anime: [[t('mark'), ' 🌸 ', t('res'), '  ', t('dub', 'pink', 'ENGLISH DUB')], ['🗣️ ', t('lang'), '\n🏷️ ', t('grp'), '   💾 ', t('size')]],
    'Home cinema': [[t('mark'), ' 🎬 ', t('res'), ' ', t('hdr', 'gold')], ['🔊 ', t('a'), '  │  🎞️ ', t('v'), '\n💿 ', t('q'), '  │  💾 ', t('size')]],
    'Traffic light': [[t('mark'), ' ', t('ready', '', '🟢'), ' ', t('wait', '', '🔴'), ' ', t('res')], [t('ready', '', 'Ready to play'), t('wait', '', 'Not ready yet'), '  •  ', t('size'), '\n', t('lang')]],
    Scoreboard: [[t('mark'), ' ', t('res', 'blue'), ' ', t('size', 'gray'), ' ', t('seed', 'green', null, '👤 '), ' ', t('lang', 'gray', 'short')], []],
    Night: [[t('mark'), ' ✦ ', t('res'), ' ✦ ', t('hdr'), ' ✦ ', t('dub')], ['☾ ', t('lang'), '\n⋆ ', t('size'), '  ⋆ ', t('a')]],
    Fire: [[t('mark'), ' 🔥 ', t('res'), ' ', t('dub', 'red')], ['👥 ', t('seed', '', null, '', ' people'), '  ⚡ ', t('size'), '\n🌍 ', t('lang')]],
    Simple: [[t('mark'), ' ', t('res')], [t('lang')]],
    'One line': [[t('mark'), ' ', t('res'), ' • ', t('size'), ' • ', t('lang', '', 'short'), '  ', t('dub')], []],
    'All details': [[t('mark'), ' ', t('ready'), ' ', t('res'), ' ', t('hdr')], ['📄 ', t('file'), '\n🎬 ', t('v'), ' • ', t('q'), '   🔊 ', t('a'), '\n💾 ', t('size'), '   👤 ', t('seed'), '   ', t('smark'), ' ', t('site'), '\n🌐 ', t('lang')]]
  };
  const said = (o, s) => { const v = P[o.k][1](s, o); return v ? (P[o.k][2] ? (o.v ?? P[o.k][2]) : v.t ? v : String(v)) : ''; };
  // One of a look's two boxes for one source: lines of { t, c }, c being a badge's color
  // (or, for a marker, { t, m, tip }). Typed text goes with the block
  // after it (or before it, at a line's end), so an icon never stands alone.
  function render(l, s) {
    const lines = [[]];
    for (const x of l) {
      if (typeof x !== 'string') { lines[lines.length - 1].push({ o: x, v: said(x, s) }); continue; }
      x.split('\n').forEach((q, i) => {
        if (i) lines.push([]);
        const L = lines[lines.length - 1];
        const z = L[L.length - 1];
        if (q) { if (z && z.t != null) z.t += q; else L.push({ t: q }); }
      });
    }
    return lines.map((L) => {
      const out = [];
      let any = false;
      const has = L.some((x) => x.o);
      L.forEach((x, i) => {
        if (x.o) {
          if (!x.v) return;
          if (any && L[i - 1] && L[i - 1].o) out.push({ t: ' ' });
          if (x.o.b) out.push({ t: x.o.b });
          out.push(x.v.t ? x.v : { t: x.v, c: x.o.c });
          if (x.o.a) out.push({ t: x.o.a });
          any = true;
          return;
        }
        const n = L[i + 1] || L[i - 1];
        if (!has || (n && n.v)) out.push({ t: any || !has ? x.t : x.t.replace(/^[\s•|│–,-]+/, '') });
      });
      return out;
    }).filter((L) => L.some((x) => x.t.trim()));
  }

  // ---- choosing which ----
  const COMMON = ['English', 'Spanish', 'French', 'German', 'Italian', 'Japanese', 'Hindi', 'Russian'];
  // [key, question, 'many' or 'one', answers, the answer for none]
  const Q = [
    ['lang', 'Sound in', 'many', [...COMMON, ...Object.keys(LANGS).filter((n) => !COMMON.includes(n)).sort()], 'Any'],
    ['res', 'Quality', 'many', ['4K', '1080p', '720p', 'Lower'], 'Any'],
    ['max', 'Biggest file', 'one', ['2 GB', '5 GB', '10 GB', '20 GB', '40 GB'], 'Any size'],
    ['first', 'List first', 'one', ['English dubs', 'Smallest files'], 'As usual'],
    ['hide', 'Leave out', 'many', ['Cam recordings', 'Not ready to play', 'Language not stated'], 'Nothing']
  ];
  const R = {
    eng: ['English sound', (s) => s.langs.includes('English'), 'l'], dub: ['English dub', (s) => s.dub, 'l'], dual: ['Several languages', (s) => s.multi, 'l'], noeng: ['No English', (s) => s.langs.length > 0 && !s.langs.includes('English'), 'l'], unk: ['Language not stated', (s) => !s.langs.length && !s.multi, 'l'],
    k4: ['4K', (s) => s.res === '4K', 'r'], k1: ['1080p', (s) => s.res === '1080p', 'r'], k7: ['720p', (s) => s.res === '720p', 'r'], hdr: ['HDR', (s) => !!s.hdr, 'h'], atm: ['Atmos', (s) => /Atmos/.test(s.a), 'a'], blu: ['BluRay', (s) => /BluRay|REMUX|BDRip/.test(s.q), 'q'],
    pop: ['Over 100 seeders', (s) => s.n > 100, 's'], cam: ['Cam recording', (s) => s.q === 'CAM', 'c'], wait: ['Not ready', (s) => s.wait, 'w']
  };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // A rule by its short name: one of the above, 'w:word' or 'g:gigabytes'. [words, test, kind]
  const rule = (id) => {
    if (id.startsWith('w:')) { const w = id.slice(2).toLowerCase(); return [`“${id.slice(2)}”`, (s) => s.all.toLowerCase().includes(w), id]; }
    if (id.startsWith('g:')) return [`Over ${id.slice(2)} GB`, (s) => s.gb > +id.slice(2), 'g'];
    return R[id];
  };
  const or = (l) => l.join(' or ');
  // Why a source is left out, or ''.
  function why(s, { f, rules }) {
    if (f.lang.length && s.langs.length && !f.lang.some((x) => s.langs.includes(x))) return `no ${or(f.lang)} sound`;
    if (f.res.length && s.res && !f.res.includes(f.res && ['4K', '1080p', '720p'].includes(s.res) ? s.res : s.res === '1440p' ? '1080p' : 'Lower')) return s.res;
    if (f.max[0] && s.gb > parseFloat(f.max[0])) return `over ${f.max[0]}`;
    if (f.hide.includes('Cam recordings') && s.q === 'CAM') return 'cam recording';
    if (f.hide.includes('Not ready to play') && s.wait) return 'not ready to play';
    if (f.hide.includes('Language not stated') && !s.langs.length && !s.multi) return 'language not stated';
    const w = f.words.find((x) => rule(`w:${x}`)[1](s));
    if (w) return `has “${w}”`;
    const h = rules.hide.find((id) => rule(id)[1](s));
    if (h) return `your rule, ${rule(h)[0]}`;
    const by = {};
    for (const id of rules.only) (by[rule(id)[2]] ||= []).push(id);
    for (const l of Object.values(by)) if (!l.some((id) => rule(id)[1](s))) return `your rule, only ${or(l.map((id) => rule(id)[0]))}`;
    return '';
  }

  // ---- a setup: { sets: { all, movie, show, anime }, mine: { name: look } } ----
  const KINDS = { all: 'Everything', movie: 'Movies', show: 'TV shows', anime: 'Anime' };
  const fresh = () => ({ f: { lang: [], res: [], max: [], first: [], hide: [], words: [] }, rules: { only: [], first: [], hide: [] }, look: AS_IS, off: [] });
  const arr = (v) => (Array.isArray(v) ? v : []);
  const box = (l) => arr(l).slice(0, 80).map((x) => {
    if (typeof x === 'string') return x.slice(0, 400);
    if (!x || !has(P, x.k)) return '';
    const o = { k: x.k };
    if (has(COLORS, x.c)) o.c = x.c;
    for (const k of ['v', 'b', 'a']) if (typeof x[k] === 'string') o[k] = x[k].slice(0, 60);
    return o;
  }).filter(Boolean);
  // Whatever was saved, or came in a friend's code, made safe to use.
  function clean(j) {
    const mine = {};
    for (const [n, l] of Object.entries((j && j.mine) || {}).slice(0, 60)) if (n.trim() && n !== '__proto__' && Array.isArray(l)) mine[n.slice(0, 40)] = [box(l[0]), box(l[1])];
    const one = (x) => {
      if (!x || typeof x !== 'object') return null;
      const o = fresh();
      for (const [k, , kind, opts] of Q) o.f[k] = arr(x.f && x.f[k]).filter((y) => opts.includes(y)).slice(0, kind === 'one' ? 1 : 99);
      o.f.words = arr(x.f && x.f.words).filter((y) => typeof y === 'string' && y.trim()).map((y) => y.trim().slice(0, 60)).slice(0, 40);
      for (const k in o.rules) o.rules[k] = arr(x.rules && x.rules[k]).filter((y) => typeof y === 'string' && (/^w:./.test(y) || /^g:\d+(\.\d+)?$/.test(y) || has(R, y))).slice(0, 40);
      const look = String(x.look || '');
      if (has(LOOKS, look) || (look.startsWith('my:') && has(mine, look.slice(3)))) o.look = look;
      o.off = arr(x.off).filter((y) => typeof y === 'string').slice(0, 60); // add-ons that keep their own look
      return o;
    };
    const s = (j && j.sets) || {};
    return { sets: { all: one(s.all) || fresh(), movie: one(s.movie), show: one(s.show), anime: one(s.anime) }, mine };
  }
  let was;
  let made;
  const setup = (raw) => { if (raw !== was || !made) { was = raw; made = clean(raw); } return made; };
  const layout = (all, look) => (look.startsWith('my:') ? all.mine[look.slice(3)] : LOOKS[look]) || null;
  const plainly = (one) => one.look === AS_IS && !Object.values(one.f).some((l) => l.length) && !Object.values(one.rules).some((l) => l.length);
  const kindOf = (ref, anime) => (anime ? 'anime' : ref && ref.kind === 'movie' ? 'movie' : 'show');
  // A list of sources as it should be shown: [{ s, why, look: [top, details] or null }], the ones to leave out last.
  // The source last used always stays. o: { id and addon: the add-on's own id and name, dub: tells a dubbed one }
  function apply(list, raw, kind, o = {}) {
    const all = setup(raw);
    const one = all.sets[kind] || all.sets.all;
    if (plainly(one)) return list.map((s) => ({ s, why: '', look: null }));
    const l = one.off.includes(o.id) ? null : layout(all, one.look);
    const out = list.map((s) => {
      const d = read(s, { anime: kind === 'anime', addon: s.add || o.addon, dub: o.dub ? o.dub(s) : false });
      return { s, d, why: s.last ? '' : why(d, one), look: l && s.how ? [render(l[0], d), render(l[1], d)] : null };
    });
    const top = (x) => one.rules.first.filter((id) => rule(id)[1](x.d)).length;
    const by = one.f.first[0];
    out.forEach((x) => { x.top = top(x); });
    return out.sort((x, y) => !!x.why - !!y.why || y.top - x.top || (by === 'English dubs' ? eng(y) - eng(x) : by ? (x.d.gb || 1e9) - (y.d.gb || 1e9) : 0));
  }
  const eng = (x) => (x.d.dub ? 2 : x.d.langs.includes('English') && x.d.langs.length > 1 ? 1 : 0);
  // For choosing without the viewer: only what they'd have been shown, or everything when that leaves nothing.
  function allowed(list, raw, kind) {
    const l = apply(list, raw, kind).filter((x) => !x.why).map((x) => x.s);
    return l.length ? list.filter((s) => l.includes(s)) : list;
  }

  // ---- a code to give someone else: choices and looks only ----
  const CODE = 'HS1-';
  function pack(raw) {
    const s = clean(raw);
    const used = Object.values(s.sets).filter(Boolean).map((x) => x.look);
    const mine = Object.fromEntries(Object.entries(s.mine).filter(([n]) => used.includes(`my:${n}`)));
    for (const x of Object.values(s.sets)) if (x) x.off = []; // add-ons have other ids elsewhere
    return CODE + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ sets: s.sets, mine }))));
  }
  // Adds what's in a code to what's here: its looks join yours, its choices take over.
  function unpack(code, raw) {
    let j;
    try { j = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(String(code).trim().replace(/^HS1-/, '')), (c) => c.charCodeAt(0)))); } catch { /* said below */ }
    if (!j || !j.sets || !j.sets.all) throw new Error('That code doesn’t work. Check that all of it was copied.');
    const got = clean(j);
    const mine = { ...clean(raw).mine };
    const names = {};
    for (const [n, l] of Object.entries(got.mine)) {
      let to = n;
      for (let i = 2; has(mine, to) && JSON.stringify(mine[to]) !== JSON.stringify(l); i++) to = `${n} ${i}`;
      mine[to] = l;
      names[`my:${n}`] = `my:${to}`;
    }
    for (const x of Object.values(got.sets)) if (x && names[x.look]) x.look = names[x.look];
    return clean({ sets: got.sets, mine });
  }
  return { sign: (n) => sign(ADDONS, n), read, render, apply, allowed, clean, setup, layout, plainly, kindOf, rule, why, pack, unpack, fresh, P, COLORS, LOOKS, AS_IS, COMMON, Q, R, KINDS };
})();
if (typeof module !== 'undefined') module.exports = Looks;
