'use strict';
// Who's watching: the question as the app opens, the button in the sidebar, and the settings. x: shared page helpers from app.js.
const makeProfiles = (x) => {
  const { call, state, apply } = x;
  const TV = !!window.HomestandTV;
  const P = () => state()?.profiles || { list: [], now: 'main' };
  const now = () => P().list.find((p) => p.id === P().now) || P().list[0];
  const face = (p) => h('i.pface', { style: `background:${p.color}`, 'aria-hidden': 'true' }, [...p.name][0].toUpperCase());

  let busy = false;
  async function use(id) {
    if (busy) return;
    busy = true;
    try {
      if (id !== P().now && Player.active()) { Player.stop(); await new Promise((ok) => setTimeout(ok, 400)); } // its last word on how far it got belongs to whoever was watching
      if (await call('profile:use', id)) { location.reload(); return; }
    } catch (e) { toast(e.message); }
    busy = false;
  }
  // Asks who's watching. then: once it's known to be the one from last time.
  function ask(then) {
    const box = document.body.appendChild(h('dialog.who', { 'aria-label': 'Who’s watching?' }));
    let went = false;
    const over = () => { if (went) return; went = true; box.remove(); use(P().now); then?.(); };
    box.append(h('h1', null, 'Who’s watching?'), h('div.wholist', null, P().list.map((p) => h('button.whob' + (p.id === P().now ? '.on' : ''), { onclick: () => { if (p.id === P().now) { box.close(); over(); } else use(p.id); } }, face(p), h('span', null, p.name)))));
    box.addEventListener('close', over);
    box.showModal();
    box.querySelector('.on')?.focus();
  }
  const button = () => (P().list.length > 1 ? h('button.navb.navwho', { 'aria-label': `Profile: ${now().name}. Switch profile`, onclick: () => ask() }, face(now()), h('span', null, now().name)) : null);

  // ---- in Settings ----
  function card({ card, label, toggle, draw }) {
    const l = P().list;
    const many = l.length > 1;
    const run = async (name, arg) => { try { apply(await call(name, arg)); draw(); return true; } catch (e) { toast(e.message); return false; } };
    const rename = (p) => {
      const i = h('input', { type: 'text', value: p.name, maxlength: 24, 'aria-label': 'Name', spellcheck: false });
      const ok = async () => { if (await run('profile:rename', { id: p.id, name: i.value })) x.sheet.close(); };
      i.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
      x.openSheet(h('h2', null, `Rename ${p.name}`), h('div.import', null, i, h('div.row', null, h('button.btn.primary', { onclick: ok }, 'Save'))));
    };
    const remove = (p) => x.openSheet(h('h2', null, `Remove ${p.name}?`), h('p', null, `${p.name}’s Library, watch history and likes on this ${TV ? 'TV' : 'PC'} will be deleted. This can’t be undone. Anything in their Trakt account stays there.`),
      h('div.row', null, h('button.btn', { onclick: () => x.sheet.close() }, 'Keep'), h('button.btn.danger', { onclick: async () => { x.sheet.close(); await run('profile:remove', p.id); } }, 'Remove')));
    const name = h('input', { type: 'text', placeholder: 'Name', maxlength: 24, 'aria-label': 'Name of the new profile', spellcheck: false });
    const add = () => run('profile:add', name.value);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    return card('Profiles',
      many ? l.map((p) => h('div.set', null, h('div.pwho', null, face(p), h('div', null, h('b', null, p.name), p.id === P().now && h('small', null, 'Watching now'))),
        h('div.row', null, p.id !== P().now && h('button.btn', { onclick: () => use(p.id) }, 'Switch'), h('button.btn', { 'aria-label': `Rename ${p.name}`, onclick: () => rename(p) }, 'Rename'), p.id !== 'main' && p.id !== P().now && h('button.btn', { 'aria-label': `Remove ${p.name}`, onclick: () => remove(p) }, 'Remove')))) : null,
      l.length < 8 && h('div.set', null, label('Add a profile', 'For someone else who watches here. They get a Library, history, likes and Trakt of their own. Playlists, add-ons and settings are shared.'), h('div.row', null, name, h('button.btn', { onclick: add }, 'Add'))),
      many && toggle('askWho', 'Ask who’s watching', 'When Homestand opens. Turned off, it carries on with whoever watched last.'));
  }
  return { ask, button, card, use, get own() { return P().now === 'main' ? '' : '-' + P().now; } };
};
