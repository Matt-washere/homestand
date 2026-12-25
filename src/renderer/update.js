'use strict';
// Offers a new version of the Windows app when there is one (main/update.js finds and downloads it). The TV app has its own.
if (!window.HomestandTV) window.Update = (() => {
  const sheet = document.getElementById('sheet');
  let bar = null; // while the download is on show
  let going = false;
  const later = (n) => { localStorage.updateLater = JSON.stringify({ version: n.version, until: Date.now() + 3 * 864e5 }); sheet.close(); };
  const calm = () => !Player.isFull() && !document.querySelector('dialog[open]') && !Trailer.info().open && !document.activeElement?.matches('input, textarea');

  function offer(n) {
    App.openSheet(h('h2', null, `Homestand ${n.version} is ready`), h('div.upall', { tabindex: '0', 'aria-label': 'What’s new' }, n.all.map((v) => [n.all.length > 1 && h('h3', null, v.version), h('ul.upnotes', null, v.notes.map((t) => h('li', null, t)))])),
      h('p.dim', null, `A ${Math.round(n.size / 1e6)} MB download. Homestand closes for about a minute to install it, then opens again. Your settings and Library stay.`),
      h('div.row', null, h('button.btn.primary', { onclick: get }, 'Update now'), h('button.btn', { onclick: () => later(n) }, 'Later')));
  }
  function watch() {
    bar = h('i', { style: 'width:0' });
    App.openSheet(h('h2', null, 'Downloading the update'), h('div.pbar.upbar', null, bar), h('p.dim', null, 'You can close this and carry on. Homestand asks before it restarts.'));
  }
  async function get() {
    watch();
    if (going) return;
    going = true;
    try {
      await api.call('update:get');
      if (sheet.open && bar?.isConnected) install(); else ready();
    } catch (e) { failed(e.message); } finally { going = false; }
  }
  // They went on with something else during the download, so ask first, at a quiet moment.
  function ready() {
    if (!calm()) { setTimeout(ready, 20e3); return; }
    App.openSheet(h('h2', null, 'The update is ready'), h('p', null, 'Homestand closes for about a minute to install it, then opens again.'),
      h('div.row', null, h('button.btn.primary', { onclick: install }, 'Restart now'), h('button.btn', { onclick: () => sheet.close() }, 'Not now')));
  }
  async function install() {
    App.openSheet(h('h2', null, 'Installing the update'), h('p.dim', null, 'Homestand closes now and opens again in about a minute.'));
    try { await api.call('update:install'); } catch (e) { failed(e.message); }
  }
  function failed(m) {
    if (!sheet.open) { toast(m); return; }
    App.openSheet(h('h2', null, 'Not updated'), h('p', null, m), h('div.row', null, h('button.btn', { onclick: () => sheet.close() }, 'Close')));
  }
  api.on('update', (d) => { if (bar) bar.style.width = d.part * 100 + '%'; });

  async function look() {
    if (!App.updates || !App.offers || going) return;
    const n = await api.call('update:news').catch(() => null);
    if (!n) return;
    let l = null;
    try { l = JSON.parse(localStorage.updateLater || 'null'); } catch { /* ask */ }
    if (l && l.version === n.version && l.until > Date.now()) return;
    if (!calm()) { setTimeout(look, 60e3); return; }
    offer(n);
  }
  setTimeout(look, 12e3);
  setInterval(look, 6 * 3600e3);

  async function ask(b) {
    b.disabled = true;
    b.textContent = 'Looking…';
    try { if (going) watch(); else { const n = await api.call('update:news', true); if (n) offer(n); else toast('This is the newest version.'); } } catch (e) { toast(e.message); }
    b.disabled = false;
    b.textContent = 'Check for updates';
  }
  const row = () => App.updates && h('button.btn', { onclick: (e) => ask(e.currentTarget) }, 'Check for updates');
  return { row, look };
})();
