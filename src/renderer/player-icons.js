'use strict';
// The player's icons, drawn for Homestand: solid details and firm round lines, so they read well over any picture.
const PLAYER_ICONS = (() => {
  const draw = (d) => ['0 0 24 24', d];
  const L = (d, w = 2) => `<path fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" d="${d}"/>`;
  const F = (d) => `<path fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" d="${d}"/>`;
  const S = (d) => `<path fill="currentColor" fill-rule="evenodd" d="${d}"/>`; // a shape inside another is a hole
  const box = (x, y, w, h, r) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1-${r} ${r}h-${w - 2 * r}a${r} ${r} 0 0 1-${r}-${r}v-${h - 2 * r}a${r} ${r} 0 0 1 ${r}-${r}z`;
  const dot = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`;
  const speaker = F('M3.300 9.600v4.800h3.700l4.700 3.900V5.700L7 9.600z');
  const screen = 'M5.500 4.800h13A2.700 2.700 0 0 1 21.200 7.500v9a2.700 2.700 0 0 1-2.700 2.700h-13a2.700 2.700 0 0 1-2.700-2.700v-9a2.700 2.700 0 0 1 2.700-2.700z';
  return {
    play: draw(F('M7.500 5v14l11.500-7z')),
    pause: draw(S(box(5.7, 4, 4.2, 16, 1.5) + box(14.1, 4, 4.2, 16, 1.5))),
    next: draw(F('M5.200 5.800v12.400l9.400-6.200z') + S(box(17.6, 4.7, 2.4, 14.6, 1.1))),
    rew: draw(F('M11.500 7v10l-7-5zM19.700 7v10l-7-5z')),
    vol: draw(speaker + L('M15.700 9.200a4 4 0 0 1 0 5.600M18.400 6.500a7.900 7.900 0 0 1 0 11')),
    mute: draw(speaker + L('M16.500 9.700l4.600 4.600M21.100 9.700l-4.600 4.600')),
    speed: draw(L('M5.500 18.300a9 9 0 1 1 13 0') + L('M12 13.200l3.600-3.800', 2.1) + dot(12, 13.4, 1.8)),
    subs: draw(L(screen) + L('M6.900 10.300h2.600M13 10.300h4.100M6.900 14.300h4.600M15 14.300h2.100', 1.9)),
    wave: draw(L('M3.500 10.300v3.400M7.750 7v10M12 4v16M16.250 7.800v8.400M20.500 10.500v3', 2.1)),
    eps: draw(L('M5.300 8.800h13.400a2.500 2.500 0 0 1 2.500 2.500v6.900a2.500 2.500 0 0 1-2.500 2.500H5.300a2.500 2.500 0 0 1-2.500-2.500v-6.900a2.500 2.500 0 0 1 2.500-2.500zM6 4.600h12') + S('M10.200 11.800v5.900l4.900-2.950z')),
    list: draw(L('M9 5.800h11.200M9 12h11.200M9 18.200h11.200', 2.1) + dot(4.3, 5.8, 1.45) + dot(4.3, 12, 1.45) + dot(4.3, 18.2, 1.45)),
    fit: draw(L('M4 8.700V6.300A2.300 2.300 0 0 1 6.300 4h2.400M15.300 4h2.400A2.300 2.300 0 0 1 20 6.300v2.400M20 15.300v2.400a2.300 2.300 0 0 1-2.300 2.300h-2.400M8.700 20H6.300A2.300 2.300 0 0 1 4 17.700v-2.400', 2.1)),
    crop: draw(L('M6.500 3v14.500H21M3 6.500h14.500V21', 2.1)),
    stretch: draw(L('M7 8.300L3.300 12 7 15.700M17 8.300l3.700 3.700-3.700 3.700M4 12h16', 2.1)),
    cast: draw(L('M3.300 8V7.200a2.300 2.300 0 0 1 2.300-2.300h12.800a2.300 2.300 0 0 1 2.300 2.300v9.600a2.300 2.300 0 0 1-2.300 2.300h-3.600M3.300 12a7.100 7.100 0 0 1 7.100 7.100') + S('M2.300 15.600a4.500 4.500 0 0 1 4.500 4.500H3.300a1 1 0 0 1-1-1z')),
    pip: draw(L(screen) + S(box(11.4, 11.3, 6.9, 5.1, 1.2))),
    popout: draw(L('M14.800 4H20v5.200M19.600 4.400l-8 8M18.200 14.300v3.400a2.300 2.300 0 0 1-2.300 2.300H6.300A2.300 2.300 0 0 1 4 17.700V8.100a2.300 2.300 0 0 1 2.300-2.300h3.400', 2.1)),
    moon: draw(F('M19.500 14.400A8 8 0 0 1 9.600 4.500 8 8 0 1 0 19.500 14.400z')),
    more: draw(dot(5, 12, 1.9) + dot(12, 12, 1.9) + dot(19, 12, 1.9))
  };
})();
function picon(name, size = 31) {
  const a = PLAYER_ICONS[name];
  if (!a) return icon(name, size);
  const s = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${a[0]}" width="${size}" height="${size}" aria-hidden="true">${a[1]}</svg>`, 'image/svg+xml').documentElement;
  s.classList.add('i', 'pi');
  return document.importNode(s, true);
}
