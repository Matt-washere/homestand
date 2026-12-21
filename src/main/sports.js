'use strict';
// Schedules and live scores from ESPN's public scoreboards, matched to channels you already have.
const catalog = require('./catalog');
const epg = require('./epg');

const LEAGUES = {
  nfl: { name: 'NFL', path: 'football/nfl', words: ['nfl'] },
  ncaaf: { name: 'College Football', path: 'football/college-football', q: '&groups=80', words: ['ncaaf', 'cfb', 'college football', 'ncaa football'] },
  nba: { name: 'NBA', path: 'basketball/nba', words: ['nba'] },
  wnba: { name: 'WNBA', path: 'basketball/wnba', words: ['wnba'] },
  ncaam: { name: 'College Basketball', path: 'basketball/mens-college-basketball', q: '&groups=50', words: ['ncaab', 'ncaam', 'cbb', 'college basketball', 'ncaa basketball'] },
  mlb: { name: 'MLB', path: 'baseball/mlb', words: ['mlb'] },
  nhl: { name: 'NHL', path: 'hockey/nhl', words: ['nhl'] },
  epl: { name: 'Premier League', path: 'soccer/eng.1', words: ['epl', 'premier league'] },
  mls: { name: 'MLS', path: 'soccer/usa.1', words: ['mls'] },
  ucl: { name: 'Champions League', path: 'soccer/uefa.champions', words: ['ucl', 'champions league'] },
  laliga: { name: 'La Liga', path: 'soccer/esp.1', words: ['la liga', 'laliga'] },
  bund: { name: 'Bundesliga', path: 'soccer/ger.1', words: ['bundesliga'] },
  seriea: { name: 'Serie A', path: 'soccer/ita.1', words: ['serie a'] },
  ligue1: { name: 'Ligue 1', path: 'soccer/fra.1', words: ['ligue 1'] },
  ufc: { name: 'UFC', path: 'mma/ufc', words: ['ufc'] },
  f1: { name: 'Formula 1', path: 'racing/f1', words: ['f1', 'formula 1'] }
};
// Stations that carry a league's national games under names ESPN abbreviates.
const NETS = {
  'fs1': ['fs1', 'fox sports 1'], 'fs2': ['fs2', 'fox sports 2'], 'nfl net': ['nfl network'], 'nfl network': ['nfl network'],
  'nba tv': ['nba tv'], 'mlb network': ['mlb network'], 'mlbn': ['mlb network'], 'nhl net': ['nhl network'], 'nhl network': ['nhl network'],
  'espn': ['espn'], 'espn2': ['espn2', 'espn 2'], 'espnu': ['espnu', 'espn u'], 'espnews': ['espnews', 'espn news'], 'abc': ['abc'],
  'cbs': ['cbs'], 'fox': ['fox'], 'nbc': ['nbc'], 'tnt': ['tnt'], 'tbs': ['tbs'], 'trutv': ['trutv', 'tru tv'], 'usa net': ['usa network'], 'usa network': ['usa network'],
  'acc network': ['acc network'], 'accn': ['acc network'], 'sec network': ['sec network'], 'secn': ['sec network'], 'btn': ['big ten network', 'btn'],
  'big ten network': ['big ten network', 'btn'], 'cbssn': ['cbs sports network', 'cbssn'], 'cbs sports network': ['cbs sports network', 'cbssn'], 'golf chnl': ['golf channel'],
  // regional stations
  'msg': ['msg'], 'msg2': ['msg 2'], 'msgsn': ['msg sportsnet', 'msgsn', 'msg plus'], 'nesn': ['nesn'], 'sny': ['sny'], 'yes': ['yes network'], 'dazn (yes)': ['yes network'],
  'chsn': ['chsn', 'chicago sports network'], 'mnmt': ['monumental sports network', 'mnmt', 'nbc sports washington'], 'altitude sports': ['altitude sports', 'altitude'],
  'nbc sports ba': ['nbc sports bay area'], 'nbc sports ca': ['nbc sports california'], 'nbc sports phil': ['nbc sports philadelphia'], 'nbc sports bos': ['nbc sports boston'],
  'nbcsn': ['nbcsn', 'nbc sports network'], 'spectrum sports net': ['spectrum sportsnet'], 'masn': ['masn'], 'space city home network': ['space city home network']
};
const BROADCAST = new Set(['abc', 'cbs', 'fox', 'nbc']);
const cache = new Map();

