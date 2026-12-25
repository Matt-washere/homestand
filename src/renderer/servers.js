'use strict';
// Settings: the viewer's own Jellyfin or Plex server. x: { sheet, openSheet, apply, state }.
const makeServers = (x) => {
  const TV = !!window.HomestandTV;
  const NAME = { jellyfin: 'Jellyfin', plex: 'Plex' };
  function connect(type, draw) {
    const body = h('div.import');
    const bad = h('p.bad', { role: 'alert' });
    let over = false;
    x.openSheet(h('h2', null, `Connect to ${NAME[type]}`), body, bad);
    x.sheet.addEventListener('close', () => { if (!over) api.call('server:cancel'); over = true; }, { once: true });
    const focus = () => body.querySelector('input, .primary, button')?.focus();
    const done = (b) => {
      if (over) return;
      over = true;
      x.apply(b);
      const l = b.added;
      body.replaceChildren(h('p', null, `${l.join(' and ')} ${l.length > 1 ? 'are' : 'is'} connected. ${l.length > 1 ? 'Their' : 'Its'} movies and shows have rows of their own in Movies & TV, come up in search, and are the first source for any title ${l.length > 1 ? 'they hold' : 'it holds'}.`),
        b.settings.vodMode === 'addons' ? '' : h('p.dim', null, 'To see them, set “Where movies and shows come from” to Add-ons.'), h('button.btn.primary', { onclick: () => x.sheet.close() }, 'Done'));
      focus();
      draw();
    };
    const fail = (e, again) => { if (over || e.message === 'cancelled') return; bad.textContent = e.message; if (again) { body.replaceChildren(h('button.btn', { onclick: again }, 'Try again')); focus(); } };
    const busy = () => { bad.textContent = ''; body.replaceChildren(h('div.spin.inline')); };
    const waiting = () => h('p.srcwait', { role: 'status' }, h('i.spin.tiny'), 'Waiting for you to approve…');
    const enter = (l, ok) => { for (const i of l) i.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); }); };

    async function plex() {
      busy();
      try {
        const { code, url } = await api.call('server:start', { type });
        if (over) return;
        body.replaceChildren(h('p', null, 'On your phone or computer, go to'), h('p.traktsite', null, url), h('p', null, 'sign in, and enter this code:'), h('p.linkcode.traktcode', null, code), waiting(), h('p.dim', null, 'You sign in on Plex’s own website. Homestand never sees your password.'));
        done(await api.call('server:wait'));
      } catch (e) { fail(e, plex); }
    }
    function jellyfin(was = '') {
      const i = h('input', { type: 'text', value: was, placeholder: '192.168.1.20:8096', 'aria-label': 'Server address', spellcheck: false, autocapitalize: 'off' });
      const next = async () => {
        const text = i.value;
        busy();
        try {
          const r = await api.call('server:start', { type, address: text });
          if (!over) sign(r, text);
        } catch (e) { if (!over) { jellyfin(text); fail(e); } }
      };
      enter([i], next);
      body.replaceChildren(h('p', null, 'The address you use to open Jellyfin in a browser:'), i, h('div.row', null, h('button.btn.primary', { onclick: next }, 'Next')));
      i.focus();
    }
    function sign({ code, name }, text) {
      const user = h('input', { type: 'text', placeholder: 'Username', 'aria-label': 'Username', autocomplete: 'off', spellcheck: false, autocapitalize: 'off' });
      const pass = h('input', { type: 'password', placeholder: 'Password', 'aria-label': 'Password', autocomplete: 'off' });
      const go = async () => { bad.textContent = ''; try { done(await api.call('server:password', { user: user.value, pass: pass.value })); } catch (e) { fail(e); } };
      enter([user, pass], go);
      const form = [user, pass, h('div.row', null, h('button.btn.primary', { onclick: go }, 'Sign in'))];
      if (!code) { body.replaceChildren(h('p', null, `Sign in to ${name}. The password goes only to your server and isn’t kept.`), ...form); focus(); return; }
      const other = h('button.btn', { onclick: () => { other.replaceWith(...form); user.focus(); } }, 'Use a password instead');
      body.replaceChildren(h('p', null, `Where you’re already signed in to ${name}, open your profile, choose Quick Connect, and enter this code:`), h('p.linkcode.traktcode', null, code), waiting(), other);
      other.focus();
      api.call('server:wait').then(done, (e) => fail(e, () => jellyfin(text)));
    }
    if (type === 'plex') plex(); else jellyfin();
  }
  function card({ card, label, draw }) {
    const l = x.state().settings.servers;
    const remove = (s) => x.openSheet(h('h2', null, `Remove ${s.name}?`), h('p', null, 'Nothing on the server changes. You can connect it again at any time.'),
      h('div.row', null, h('button.btn', { onclick: () => x.sheet.close() }, 'Keep'), h('button.btn.danger', { onclick: async () => { x.sheet.close(); try { x.apply(await api.call('server:remove', s.id)); draw(); } catch (e) { toast(e.message); } } }, 'Remove')));
    return card('Your own server', l.map((s) => h('div.set', null, label(s.name, [NAME[s.type], s.user && (s.type === 'plex' ? `shared by ${s.user}` : `signed in as ${s.user}`)].filter(Boolean).join(', ')), h('button.btn', { 'aria-label': `Remove ${s.name}`, onclick: () => remove(s) }, 'Remove'))),
      h('div.set', null, label('Connect Jellyfin or Plex', `Plays the movies and shows on a server you have at home. Files play as they are, so nothing has to be converted.${TV ? '' : ' Plex may ask for a Plex Pass or Remote Watch Pass away from home.'}`),
        h('div.row', null, h('button.btn', { onclick: () => connect('jellyfin', draw) }, 'Jellyfin'), h('button.btn', { onclick: () => connect('plex', draw) }, 'Plex'))));
  }
  return { card };
};
