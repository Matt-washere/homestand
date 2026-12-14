'use strict';
// Works out which channels belong to a viewer: country, local stations, and a typical US cable lineup.

const STATES = new Set('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR'.split(' '));
const COUNTRIES = new Set('us ca uk gb ie mx br ar co cl pe ve es pt fr de at ch nl be it gr tr ro rs hr ba mk al bg hu pl cz sk ua ru by il ae sa eg ma za ng ke in pk bd ph th vn id my sg cn hk tw jp kr au nz se no dk fi is cr do eu ze'.split(' '));

// "ABC (KTRK) Houston TX", "PBS (KLRN) San Antonio, TX", "KTXS Abilene TX"
const STATION = /(?:\(([KW][A-Z]{2,3})[^)]*\)\s*|^(?:US\W+)?([KW][A-Z]{2,3})(?:[-\s]?(?:DT|TV|LD|CD)\d?)?\s+)(.+?),?\s+([A-Z]{2})(?:\s+US)?\s*$/;
const DC = /\(([KW][A-Z]{2,3})[^)]*\)\s+(?:District of Columbia|Washington,?\s*D\.?C\.?)/i;

function inspect(c) {
  const name = c.name.replace(/ /g, ' ').trim();
  const id = (c.epg || '').toLowerCase();
  let country = '';
  const tail = id.match(/\.([a-z]{2})$/);
  if (tail && COUNTRIES.has(tail[1])) country = tail[1];
  const said = name.match(/^([A-Z]{2,3})\s*[|:\-–]\s/) || name.match(/\s\(?(US|USA|UK|CA|MX|AU)\)?$/) || name.match(/\s(CR|DO)\sUS$/);
  const named = said && { USA: 'us', GB: 'uk' }[said[1]] || (said && said[1].toLowerCase());
  if (named && COUNTRIES.has(named) && !(named === 'ca' && STATION.test(name))) country = named;
  if (!country && /^(us|usa|united states)\b/i.test(c.cat)) country = 'us';

  let m = name.match(DC);
  if (m) return { country: 'us', station: m[1], place: 'Washington DC' };
  m = name.match(STATION);
  if (m && STATES.has(m[4]) && (!country || country === 'us')) return { country: 'us', station: m[1] || m[2], place: `${m[3].replace(/,$/, '').trim()} ${m[4]}` };
  // A local station that doesn't say which city, like "FOX21 KXRM CO US".
  m = name.match(/\b([KW][A-Z]{3})\b.*?\b([A-Z]{2})(?:\s+US)?$/);
  if (m && STATES.has(m[2])) return { country: 'us', station: m[1], place: '' };
  return { country, station: '', place: '' };
}

// One-off game and pay-per-view feeds. The Sports page finds those; in a guide they're hundreds of empty rows.
const isEvent = (c) => [c.cat, ...(c.more || [])].some((g) => /\bevents?\b|\bppv\b/i.test(g)) || /\s(@|vs?\.?)\s/i.test(c.name);

// Networks in a typical US cable package. "A|B" lists other names for the same network.
const LINEUP = [
  ['News', 'Fox News|Fox News Channel,CNN,MSNBC|MS NOW,HLN,CNBC,Fox Business,NewsNation,Newsmax,Bloomberg,ABC News Live,NBC News Now,BBC World North America|BBC News,C-SPAN|CSPAN,C-SPAN 2|CSPAN 2,C-SPAN 3|CSPAN 3,The Weather Channel|Weather Channel,AccuWeather,Fox Weather'],
  ['Sports', 'ESPN,ESPN2|ESPN 2,ESPNU|ESPN U,ESPNews|ESPN News,Fox Sports 1|FS1,Fox Sports 2|FS2,NFL Network,NFL RedZone,NBA TV,MLB Network,NHL Network,CBS Sports Network,Golf Channel,Tennis Channel,SEC Network,ACC Network,Big Ten Network|BTN,Longhorn Network,Space City Home Network,Outdoor Channel,Sportsman Channel,TVG|TVG Television Games Network|FanDuel TV'],
  ['Entertainment', 'TNT,TBS,USA Network|USA,FX|FX Networks,FXX,A&E,AMC,Bravo,Paramount Network,Comedy Central,Syfy,Freeform,Hallmark Channel,Hallmark Mystery|Hallmark Movies Mysteries|Hallmark Movies and Mysteries,Hallmark Family,Lifetime,Lifetime Movies|LMN,E!|E! Entertainment,truTV,TV Land,WE tv,OWN,Oxygen,BET,BET Her,VH1,MTV,MTV2|MTV 2,CMT,Pop,IFC,SundanceTV|Sundance,BBC America,Game Show Network|GSN,TV One,FYI,Logo,Reelz|ReelzChannel,Great American Family,UP,INSP,Vice'],
  ['Discovery and home', 'Discovery Channel|Discovery,TLC,History|History Channel,HGTV,Food Network,Animal Planet,Investigation Discovery|ID,National Geographic|Nat Geo,National Geographic Wild|Nat Geo Wild,Travel Channel,Science|Science Channel,Magnolia Network,Cooking Channel,Smithsonian Channel,MotorTrend,American Heroes Channel,Destination America,Discovery Life,Discovery Family,Military History,RFD TV'],
  ['Classic TV', 'MeTV,ION,Antenna TV|Antenna,Cozi TV|Cozi,Grit,Bounce,Laff,Court TV,Start TV,Heroes & Icons,Comet|Comet TV,getTV,Buzzr|Buzzr TV,Charge,Decades,True Crime Network,FETV|FETV Family Entertainment Television,Movies!'],
  ['Kids', 'Disney Channel,Disney Junior|Disney Jr,Disney XD,Nickelodeon,Nick Jr,Nicktoons,TeenNick|Teen Nick,Cartoon Network,Boomerang,PBS Kids,Universal Kids,Baby First'],
  ['Movies', 'TCM|Turner Classic Movies,FX Movie Channel|FXM,Sony Movie Channel,HBO,HBO 2,HBO Signature,HBO Comedy,HBO Zone,HBO Family,Cinemax,MoreMax,ActionMax,Showtime,Showtime 2,Showtime Extreme,Showtime Showcase,The Movie Channel,Starz,Starz Cinema,Starz Comedy,Starz Edge,Starz Encore,Starz Encore Action,Starz Encore Classic,Starz Encore Westerns,MGM+|EPIX|MGM'],
  ['Spanish', 'Univision|Univision Eastern,UniMas,Galavision,ESPN Deportes,Fox Deportes,TUDN,CNN Espanol|CNN en Espanol,Discovery en Espanol,History en Espanol,Universo|NBC Universo,Estrella TV'],
  ['Music and more', 'MTV Classic,MTV Live,CMT Music,BET Soul,BET Gospel,Music Choice,EWTN,TBN|TBN Trinity Broadcasting Network,Daystar,QVC,QVC 2,HSN|HSN Home Shopping Network,HSN 2']
];