const norm = (s) => ' ' + String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
const has = (hay, needle) => needle.trim() !== '' && hay.includes(needle);

// One team, whichever competition it's playing in: soccer clubs keep their number across leagues.
const teamKey = (id, team) => `${LEAGUES[id].path.startsWith('soccer') ? 'soccer' : id}:${team.id}`;

function shape(ev, id) {
  const comp = (ev.competitions || [])[0] || {};
  const st = (comp.status || ev.status || {});
  const t = st.type || {};
  const nets = new Set((comp.broadcasts || []).flatMap((b) => b.names || []));
  for (const g of comp.geoBroadcasts || []) if (g.media && g.media.shortName) nets.add(g.media.shortName);
  const g = {
    id: `${id}:${ev.id}`, league: id, leagueName: LEAGUES[id].name, name: ev.name, start: Date.parse(comp.date || ev.date),
    state: t.state || 'pre', detail: t.shortDetail || '', nets: [...nets], teams: []
  };
  const sides = (comp.competitors || []).filter((c) => c.team);
  if (sides.length === 2 && id !== 'f1') {
    sides.sort((a) => (a.homeAway === 'away' ? -1 : 1));
    if (LEAGUES[id].path.startsWith('soccer')) sides.reverse();
    g.teams = sides.map((c) => ({
      key: teamKey(id, c.team),
      name: c.team.shortDisplayName || c.team.displayName, full: c.team.displayName, loc: c.team.location || '', nick: c.team.name || '', abbr: c.team.abbreviation || '',
      logo: c.team.logo || '', score: g.state === 'pre' ? '' : String(c.score ?? ''), win: !!c.winner, home: c.homeAway === 'home',
      rank: c.curatedRank && c.curatedRank.current <= 25 ? c.curatedRank.current : 0, rec: ((c.records || [])[0] || {}).summary || ''
    }));
    const sit = comp.situation || {};
    g.note = sit.downDistanceText || '';
  }
  return g;
}

async function league(id, ymd) {
  const L = LEAGUES[id];
  const key = id + ymd;
  const c = cache.get(key);
  if (c && Date.now() - c.at < 25000) return c.games;
  try {
    const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${L.path}/scoreboard?dates=${ymd}&limit=300${L.q || ''}`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(String(r.status));
    const games = ((await r.json()).events || []).map((e) => shape(e, id));
    cache.set(key, { at: Date.now(), games });
    return games;
  } catch (e) {
    if (c) return c.games;
    throw e;
  }
}

const teamLists = new Map();
async function teams(id) {
  if (!LEAGUES[id]) return [];
  if (teamLists.has(id)) return teamLists.get(id);
  const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${LEAGUES[id].path}/teams?limit=1000`, { signal: AbortSignal.timeout(15000) }).catch(() => null);
  if (!r || !r.ok) throw new Error("Couldn't get the list of teams. Check your internet connection.");
  const all = ((((await r.json()).sports || [])[0] || {}).leagues || [])[0];
  const list = ((all && all.teams) || []).map(({ team: t }) => ({ key: teamKey(id, t), name: t.displayName, logo: ((t.logos || [])[0] || {}).href || '' })).sort((a, b) => a.name.localeCompare(b.name));
  if (list.length) teamLists.set(id, list);
  return list;
}

