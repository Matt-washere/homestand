'use strict';
// Settings, Sources: which of the add-ons' sources are listed, and how they look. What it all means is in looks.js; this is
// the page. A TV gets the questions and the ready-made looks; making your own, and rules, need a mouse and a keyboard.
const makeLooks = (x) => {
  const TV = !!window.HomestandTV;
  const { P, Q, R, KINDS, LOOKS, COLORS, AS_IS } = Looks;
  const LANES = { only: ['Only show', 'Nothing here, so everything is allowed'], first: ['Move to the top', 'Nothing here'], hide: ['Always hide', 'Nothing here'] };
  const EMOJI = ['•', '│', '⭐', '🎬', '🔊', '🌐', '💾', '👤', '🏷️', '⚡', '🎙️', '🔥', '🌸', '✦'];
  const copy = (v) => JSON.parse(JSON.stringify(v));

  // Badges, markers and text of one source, as looks.js laid them out.
  const bits = (line) => line.map((p) => (p.m ? h('i.smark' + (p.site ? '.site' : p.m[0] ? '' : '.pic'), { title: p.tip, 'aria-label': p.tip, style: p.m[0] ? `background:${p.m[0]};color:${p.m[1]}` : '' }, p.t) : p.c ? h('i.sbadge', { style: `background:${COLORS[p.c][0]};color:${COLORS[p.c][1]}` }, p.t) : p.t));
  // { top, more } to put in a card
  const drawn = (look, name) => ({ top: look[0][0] ? bits(look[0][0]) : [name], more: look[1].map((l) => h('span.sline', null, bits(l))) });

  // Made-up sources to try things on, written the way add-ons do.
  const src = (add, name, text, file, size) => ({ how: 'play', name, text, file, size: size * 1e9, add });
  const samples = (title, big, other, flag) => [
    src('Torrentio', '[TB+] Torrentio\n4k HDR', `${title}.2160p.BluRay.HDR.TrueHD.Atmos.7.1.x265-NOVA\n👤 156 💾 ${+(9.8 * big).toFixed(1)} GB ⚙️ Alder\n🇬🇧 / ${flag}`, `${title}.2160p.BluRay.HDR.TrueHD.Atmos.7.1.x265-NOVA.mkv`, 9.8 * big),
    src('AIOStreams', '[TB⚡] Comet 1080p', `📁 ${title}\n🎥 WEB-DL 🎞️ HEVC 🏷️ KITE\n🎧 DD+ 🔊 5.1\n📦 ${+(1.4 * big).toFixed(1)} GB 🔍 Birch\n🌐 🇬🇧 / ${flag}`, `${title}.1080p.WEB-DL.DDP5.1.H265-KITE.mkv`, 1.4 * big),
    src('PenguPlay', '𝐅𝐇𝐃 • 𝐏𝐞𝐧𝐠𝐮𝐏𝐥𝐚𝐲', `${title}\nʟᴀɴɢ • English\nꜱɪᴢᴇ • ${+(2.1 * big).toFixed(1)} GB`, '', 2.1 * big),
    src('Torrentio', '[TB+] Torrentio\n1080p', `${title}.${other}.1080p.WEBRip.x264\n👤 230 💾 ${+(2.6 * big).toFixed(1)} GB ⚙️ Cedar\n${flag}`, `${title}.1080p.WEBRip.x264.mkv`, 2.6 * big),
    src('AIOStreams', '[TB⏳] Meteor 720p', `📁 ${title}\n🎥 WEB-DL 🎞️ AVC\n📦 ${Math.round(600 * big)} MB 🔍 Dogwood`, `${title}.720p.WEB-DL.x264.mkv`, 0.6 * big),
    src('Torrentio', '[TB+] Torrentio\nCam', `${title}.HDCAM.English.x264\n👤 31 💾 ${+(0.9 * big).toFixed(1)} GB ⚙️ Elm`, `${title}.HDCAM.x264.mkv`, 0.9 * big)
  ];
  const SAMPLES = { movie: samples('The.Paper.Lantern.2024', 2.4, 'RUS', '🇷🇺'), show: samples('Harbor.Street.S02E03', 1.2, 'SPA', '🇪🇸'), anime: samples('Moonlit.Harbor.S01E05', 1, 'JPN', '🇯🇵') };
  const isDub = (s) => /🇬🇧.*🇯🇵/u.test(s.text);

  let cur = 'all';
  let adv = false;
  let lane = 'hide';
  let everyLang = false;
  let all; // the whole setup
  let one; // the part being changed
  let mine;
  let saving = 0;
  const store = () => {
    clearTimeout(saving);
    const v = copy(all);
    x.state().settings.srcSetup = v; // at once, for anything drawn meanwhile
    saving = setTimeout(() => x.save({ srcSetup: v }), 350);
  };
  const like = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Movies, shows and anime follow Everything until something is changed for them.
  const keep = () => { if (cur === 'all' || all.sets[cur] || !like(one, all.sets.all)) all.sets[cur] = copy(one); store(); };
  const own = () => one.look.startsWith('my:');
  const layout = () => Looks.layout(all, one.look);
  const btn = (key, text, on, go, more = {}) => h('button.btn.pickb' + (on ? '.on' : ''), { type: 'button', 'data-k': key, 'aria-pressed': on == null ? null : String(!!on), onclick: go, ...more }, text);
  // Redrawing keeps the highlight (or the keyboard's place) on the same button.
  function redraw(box, kids) {
    const on = box.contains(document.activeElement) && document.activeElement.dataset.k;
    box.replaceChildren(...kids.flat().filter(Boolean));
    const to = on && [...box.querySelectorAll('[data-k]')].find((e) => e.dataset.k === on);
    if (to) { if (window.TV?.land) window.TV.land(to); else to.focus({ preventScroll: true }); }
  }
  const row = (name, hint, ...kids) => h('div.set.askset', null, h('div', null, h('b', null, name), hint && h('small', null, hint)), h('div.row', { role: 'group', 'aria-label': name }, ...kids));

  function page() {
    all = copy(Looks.setup(x.state().settings.srcSetup));
    mine = all.mine;
    if (!KINDS[cur]) cur = 'all';
    one = copy(all.sets[cur] || all.sets.all);
    if (TV) adv = false;

    const kindBox = h('div');
    const askBox = h('div');
    const ruleBox = h('section.sgroup');
    const addBox = h('div');
    const lookBox = h('div');
    const sum = h('p.dim.lksum', { role: 'status' });
    const list = h('div.lklist');
    const changed = () => { keep(); drawKinds(); preview(); };

    // ---- what it's for ----
    const go = (k) => { pop(null); cur = k; one = copy(all.sets[k] || all.sets.all); drawAll(); };
    function drawKinds() {
      const others = Object.keys(KINDS).filter((k) => k !== 'all' && all.sets[k]);
      const text = cur === 'all' ? (others.length ? `${others.map((k) => KINDS[k]).join(' and ')} ${others.length > 1 ? 'have their own setups' : 'has its own setup'}.` : 'Used for movies, TV shows and anime. Choose one to give it a setup of its own.')
        : all.sets[cur] ? `${KINDS[cur]} ${cur === 'anime' ? 'has its' : 'have their'} own setup.` : `The same as everything else for now. What you change below counts for ${cur === 'show' ? 'TV shows' : KINDS[cur].toLowerCase()} only.`;
      redraw(kindBox, [h('div.row', { role: 'group', 'aria-label': 'What this setup is for' }, Object.entries(KINDS).map(([k, n]) => btn(`kind ${k}`, [k === 'all' && others.length ? 'Everything else' : n, k !== 'all' && all.sets[k] && h('i.owndot', { title: 'Has its own setup' })], k === cur, () => go(k)))),
        h('p.dim', null, text, ' ', cur !== 'all' && all.sets[cur] && h('button.link', { 'data-k': 'same', onclick: () => { all.sets[cur] = null; store(); go(cur); if (TV) window.TV.land(kindBox.querySelector('.on')); } }, 'Use the same as everything else'))]);
    }

    // ---- which ones ----
    function drawAsk() {
      const { f } = one;
      const set = (fn) => { fn(); changed(); drawAsk(); };
      redraw(askBox, [...Q.map(([k, name, kind, opts, none]) => {
        let l = opts;
        if (k === 'lang') l = opts.filter((o) => everyLang || Looks.COMMON.includes(o) || f.lang.includes(o));
        return row(name, k === 'first' ? (cur === 'anime' || cur === 'all' ? '' : 'Dubs are told apart for anime only.') : '', btn(`${k} none`, none, !f[k].length, () => set(() => { f[k] = []; })),
          l.map((o) => btn(`${k} ${o}`, o, f[k].includes(o), () => set(() => { f[k] = f[k].includes(o) ? f[k].filter((q) => q !== o) : kind === 'one' ? [o] : [...f[k], o]; }))),
          k === 'lang' && btn('lang more', everyLang ? 'Fewer languages' : 'More languages', null, () => { everyLang = !everyLang; drawAsk(); }));
      }), (!TV || f.words.length > 0) && (() => {
        const i = !TV && h('input', { type: 'text', placeholder: 'Type a word', 'aria-label': 'Word to leave out', spellcheck: 'false' });
        return row('Leave out words', TV ? 'Press one to take it off the list.' : 'Any source with this word in it.', f.words.map((w) => btn(`word ${w}`, `${w}  ×`, true, () => set(() => { f.words = f.words.filter((q) => q !== w); }), { 'aria-label': `Remove ${w}` })),
          i && h('form.row', { onsubmit: (e) => { e.preventDefault(); const v = i.value.trim(); if (v && !f.words.includes(v)) { set(() => f.words.push(v)); askBox.querySelector('input').focus(); } } }, i, h('button.btn', null, 'Add')));
      })()]);
    }

    // ---- rules (Advanced) ----
    let drag = null;
    const toLane = (id, to = lane) => { for (const k in one.rules) one.rules[k] = one.rules[k].filter((q) => q !== id); one.rules[to].push(id); changed(); drawRules(); };
    function drawRules() {
      ruleBox.hidden = !adv;
      if (!adv) { ruleBox.replaceChildren(); return; }
      const word = h('input', { type: 'text', placeholder: 'Any word', 'aria-label': 'Any word', spellcheck: 'false' });
      const gb = h('input.gb', { type: 'text', inputmode: 'decimal', placeholder: 'Size in GB', 'aria-label': 'Size in GB' });
      redraw(ruleBox, [h('h2', null, 'Your own rules'), h('p.dim', null, 'Drag a block into a row, or click a row and then a block. These work on top of the choices above.'),
        h('div.row.lktray', null, Object.keys(R).map((k) => h('button.lkp', { type: 'button', draggable: true, 'data-k': `rule ${k}`, ondragstart: (e) => { e.dataTransfer.setData('text/plain', ''); drag = { rule: k }; }, ondragend: () => { drag = null; }, onclick: () => toLane(k) }, R[k][0]))),
        h('form.row.lktray', { onsubmit: (e) => { e.preventDefault(); if (word.value.trim()) toLane(`w:${word.value.trim().slice(0, 60)}`); } }, word, h('button.btn', null, 'Add word'), gb, h('button.btn', { type: 'button', onclick: () => { const v = parseFloat(gb.value.replace(',', '.')); if (v > 0) toLane(`g:${v}`); } }, 'Add over this size')),
        Object.entries(LANES).map(([k, [name, none]]) => h('div.set.askset', null, h('b', null, name), h('div.lkdrop.row' + (k === lane ? '.now' : ''), {
          tabindex: '0', role: 'group', 'data-k': `lane ${k}`, 'aria-label': `${name} row`, onclick: () => { lane = k; drawRules(); }, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { lane = k; drawRules(); } },
          ondragover: (e) => { if (drag?.rule) { e.preventDefault(); e.currentTarget.classList.add('over'); } }, ondragleave: (e) => e.currentTarget.classList.remove('over'), ondrop: (e) => { if (!drag?.rule) return; e.preventDefault(); e.stopPropagation(); lane = k; toLane(drag.rule, k); }
        }, one.rules[k].length ? one.rules[k].map((id) => {
          const out = (e) => { e.preventDefault(); e.stopPropagation(); one.rules[k] = one.rules[k].filter((q) => q !== id); changed(); drawRules(); };
          return h('button.lkp', { type: 'button', draggable: true, 'aria-label': `Remove ${Looks.rule(id)[0]}`, ondragstart: (e) => { e.dataTransfer.setData('text/plain', ''); drag = { rule: id }; }, ondragend: () => { drag = null; }, onclick: out, oncontextmenu: out }, `${Looks.rule(id)[0]}  ×`);
        }) : h('span.dim', null, none))))]);
    }

    // ---- which add-ons get the look ----
    function drawAdds() {
      const l = (x.state().settings.addons || []).filter((a) => !a.does || a.does.includes('stream'));
      addBox.hidden = l.length < 2 || one.look === AS_IS;
      redraw(addBox, addBox.hidden ? [] : [row('Use this look for', 'The rest keep the look they come with. What you leave out above counts for all of them.', l.map((a) => btn(`add ${a.id}`, a.name, !one.off.includes(a.id), () => { one.off = one.off.includes(a.id) ? one.off.filter((q) => q !== a.id) : [...one.off, a.id]; changed(); drawAdds(); })))]);
    }

    // ---- looks ----
    const sample = () => (SAMPLES[cur] || SAMPLES.anime)[0];
    const facts = (s, kind) => Looks.read(s, { anime: kind === 'anime', addon: s.add, dub: kind === 'anime' && isDub(s) });
    function lookCard(id, name, l) {
      const s = sample();
      const kind = cur === 'all' ? 'anime' : cur;
      const d = l && drawn([Looks.render(l[0], facts(s, kind)), Looks.render(l[1], facts(s, kind))], s.add);
      return h('button.lkcard' + (id === one.look ? '.on' : ''), { type: 'button', 'data-k': `look ${id}`, 'aria-pressed': String(id === one.look), onclick: () => { one.look = id; pop(null); changed(); start(); drawLooks(); drawAdds(); } },
        h('small', null, name), h('b', null, d ? d.top : s.name.replace('\n', ' ')), d ? d.more : h('span.sline', null, s.text.split('\n').slice(1).join('\n')));
    }
    function drawLooks() {
      const m = Object.keys(mine);
      redraw(lookBox, [m.length > 0 && h('h3', null, 'Your own'), m.length > 0 && h('div.lkcards', null, m.map((n) => lookCard(`my:${n}`, n, mine[n]))), m.length > 0 && h('h3', null, 'Ready-made'),
        h('div.lkcards', null, lookCard(AS_IS, AS_IS, null), Object.keys(LOOKS).map((n) => lookCard(n, n, LOOKS[n])))]);
      if (!TV) heading();
    }
    function preview() {
      const n = Object.values(one.rules).flat().length;
      const { f } = one;
      const or = (l) => l.join(' or ');
      sum.textContent = `${f.res.length ? `Showing ${or(f.res.map((r) => (r === 'Lower' ? 'lower quality' : r)))}` : 'Showing every quality'}${f.lang.length ? ` with ${or(f.lang)} sound` : ' in any language'}${f.max[0] ? `, up to ${f.max[0]}` : ''}.${f.lang.length && !f.hide.includes('Language not stated') ? ' Sources that don’t say their language stay in.' : ''}${n ? ` Plus ${n} rule${n > 1 ? 's' : ''} of your own${TV ? ', made on a PC' : ''}.` : ''}`;
      if (TV) return;
      const kinds = Object.keys(SAMPLES).filter((k) => (cur === 'all' ? !all.sets[k] : k === cur));
      const l = (kinds.length ? kinds : ['movie']).flatMap((k) => Looks.apply(cur === 'all' ? SAMPLES[k].filter((_, i) => i % 3 === { movie: 0, show: 1, anime: 2 }[k] || (k === 'anime' && i === 0)) : SAMPLES[k], { sets: { all: { ...one, off: [] } }, mine }, k, { dub: isDub }).map((q) => ({ ...q, k })));
      l.sort((a, b) => !!a.why - !!b.why);
      list.replaceChildren(...l.map(({ s, why, look, k }) => { const d = look && drawn(look, s.add); return h('div.lksrc' + (why ? '.gone' : ''), null, cur === 'all' && h('small', null, KINDS[k]), h('b', null, d ? d.top : s.name), d ? d.more : h('span.sline', null, s.text), why && h('em', null, `Left out: ${why}`)); }));
    }

    // ---- making your own (not on a TV) ----
    const popBox = h('div.lkpop', { hidden: true });
    let pop = () => {};
    let start = () => {};
    let heading = () => {};
    let editor = null;
    if (!TV) {
      const boxes = [0, 1].map((i) => h('div.lked' + (i ? '' : '.one'), { contenteditable: 'plaintext-only', role: 'textbox', 'aria-multiline': String(!!i), 'aria-label': i ? 'Details' : 'Top line', spellcheck: 'false' }));
      let last = boxes[1];
      let range = null;
      let past = [];
      let now = '';
      const label = h('span.dim');
      const nm = h('input', { type: 'text', maxlength: '40', 'aria-label': 'Name of this look' });
      const undo = h('button.link', { type: 'button', onclick: () => { if (!past.length) return; pop(null); now = past.pop(); const l = JSON.parse(now); if (own()) mine[one.look.slice(3)] = l; fill(l); undo.disabled = !past.length; changed(); drawLooks(); } }, 'Undo');
      const del = h('button.link', { type: 'button', onclick: () => {
        if (del.textContent === 'Delete') { del.textContent = 'Really delete?'; setTimeout(() => { del.textContent = 'Delete'; }, 3000); return; }
        del.textContent = 'Delete';
        const was = one.look;
        delete mine[was.slice(3)];
        for (const s of Object.values(all.sets)) if (s && s.look === was) s.look = 'Badges';
        one.look = 'Badges';
        changed(); start(); drawLooks();
      } }, 'Delete');
      const free = (n) => { let to = n; for (let i = 2; Object.hasOwn(mine, to); i++) to = `${n} ${i}`; return to; };
      nm.addEventListener('change', () => {
        const v = nm.value.trim();
        const was = one.look.slice(3);
        if (!own() || !v || v === was || v === '__proto__') { heading(); return; }
        const to = free(v);
        mine = all.mine = Object.fromEntries(Object.entries(mine).map(([k, l]) => [k === was ? to : k, l]));
        for (const s of Object.values(all.sets)) if (s && s.look === `my:${was}`) s.look = `my:${to}`;
        one.look = `my:${to}`;
        changed(); drawLooks();
      });
      nm.addEventListener('keydown', (e) => { if (e.key === 'Enter') nm.blur(); });
      heading = () => {
        editor.hidden = one.look === AS_IS;
        label.textContent = own() ? 'Name' : `Changing “${one.look}” saves a copy. The original stays as it is.`;
        nm.hidden = del.hidden = !own();
        if (document.activeElement !== nm) nm.value = own() ? one.look.slice(3) : '';
      };
      const read = () => boxes.map((ed) => {
        const out = [];
        const into = (n) => { for (const c of n.childNodes) { if (c.o) out.push({ ...c.o }); else if (c.nodeType === 3) { const s = c.data.replace(/\u200b/g, ''); if (s) out.push(s); } else if (c.nodeName === 'BR') out.push('\n'); else into(c); } };
        into(ed);
        return out;
      });
      const face = (c) => {
        const { o } = c;
        c.replaceChildren(...[o.c && h('span.lkdot', { style: `background:${COLORS[o.c][0]}` }), o.b?.trim() && h('small', null, o.b.trim()), P[o.k][2] && o.v ? o.v : P[o.k][0], o.a?.trim() && h('small', null, o.a.trim()), h('span.lkx', { title: 'Remove', onclick: (e) => { e.stopPropagation(); cut(c); } }, '×')].filter(Boolean));
      };
      const stop = () => { drag = null; tray.classList.remove('bin'); };
      function chip(o) {
        const c = h('span.lkp', { contenteditable: 'false', draggable: true, onclick: (e) => { e.stopPropagation(); pop(c); }, oncontextmenu: (e) => { e.preventDefault(); cut(c); }, ondragstart: (e) => { e.dataTransfer.setData('text/plain', ''); pop(null); drag = { o: c.o, from: c }; tray.classList.add('bin'); }, ondragend: stop });
        c.o = { ...o };
        face(c);
        return c;
      }
      // Its icon or dot goes with it; words stay.
      function cut(c) {
        pop(null);
        let n = c.previousSibling;
        while (n && n.nodeType === 3) {
          const p = n.previousSibling;
          n.data = n.data.replace(/[^\p{L}\p{N}\n]+$/u, '');
          if (n.data) break;
          n.remove();
          n = p;
        }
        c.remove();
        edited();
      }
      function fill(l) { boxes.forEach((ed, i) => ed.replaceChildren(...l[i].flatMap((q) => (typeof q === 'string' ? [q] : [chip(q), '\u200b'])))); range = null; }
      function edited() {
        const l = read();
        const j = JSON.stringify(l);
        if (j === now) return;
        past.push(now);
        now = j;
        // A ready-made look is never changed itself, nor one that something else uses.
        if (!own()) one.look = `my:${free(`My ${one.look}`.slice(0, 36))}`;
        else if (Object.entries(all.sets).some(([k, s]) => k !== cur && s && s.look === one.look)) one.look = `my:${free(`${one.look.slice(3, 24)} for ${cur === 'all' ? 'the rest' : KINDS[cur]}`)}`;
        mine[one.look.slice(3)] = l;
        undo.disabled = false;
        changed(); drawLooks();
      }
      start = () => { pop(null); past = []; undo.disabled = true; fill(copy(layout() || [[], []])); now = JSON.stringify(read()); };
      const inside = (ed, r) => r && ed.contains(r.startContainer) && !r.startContainer.parentElement.closest('.lkp');
      function put(node, r = range, ed = last) {
        const fr = document.createDocumentFragment();
        const z = document.createTextNode('\u200b');
        if (!inside(ed, r)) r = null;
        if (node.o) {
          const q = document.createRange();
          q.selectNodeContents(ed);
          if (r) q.setEnd(r.startContainer, r.startOffset);
          const before = q.cloneContents().textContent.replace(/\u200b/g, '');
          if (before && !/\s$/.test(before)) fr.append(' ');
        }
        fr.append(node, z);
        if (r) { r.deleteContents(); r.insertNode(fr); } else ed.append(fr);
        range = document.createRange();
        range.setStart(z, 1);
        range.collapse(true);
        last = ed;
        if (document.activeElement === ed) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
        edited();
      }
      for (const ed of boxes) {
        const note = () => { const s = getSelection(); if (s.rangeCount && ed.contains(s.getRangeAt(0).startContainer)) { last = ed; range = s.getRangeAt(0).cloneRange(); } };
        ed.addEventListener('focus', () => { last = ed; });
        for (const n of ['keyup', 'mouseup', 'blur']) ed.addEventListener(n, note);
        ed.addEventListener('keydown', (e) => { if (e.key === 'Escape') { pop(null); return; } if (!e.ctrlKey) e.stopPropagation(); if (e.key === 'Enter' && ed === boxes[0]) e.preventDefault(); });
        ed.addEventListener('input', () => { note(); pop(null); edited(); });
        ed.addEventListener('dragover', (e) => { if (drag && !drag.rule) { e.preventDefault(); e.stopPropagation(); ed.classList.add('over'); } });
        ed.addEventListener('dragleave', () => ed.classList.remove('over'));
        ed.addEventListener('drop', (e) => {
          e.preventDefault();
          e.stopPropagation();
          ed.classList.remove('over');
          if (!drag || drag.rule) return;
          const r = document.caretRangeFromPoint(e.clientX, e.clientY);
          const d = drag;
          stop();
          if (!d.from) { put(d.text ? document.createTextNode(d.text) : chip(d.o), r, ed); return; }
          if (r && d.from.contains(r.startContainer)) return;
          const c = chip(d.o);
          if (inside(ed, r)) r.insertNode(c); else ed.append(c);
          c.after('\u200b');
          d.from.remove();
          edited();
        });
      }
      const tray = h('div.lkbin');
      const block = (kid, cls, what) => h('button.lkp' + cls, { type: 'button', draggable: true, onmousedown: (e) => { if (e.button === 0) e.stopPropagation(); }, ondragstart: (e) => { e.dataTransfer.setData('text/plain', ''); drag = what(); }, ondragend: stop, onclick: () => { const d = what(); put(d.text ? document.createTextNode((/^[•│]/.test(d.text) ? ' ' : '') + d.text) : chip(d.o)); } }, kid);
      editor = h('div.lkedit', null, h('div.row', null, label, nm, h('div.grow'), del, undo), h('h3', null, 'Top line'), boxes[0], h('h3', null, 'Details'), boxes[1],
        h('p.dim', null, 'Click a block to add it, or drag it in. Type anything around the blocks. Click a block in a box to change its color or words. To remove it, click its ×, right-click it, or drag it out.'), tray);
      editor.trays = () => tray.replaceChildren(h('div.row', null, Object.keys(P).filter((k) => adv || !P[k][3]).map((k) => block(P[k][0], '', () => ({ o: { k } })))), h('div.row', null, EMOJI.map((t) => block(t, '.emo', () => ({ text: `${t} ` })))), h('p.binsay', null, 'Drop here to remove it'));

      pop = (c) => {
        popBox.hidden = true;
        popBox.replaceChildren();
        if (!c) return;
        const { o } = c;
        const upd = () => { face(c); edited(); };
        const part = (q, ...kids) => popBox.append(h('p', null, q), h('div.row', null, ...kids));
        const text = (key, name, ph) => h('input', { type: 'text', value: o[key] ?? ph ?? '', maxlength: '60', 'aria-label': name, oninput: (e) => { o[key] = e.target.value; upd(); }, onkeydown: (e) => { if (e.key === 'Enter' || e.key === 'Escape') pop(null); } });
        if (P[o.k][2]) part('What should it say?', text('v', 'Label', P[o.k][2]));
        if (o.k === 'lang') part('How should languages be written?', [[undefined, 'English + Japanese'], ['short', 'EN + JA']].map(([v, n]) => btn('', n, o.v === v, () => { if (v) o.v = v; else delete o.v; upd(); pop(c); })));
        if (!/mark$/.test(o.k)) part('Color', btn('', 'Plain', !o.c, () => { delete o.c; upd(); pop(c); }), Object.keys(COLORS).map((k) => h('button.lksw' + (o.c === k ? '.on' : ''), { type: 'button', title: k, 'aria-label': `${k} badge`, style: `background:${k === 'gray' ? '#5b6078' : COLORS[k][0]}`, onclick: () => { o.c = k; upd(); pop(c); } })));
        if (adv) part('Extra text, shown only when a source has this', h('label.lkmini', null, 'In front of it', text('b', 'In front of it')), h('label.lkmini', null, 'Behind it', text('a', 'Behind it')));
        if (!popBox.childNodes.length) popBox.append(h('p', null, 'A small sign that tells add-ons or sites apart. Point at one to see its name.'));
        popBox.hidden = false;
        const at = c.getBoundingClientRect();
        const to = editor.getBoundingClientRect();
        const z = to.width / editor.offsetWidth || 1; // the page may be shown larger or smaller
        popBox.style.left = `${Math.max(0, Math.min((at.left - to.left) / z, editor.offsetWidth - popBox.offsetWidth))}px`;
        popBox.style.top = `${(at.bottom - to.top) / z + 8}px`;
      };
      editor.append(popBox);
    }

    // ---- giving it to someone else ----
    const code = h('input', { type: 'text', placeholder: 'Paste a code', 'aria-label': 'Setup code', spellcheck: 'false' });
    const said = h('small', { role: 'status' }, 'A code holds your choices and looks only, never add-on links or keys.');
    const share = TV ? h('div.set', null, h('div', null, h('b', null, 'Bring a setup from your PC'), h('small', null, 'Make your own look in Homestand on a PC, copy its code there, and send it from your phone or computer.')), h('button.btn', { 'data-k': 'phone', onclick: x.phoneSetup }, 'Send a code'))
      : h('div.set.askset', null, h('div', null, h('b', null, 'Share this setup'), said), h('div.row', null, h('button.btn', { type: 'button', onclick: async () => { const c = Looks.pack(all); code.value = c; try { await navigator.clipboard.writeText(c); said.textContent = 'Copied. It holds your choices and looks only, never add-on links or keys.'; } catch { code.select(); said.textContent = 'The code is in the box. Copy it from there.'; } } }, 'Copy code'), code,
        h('button.btn', { type: 'button', onclick: () => { try { all = Looks.unpack(code.value, all); mine = all.mine; store(); go('all'); said.textContent = 'Setup loaded.'; } catch (e) { said.textContent = e.message; } } }, 'Use code')));

    const modes = !TV && h('div.row.lkmodes', { role: 'group', 'aria-label': 'How much to show' }, [['Simple', false], ['Advanced', true]].map(([n, v]) => h('button.btn.pickb' + (adv === v ? '.on' : ''), { type: 'button', 'aria-pressed': String(adv === v), onclick: (e) => { adv = v; pop(null); for (const b of e.currentTarget.parentElement.children) { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } drawRules(); editor.trays(); } }, n)));
    function drawAll() { drawKinds(); drawAsk(); drawRules(); drawAdds(); start(); drawLooks(); preview(); }
    const group = (name, ...kids) => h('section.sgroup', null, h('h2', null, name), ...kids);
    const main = h('div.lkmain', null, modes, group('What is this for?', kindBox), group('Which sources do you want to see?', sum, askBox), !TV && ruleBox, group('How should they look?', h('p.dim', null, TV ? 'Choose one. You can make your own on a PC.' : 'Click one to use it, then change anything you like below it.'), lookBox, editor, addBox), group(TV ? 'More' : 'Share', share));
    if (editor) editor.trays();
    drawAll();
    const wrap = h('div.lkpage', null, main, !TV && h('aside.lkside', null, h('h2', null, 'Preview'), list, h('p.dim', null, 'Made-up sources, to show what your choices do.')));
    // Dropped anywhere else: a block goes away. Pressed anywhere else: its options close.
    wrap.addEventListener('dragover', (e) => { if (drag?.from) e.preventDefault(); });
    wrap.addEventListener('drop', (e) => { if (drag?.from) { e.preventDefault(); const c = drag.from; drag = null; wrap.querySelector('.lkbin').classList.remove('bin'); c.querySelector('.lkx').click(); } });
    wrap.addEventListener('mousedown', (e) => { if (!e.target.closest('.lkpop, .lked .lkp')) pop(null); });
    return [wrap];
  }

  // ---- for the lists of sources ----
  // Every source of one add-on, ready to show: [{ s, why, look: { top, more } or null }]. The ones to leave out come last.
  const arranged = (l, ref, a, o = {}) => Looks.apply(l, x.state().settings.srcSetup, Looks.kindOf(ref, o.anime), { id: a.id, addon: a.name, dub: o.dub }).map((q) => ({ s: q.s, why: q.why, get look() { return q.look && drawn(q.look, a.name); } })); // drawn when asked for: a TV shows only the first of a long list
  return { page, arranged };
};