// "MTV (East) US" and "mtv" are the same network; West feeds are kept apart so the East one wins.
const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ /g, ' ');
function networkKey(name) {
  return fold(name).replace(/^(us|usa)\s*[|:\-–]\s*/, '').replace(/&/g, ' and ').replace(/\+/g, ' plus ').replace(/\((x2|eest)\)/g, ' ')
    .replace(/\b(us|usa|hd|fhd|uhd|sd|4k|1080p|720p|hevc|raw|east|west)\b/g, (w, _g, at, all) => (at === 0 && /^usa\b(?!\s*$)/.test(all) ? w : ' '))
    .replace(/[^a-z0-9!]+/g, ' ').trim().replace(/\s(network|networks|tv|channel)$/, '').replace(/[^a-z0-9]/g, '');
}
const WANT = new Map();
LINEUP.forEach(([group, list], g) => list.split(',').forEach((entry, i) => entry.split('|').forEach((n, _k, all) => WANT.set(networkKey(n), { group, at: g * 1000 + i, label: all[0] }))));

// area: { show: 'all' | 'us' | 'cable', place: 'Houston TX' }
// Returns null to show everything, else [{ item, group, label }] in the order to list them. label is a tidier name.
function pick(channels, area) {
  if (!area || !area.show || area.show === 'all') return null;
  const seen = channels.map((c) => ({ c, i: inspect(c) }));
  const local = seen.filter((x) => x.i.place && x.i.place === area.place && !isEvent(x.c));
  const NET = ['abc', 'cbs', 'nbc', 'fox', 'pbs', 'cw', 'mnt', 'uni', 'telemundo'];
  const rank = (x) => { const n = NET.findIndex((k) => fold(x.c.name).startsWith(k)); return n < 0 ? 99 : n; };
  local.sort((a, b) => rank(a) - rank(b));
  const out = local.map((x) => ({ item: x.c, group: area.place, label: area.show === 'cable' ? x.c.name.replace(/\s+/g, ' ').replace(new RegExp(`,?\\s*${area.place.slice(0, -3)},?\\s*${area.place.slice(-2)}.*$`, 'i'), '').trim() : '' }));

  if (area.show === 'us') {
    for (const { c, i } of seen) if (i.country === 'us' && !i.station && !isEvent(c)) out.push({ item: c, group: '' });
    return out;
  }
  const best = new Map();
  for (const { c, i } of seen) {
    if ((i.country && i.country !== 'us') || i.station || isEvent(c)) continue;
    const want = WANT.get(networkKey(c.name));
    if (!want) continue;
    const score = (i.country === 'us' ? 4 : 0) + (/\bwest\b/i.test(c.name) ? 0 : 2) + (/\beast\b/i.test(c.name) ? 1 : 0) + (c.logo ? 0.5 : 0);
    const have = best.get(want.at);
    if (!have || have.score < score) best.set(want.at, { item: c, group: want.group, label: want.label, score });
  }
  for (const [, x] of [...best].sort((a, b) => a[0] - b[0])) out.push({ item: x.item, group: x.group, label: x.label });
  return out;
}

// Every city with local stations in this playlist, for the picker.
function places(channels) {
  const m = new Map();
  for (const c of channels) { const p = inspect(c).place; if (p && !isEvent(c)) m.set(p, (m.get(p) || 0) + 1); }
  const state = (p) => p.slice(-2) + p;
  return [...m].map(([name, count]) => ({ name, count })).sort((a, b) => (state(a.name) < state(b.name) ? -1 : 1));
}

const known = (key) => (WANT.get(key) || {}).label || '';
module.exports = { known, inspect, pick, places, networkKey, isEvent, LINEUP };