async function day(ymd, ids) {
  const res = await Promise.allSettled(ids.filter((i) => LEAGUES[i]).map((i) => league(i, ymd)));
  if (res.length && res.every((r) => r.status === 'rejected')) throw new Error("Couldn't reach the scores service. Check your internet connection.");
  return res.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

// "Georgia" must not match "Georgia Tech" or "Georgia State".
const SUFFIX = /^(tech|state|st|southern|am|a m|atlantic|international|central|eastern|western|northern)\b/;
function teamIn(hay, t, league) {
  const nick = norm(t.nick);
  if (t.nick && has(hay, norm(t.full))) return 3;
  const college = league.startsWith('ncaa');
  const loc = norm(college ? t.loc : t.full);
  for (let i = hay.indexOf(loc); t.loc && i >= 0; i = hay.indexOf(loc, i + 1)) {
    if (!college || !SUFFIX.test(hay.slice(i + loc.length))) return 2;
  }
  if (!college && has(hay, nick)) return 2;
  if (has(hay, norm(t.name))) return college && SUFFIX.test(hay.slice(hay.indexOf(norm(t.name)) + norm(t.name).length)) ? 0 : 2;
  return 0;
}

// "Anaheim @ Toronto" or "ANA vs. TOR": pro teams by city alone. Only trusted when both sides are there.
const PRO = ['nfl', 'nba', 'wnba', 'mlb', 'nhl', 'mls'];
const cityIn = (hay, t) => !!t.loc && (has(hay, norm(t.loc)) || (t.abbr.length > 1 && has(hay, norm(t.abbr))));
const VERSUS = /\b(vs?|at)\b|@/i;

const otherLeague = (hay, id) => Object.entries(LEAGUES).some(([k, l]) => k !== id && l.words.some((w) => has(hay, norm(w)))) &&
  !LEAGUES[id].words.some((w) => has(hay, norm(w)));

// Ranks your channels for one game. Returns [{ ...card, why }], best first.
function channelsFor(g) {
  const out = [];
  const nets = g.nets.map((n) => n.toLowerCase()).filter((n) => NETS[n]);
  const at = g.state === 'in' ? Date.now() : g.start + 60000;
  const calls = g.nets.flatMap((n) => n.match(/\b[KW][A-Z]{2,3}\b/g) || []).map((w) => [w, new RegExp(`\\b${w}\\b`)]); // local stations, such as KCOP
  const eventWords = norm(g.name).split(' ').filter((w) => w.length > 3 || /^\d{3}$/.test(w));
  const numbered = g.league === 'ufc' && (g.name.match(/ufc (\d+)/i) || [])[1];
  for (const c of catalog.live()) {
    const nm = norm(c.name);
    const ctx = nm + norm(c.cat);
    const nn = epg.nowNext(c, at);
    const prog = nn && nn.now ? norm(nn.now.t + ' ' + nn.now.d) : '';
    let score = 0;
    let why = '';
    if (g.teams.length) {
      const [a, b] = g.teams;
      const na = teamIn(nm, a, g.league); const nb = teamIn(nm, b, g.league);
      if (na && nb && !otherLeague(ctx, g.league)) { score = 100 + na + nb; why = 'This game'; }
      else if (prog && teamIn(prog, a, g.league) && teamIn(prog, b, g.league) && !otherLeague(prog, g.league)) { score = 90; why = 'In the guide'; }
      else if (PRO.includes(g.league) && VERSUS.test(c.name) && (na || cityIn(nm, a)) && (nb || cityIn(nm, b)) && !otherLeague(ctx, g.league)) {
        const sure = na || nb || LEAGUES[g.league].words.some((w) => has(ctx, norm(w)));
        score = sure ? 95 : 72; why = sure ? 'This game' : 'Same cities';
      } else if ((na || nb) && LEAGUES[g.league].words.some((w) => has(ctx, norm(w)))) { score = 60; why = `${na ? a.name : b.name} channel`; }
    } else if (numbered && has(nm, ' ufc ') && has(nm, ` ${numbered} `)) { score = 100; why = 'This event'; }
    else if (LEAGUES[g.league].words.some((w) => has(nm, norm(w)))) {
      score = 55 + eventWords.filter((w) => has(nm, ` ${w} `)).length * 5; why = LEAGUES[g.league].name;
    } else if (prog && LEAGUES[g.league].words.some((w) => has(prog, norm(w)))) { score = 50; why = 'In the guide'; }
    if (score < 80) {
      const call = calls.find(([, re]) => re.test(c.name));
      if (call && score < 74) { score = 74; why = call[0]; }
      for (const n of nets) {
        const hit = NETS[n].find((w) => has(nm, norm(w)));
        if (!hit) continue;
        let s;
        if (BROADCAST.has(n)) {
          // Local station: "FOX 4 Dallas", "CBS Philadelphia". Sister networks don't count.
          if (/ (sports|news|business|weather|deportes|sn) /.test(nm)) continue;
          const id = norm(c.epg);
          const home = g.teams.find((t) => t.loc && (has(nm, norm(t.loc)) || has(id, norm(t.loc))));
          s = home ? 75 : 42;
          if (s > score) { score = s; why = home ? `${n.toUpperCase()} ${home.loc}` : n.toUpperCase(); }
        } else {
          const rest = nm.replace(norm(hit), ' ').replace(/ (us|usa|uhd|fhd|hd|sd|4k|hevc|east|60fps|raw) /g, ' ').trim();
          if (/\b(deportes|uk|ca|au|latin|brasil|plus)\b/.test(rest)) continue;
          if (hit === 'msg' && / msg (2|plus|sn|sportsnet|western) /.test(nm)) continue;
          if (hit === 'espn' && / espn (2|3|u|news) /.test(nm)) continue;
          s = 70 - Math.min(rest.length, 15);
          if (s > score) { score = s; why = hit.toUpperCase(); }
        }
      }
    }
    if (score) out.push([score, why, c]);
  }
  out.sort((a, b) => b[0] - a[0]);
  return out.slice(0, 24).map(([s, why, c]) => ({ ...catalog.card(c, 'live'), why, exact: s >= 70 }));
}

// The channels sports fans go looking for by name, best version of each first.
// Each is listed only for someone who follows a league it's known for.
const NETWORKS = {
  'NFL Network': 'nfl', ESPN: 'nfl ncaaf nba wnba ncaam mlb nhl ufc laliga', ESPN2: 'ncaaf nba wnba ncaam mlb nhl ufc laliga', ESPNU: 'ncaaf ncaam', FS1: 'ncaaf ncaam mlb mls', FS2: 'ncaaf ncaam mlb mls',
  TNT: 'nhl mlb ncaaf ncaam', TBS: 'mlb ncaam', 'USA Network': 'epl wnba ncaam', 'NBA TV': 'nba wnba', 'MLB Network': 'mlb', 'MLB Strike Zone': 'mlb', 'NHL Network': 'nhl',
  'CBS Sports Network': 'ncaaf ncaam ucl seriea', 'Big Ten Network': 'ncaaf ncaam', 'SEC Network': 'ncaaf ncaam', 'ACC Network': 'ncaaf ncaam', 'Golf Channel': 'golf', 'Tennis Channel': 'tennis'
};
const EXTRAS = { redzone: 'NFL RedZone', golf: 'Golf Channel', tennis: 'Tennis Channel' };
const ALIASES = { ESPN2: ['espn 2'], ESPNU: ['espn u'], FS1: ['fox sports 1'], FS2: ['fox sports 2'], 'MLB Strike Zone': ['mlb network strike zone'], 'Big Ten Network': ['btn'], 'CBS Sports Network': ['cbssn'] };
// wanted: the league and extra ids the viewer chose
function networks(wanted) {
  const picked = new Set(wanted);
  const plain = (s) => norm(s).replace(/ (hd|fhd|uhd|sd|4k|hevc|60fps|raw) /g, ' ').trim();
  const home = / (us|usa|east us|east)$/;
  const all = catalog.live().map((c) => [plain(c.name), c]);
  const list = [];
  for (const [n, known] of Object.entries(NETWORKS)) {
    if (!known.split(' ').some((l) => picked.has(l))) continue;
    const want = [plain(n), ...(ALIASES[n] || [])];
    const hit = all.map(([p, c]) => [want.includes(p) ? 1 : want.includes(p.replace(home, '')) ? 2 : 0, c]).filter((x) => x[0]).sort((a, b) => b[0] - a[0])[0];
    if (hit) list.push({ ...catalog.card(hit[1]), label: n });
  }
  // "NFL RedZone US" first, then plain RedZone feeds, then multi-game boxes that include it.
  const rank = (p) => (/^nfl red ?zone( us| usa)?$/.test(p) ? (home.test(p) ? 0 : 1) : / [a-z]+ (at|vs|v) /.test(p) || (p.match(/ [a-z]{2,3} [a-z]{2,3} /g) || []).length > 1 ? 3 : 2);
  // feeds: always found, for the NFL tab; redzone: only when it's pinned to the top of the Sports page.
  const feeds = all.filter(([p]) => /\bred ?zone\b/.test(p)).sort((a, b) => rank(a[0]) - rank(b[0])).slice(0, 12).map(([, c]) => catalog.card(c));
  return { redzone: picked.has('redzone') ? feeds : [], feeds, networks: list };
}

module.exports = { networks, NETWORKS, EXTRAS, LEAGUES, day, teams, channelsFor, shape, teamIn, norm };
