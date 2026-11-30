/* Avvio: navigazione, barra dei filtri, ricerca, disposizione, aggiornamento dal vivo. */
(function () {
  'use strict';
  const A = window.App, Ch = window.Charts, { $, $$, esc, MIN } = A, main = $('#main'), bar = $('#bar');
  let editing = false, uiVer = null, dark = null, lastKey = '';
  A.pageToken = 0;

  // ------------------------------------------------------------ barra laterale
  A.drawSide = () => {
    const cur = A.R.parts[0], keys = Object.keys(A.SECTIONS);
    $('#nav').innerHTML = keys.map((k, i) => `<a href="#/${k}" class="${cur === k ? 'active' : ''}" ${cur === k ? 'aria-current="page"' : ''} title="${i + 1}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${A.SECTIONS[k].icon}</svg><span>${A.SECTIONS[k].title}</span></a>`).join('');
    const d = A.S.config.dashboards, v = A.S.config.views;
    $('#side-views').innerHTML = (d.length ? `<h3>Dashboard</h3>${d.map((x) => `<a href="#/dashboard/${esc(x.id)}" class="${cur === 'dashboard' && A.R.parts[1] === x.id ? 'active' : ''}">${esc(x.name)}</a>`).join('')}` : '') + (v.length ? `<h3>Viste</h3>${v.map((x) => `<a href="${esc(x.hash)}" class="${location.hash === x.hash ? 'active' : ''}">★ ${esc(x.name)}</a>`).join('')}` : '');
  };

  // ------------------------------------------------------------ barra: schede interne e filtri
  function drawBar() {
    const s = A.SECTIONS[A.R.parts[0]], tk = A.tabKey(), td = A.tabDef(), sc = A.entityScope && A.entityScope();
    const tabs = s && s.tabs ? `<nav class="tabs" aria-label="${esc(s.title)}">${Object.entries(s.tabs).map(([k, t]) => `<a href="${esc(A.build({ parts: [A.R.parts[0], k], p: t.filters ? A.R.p : null, cmp: t.filters && A.R.cmp, filters: t.filters ? A.R.filters : {}, extra: {} }))}" class="${k === tk ? 'active' : ''}" ${k === tk ? 'aria-current="page"' : ''}>${esc(t.title)}</a>`).join('')}</nav>` : '';
    const isDash = A.R.parts[0] === 'dashboard' && A.S.config.dashboards.some((x) => x.id === A.R.parts[1]), withF = td.filters || isDash || !!sc, key = A.periodKey();
    let f = '';
    if (withF) {
      const timeLocked = sc && sc.span;
      const pills = Object.entries(A.R.filters).filter(([d]) => d !== 'src').flatMap(([d, vs]) => vs.map((v) => { const not = v.startsWith('!'), x = not ? v.slice(1) : v; return `<span class="pillf ${not ? 'not' : ''}"><button type="button" data-flip="${esc(d)}" data-v="${esc(x)}" title="Cambia tra è / non è">${esc(A.DIMS[d])} ${not ? 'non è' : 'è'} <b>${esc(A.label(d, x))}</b></button><button type="button" data-rm="${esc(d)}" data-v="${esc(x)}" aria-label="Togli filtro">✕</button></span>`; }));
      const src = A.R.filters.src || [];
      f = `<div class="filters">${timeLocked ? '' : `<button type="button" class="fbtn" data-per>${esc(A.periodLabel(key))}</button>`}${sc && sc.type === 'src' ? '' : `<div class="seg" data-src>${[['', 'Tutto'], ['claude', 'Claude'], ['chatgpt', 'ChatGPT']].map(([v, l]) => `<button type="button" data-v="${v}" class="${(src[0] || '') === v ? 'on' : ''}">${l}</button>`).join('')}</div>`}<button type="button" class="fbtn" data-add>+ Filtro</button>${key === 'tutto' && !timeLocked ? '' : `<button type="button" class="fbtn ${A.R.cmp ? 'on' : ''}" data-cmp aria-pressed="${A.R.cmp}" title="Confronta col periodo precedente (X)">Confronta</button>`}${pills.join('')}${Object.keys(A.R.filters).length ? '<button type="button" class="fbtn" data-clear>Togli tutti</button>' : ''}<button type="button" class="fbtn star" data-star title="Salva questa vista" aria-label="Salva questa vista">☆</button></div>`;
    }
    const canEdit = td.panels;
    bar.innerHTML = `<div class="bar-t"><button type="button" class="icon-btn burger" aria-label="Menu">☰</button>${tabs}${canEdit ? `<button type="button" class="fbtn edit ${editing ? 'on' : ''}" data-edit title="Disponi i pannelli (E)">${editing ? 'Fatto' : 'Disponi'}</button>` : ''}</div>${f}`;
    bar.classList.toggle('empty-bar', !tabs && !f);
    const on = (sel, fn) => { const e = $(sel, bar); if (e) e.addEventListener('click', fn); };
    on('.burger', () => document.body.classList.toggle('nav-open'));
    on('[data-edit]', () => setEditing(!editing));
    on('[data-per]', (e) => periodMenu(e.currentTarget));
    on('[data-cmp]', () => A.nav({ cmp: !A.R.cmp }));
    on('[data-clear]', () => A.nav({ filters: {} }));
    on('[data-add]', (e) => addFilter(e.currentTarget));
    on('[data-star]', async () => { const n = await A.dialog('Salva vista', `<div class="field"><label>Nome</label><input type="text" name="n" maxlength="60" required value="${esc(suggest())}"></div>`, (d) => $('[name=n]', d).value.trim()); if (n && await A.saveConfig({ views: [...A.S.config.views, { id: A.uid(), name: n, hash: A.build({ ...A.R, p: A.periodKey() }) }] }, 'Vista salvata')) A.drawSide(); });
    const sg = $('[data-src]', bar); if (sg) sg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; const fl = { ...A.R.filters }; if (b.dataset.v) fl.src = [b.dataset.v]; else delete fl.src; A.nav({ filters: fl }); });
    $$('[data-rm]', bar).forEach((b) => b.addEventListener('click', () => A.toggleFilter(b.dataset.rm, b.dataset.v, 'remove')));
    $$('[data-flip]', bar).forEach((b) => b.addEventListener('click', () => A.toggleFilter(b.dataset.flip, b.dataset.v, (A.R.filters[b.dataset.flip] || []).includes('!' + b.dataset.v) ? 'add' : 'not')));
  }
  const suggest = () => { const s = A.SECTIONS[A.R.parts[0]], f = Object.entries(A.R.filters).map(([d, v]) => A.label(d, v[0].replace('!', ''))).join(', '); return [f || (s ? s.title : A.entityTitle(A.R.parts[1], A.R.parts[2])), A.periodLabel(A.periodKey())].join(' · ').slice(0, 60); };
  function periodMenu(el) {
    const cur = A.periodKey(), r = A.range(cur), last = Math.min(A.addDays(r.to, -1), A.dFrom(A.S.todayKey));
    A.popBelow(el, null, A.PERIODS.map(([k, l]) => `<button role="menuitem" data-p="${k}" class="${k === cur ? 'on' : ''}"><span>${l}</span>${k === cur ? '✓' : ''}</button>`).join('') + `<hr><div class="pop-c"><input type="date" name="a" value="${A.dkey(r.from)}" max="${A.S.todayKey}" aria-label="Dal"><input type="date" name="b" value="${A.dkey(last)}" max="${A.S.todayKey}" aria-label="Al"><button type="button" class="mini-btn" data-ok>Usa</button></div>`);
    const set = (p) => { A.closePop(); if (A.R.parts[0] !== 'scheda') A.setPref('period', p); A.nav({ p }); };
    $$('#pop [data-p]').forEach((b) => b.addEventListener('click', () => set(b.dataset.p)));
    $('#pop [data-ok]').addEventListener('click', () => { const a = $('#pop [name=a]').value, b = $('#pop [name=b]').value; if (!a || !b) return; A.closePop(); A.nav({ p: a <= b ? `${a}..${b}` : `${b}..${a}` }); });
  }
  function addFilter(el) {
    const sc = A.entityScope(), dims = ['area', 'project', 'model', 'surface', 'effort', 'skill', 'sub', 'ctx', 'dow', 'branch', 'entry', 'quality'].filter((d) => !sc || sc.type !== d);
    const r = el.getBoundingClientRect(), at = { clientX: r.left, clientY: r.bottom };
    A.popAt(at, dims.map((d) => ({ label: A.DIMS[d], stay: true, fn: async () => {
      const F = A.F(), filters = { ...F.filters }; delete filters[d]; const res = await A.query({ from: F.from, to: F.to, filters, by: [d], limit: 300 }), cur = A.R.filters[d] || [];
      const rows = res.rows.filter((x) => x.k[0] !== '' && x.k[0] !== 'none'); if (!rows.length) { A.popAt(at, null, '<div class="pop-h">Nessun valore</div>'); return; }
      A.popAt(at, null, `<div class="pop-h">${esc(A.DIMS[d])}</div>${rows.length > 8 ? '<input type="search" placeholder="Cerca" class="pop-s">' : ''}<div class="pop-l">${rows.map((x, i) => `<label data-t="${esc(A.label(d, x.k[0], x).toLowerCase())}"><input type="checkbox" data-i="${i}" ${cur.includes(x.k[0]) ? 'checked' : ''}><span>${esc(A.label(d, x.k[0], x))}</span><small class="num">${A.fUSD(x.cost)}</small></label>`).join('')}</div>`);
      $$('#pop [data-i]').forEach((c) => c.addEventListener('change', () => { const v = $$('#pop [data-i]').filter((x) => x.checked).map((x) => rows[x.dataset.i].k[0]), f = { ...A.R.filters }; if (v.length) f[d] = v; else delete f[d]; A.nav({ filters: f }); }));
      const s = $('#pop .pop-s'); if (s) s.addEventListener('input', () => $$('#pop label').forEach((l) => { l.hidden = !l.dataset.t.includes(s.value.toLowerCase()); }));
    } })));
  }

  // ------------------------------------------------------------ disposizione dei pannelli
  const lkey = () => `${A.R.parts[0]}.${A.tabKey()}`;
  function arranged(list) {
    const L = A.layout(lkey()), order = (L.order || []).filter((id) => list.some((p) => p.id === id)); for (const p of list) if (!order.includes(p.id)) order.push(p.id);
    return { L, order: order.map((id) => list.find((p) => p.id === id)), hidden: new Set(L.hidden || []), span: L.span || {} };
  }
  function setEditing(v) { editing = v; document.body.classList.toggle('editing', v); A.Sfx.pop(); A.go(true); }
  function renderGrid(root) {
    const list = A.tabDef().panels(), a = arranged(list), k = lkey();
    if (editing) {
      const hid = a.order.filter((p) => a.hidden.has(p.id));
      root.insertAdjacentHTML('beforeend', `<div class="edit-bar">${hid.map((p) => `<button type="button" class="mini-btn" data-show="${p.id}">+ ${esc(p.title)}</button>`).join('')}<span class="spacer"></span><button type="button" class="mini-btn" data-reset>Ripristina</button></div>`);
      $$('[data-show]', root).forEach((b) => b.addEventListener('click', () => { A.setLayout(k, { ...a.L, hidden: [...a.hidden].filter((x) => x !== b.dataset.show) }); A.go(true); }));
      $('[data-reset]', root).addEventListener('click', () => { A.setLayout(k, null); A.go(true); });
    }
    const grid = document.createElement('div'); grid.className = 'grid'; root.appendChild(grid); let drag = null;
    for (const p of a.order) {
      if (a.hidden.has(p.id)) continue;
      const el = A.panel(grid, p, { span: a.span[p.id] });
      if (!editing) continue;
      el.draggable = true;
      el.addEventListener('dragstart', (e) => { drag = p.id; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
      el.addEventListener('dragend', () => { el.classList.remove('dragging'); $$('.drop-before', grid).forEach((x) => x.classList.remove('drop-before')); });
      el.addEventListener('dragover', (e) => { e.preventDefault(); $$('.drop-before', grid).forEach((x) => x.classList.remove('drop-before')); if (drag !== p.id) el.classList.add('drop-before'); });
      el.addEventListener('drop', (e) => { e.preventDefault(); if (!drag || drag === p.id) return; const o = a.order.map((x) => x.id).filter((x) => x !== drag); o.splice(o.indexOf(p.id), 0, drag); A.setLayout(k, { ...a.L, order: o }); A.Sfx.pop(); A.go(true); });
      $('[data-size]', el).addEventListener('click', () => { const z = [3, 4, 6, 8, 12], c = a.span[p.id] || p.span || 6; A.setLayout(k, { ...a.L, span: { ...a.span, [p.id]: z[(z.indexOf(c) + 1) % z.length] || 6 } }); A.go(true); });
      $('[data-hide]', el).addEventListener('click', () => { A.setLayout(k, { ...a.L, hidden: [...a.hidden, p.id] }); A.go(true); });
    }
  }

  // ------------------------------------------------------------ pagina
  A.go = (same) => {
    if (!A.S) return;
    A.R = A.parse(location.hash); A.closePop(); Ch.hideTip(); document.body.classList.remove('nav-open');
    if (!(A.R.parts[0] === 'scheda' || Object.hasOwn(A.SECTIONS, A.R.parts[0] || ''))) A.R = { parts: ['oggi'], filters: {}, extra: {}, p: null, cmp: false };
    const key = A.R.parts.join('/'), moved = key !== lastKey; lastKey = key;
    if (moved && !same) { A.Sfx.whoosh(); if (editing) { editing = false; document.body.classList.remove('editing'); } }
    A.pageToken++; A.newPage(); A.drawSide(); drawBar();
    const y = scrollY, root = document.createElement('div'); root.className = moved && !same ? 'page page-enter' : 'page calm-page';
    const s = A.SECTIONS[A.R.parts[0]];
    if (!moved) main.style.minHeight = main.offsetHeight + 'px';
    main.innerHTML = ''; main.appendChild(root);
    const nt = A.S.notices; if (nt.length) { root.insertAdjacentHTML('beforeend', `<div class="banner ${nt.some((x) => x.level === 'critical') ? 'crit' : ''}"><span>${nt.map((x) => esc(x.text)).join('<br>')}</span><button type="button" class="mini-btn">Ho capito</button></div>`); $('.banner button', root).addEventListener('click', async () => { await A.post('/api/notices/clear'); A.S.notices = []; A.go(true); }); }
    const box = document.createElement('div'); root.appendChild(box);
    try {
      if (A.R.parts[0] === 'scheda') A.renderEntity(box).catch((e) => { console.error(e); box.innerHTML = A.empty('Errore: ' + e.message); });
      else if (s.custom === 'dashboards') A.renderDashboards(box);
      else if (s.custom === 'settings') { box.className = 'grid settings'; A.renderSettings(box); }
      else renderGrid(box);
    } catch (e) { console.error(e); box.innerHTML = A.empty('Errore: ' + e.message); }
    document.title = (A.R.parts[0] === 'scheda' ? A.entityTitle(A.R.parts[1], A.R.parts[2]) : s.title) + ' · AI Usage Monitor';
    if (moved) scrollTo(0, 0); else { scrollTo(0, y); setTimeout(() => { main.style.minHeight = ''; }, 700); }
  };

  // ------------------------------------------------------------ ricerca (⌘K)
  function palette() {
    const d = $('#dlg'); if (d.open) d.close();
    const S = A.S, items = [];
    for (const [k, s] of Object.entries(A.SECTIONS)) { items.push(['Sezione', s.title, '#/' + k]); for (const [t, x] of Object.entries(s.tabs || {})) items.push([s.title, x.title, `#/${k}/${t}`]); }
    for (const x of S.config.dashboards) items.push(['Dashboard', x.name, '#/dashboard/' + x.id]); for (const x of S.config.views) items.push(['Vista', x.name, x.hash]);
    for (const p of S.meta.projects) if (A.hasPage('project', p.p)) items.push(['Progetto', A.projName(p.p), A.entityHash('project', p.p, false)]);
    for (const a of S.config.areas) items.push(['Area', a.name, A.entityHash('area', a.id, false)]); for (const m of S.meta.models) items.push(['Modello', A.label('model', m.m), A.entityHash('model', m.m, false)]);
    items.push(['Giorno', 'Oggi', A.entityHash('day', S.todayKey, false)], ['Giorno', 'Ieri', A.entityHash('day', A.dkey(A.addDays(A.dFrom(S.todayKey), -1)), false)]);
    for (const w of S.claude.weeks.slice(0, 12)) items.push(['Settimana', `${A.fDate(w.start)} – ${A.fDate(w.end)}`, A.entityHash('week', w.id, false)]);
    d.innerHTML = '<div class="pal"><input type="search" placeholder="Sezione, progetto, modello, data (24/11)…" aria-label="Cerca"><div class="pal-l" role="listbox"></div></div>'; d.classList.add('pal-d');
    const inp = $('input', d), l = $('.pal-l', d); let sel = 0, shown = [];
    const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const draw = () => {
      const q = norm(inp.value.trim()), ws = q.split(/\s+/).filter(Boolean); shown = items.filter((i) => { const t = norm(i[0] + ' ' + i[1]); return ws.every((w) => t.includes(w)); });
      const dm = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(q); if (dm) { let y = dm[3] ? Number(dm[3]) : new Date().getFullYear(); if (y < 100) y += 2000; let t = new Date(y, dm[2] - 1, dm[1]); if (!dm[3] && t.getTime() > Date.now()) t = new Date(y - 1, dm[2] - 1, dm[1]); if (t.getDate() === Number(dm[1]) && t.getMonth() === dm[2] - 1) shown.unshift(['Giorno', A.fDay(t.getTime()), A.entityHash('day', A.dkey(t.getTime()), false)]); }
      if (q) shown.sort((a, b) => norm(b[1]).startsWith(q) - norm(a[1]).startsWith(q)); shown = shown.slice(0, 12); sel = 0; paint();
    };
    const paint = () => { l.innerHTML = shown.map((i, n) => `<a role="option" aria-selected="${n === sel}" class="${n === sel ? 'on' : ''}" href="${esc(i[2])}"><small>${esc(i[0])}</small><span>${esc(i[1])}</span></a>`).join('') || A.empty('Nessun risultato'); $$('a', l).forEach((a) => a.addEventListener('click', () => d.close())); };
    inp.addEventListener('input', draw); inp.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % Math.max(1, shown.length); paint(); } else if (e.key === 'Enter' && shown[sel]) { e.preventDefault(); d.close(); location.hash = shown[sel][2]; } });
    d.addEventListener('close', () => d.classList.remove('pal-d'), { once: true }); d.oncancel = null; d.onclick = (e) => { if (e.target === d) d.close(); }; d.showModal(); draw(); inp.focus();
  }
  $('#btn-search').addEventListener('click', palette);

  // ------------------------------------------------------------ tema, suoni, tasti
  A.setTheme = (t) => { document.documentElement.dataset.theme = t; localStorage.setItem('aiud.theme', t); A.Sfx.pop(); $$('.panel').forEach((p) => p._repaint && p._repaint()); A.drawSide(); };
  A.syncBtns = () => { $('#btn-sound').classList.toggle('muted', !A.Sfx.isEnabled()); };
  $('#btn-theme').addEventListener('click', () => A.setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'));
  $('#btn-sound').addEventListener('click', () => { A.Sfx.toggle(); A.syncBtns(); A.Sfx.pop(); });
  addEventListener('hashchange', () => A.go());
  document.addEventListener('click', (e) => { if (document.body.classList.contains('nav-open') && !e.target.closest('#side, .burger')) document.body.classList.remove('nav-open'); });
  addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (A.S) palette(); return; }
    if (!A.S || $('#dlg').open || (e.target.matches && e.target.matches('input, textarea, select')) || e.metaKey || e.ctrlKey || e.altKey) return;
    const keys = Object.keys(A.SECTIONS), k = e.key.toLowerCase();
    if (/^[1-8]$/.test(k)) location.hash = '#/' + keys[Number(k) - 1];
    else if (k === 'e' && A.tabDef().panels) setEditing(!editing); else if (k === 't') $('#btn-theme').click();
    else if (k === 'r') A.post('/api/refresh').then(() => { A.Sfx.success(); A.toast('Aggiornato'); }).catch((er) => A.toast(er.message, true));
    else if (k === 'x' && A.filterable()) A.nav({ cmp: !A.R.cmp });
    else if (k === 'escape') { if (!$('#pop').hidden) A.closePop(); else if (Object.keys(A.R.filters).length) A.nav({ filters: {} }); }
  });
  setInterval(() => {
    const now = Date.now(); $$('[data-until]').forEach((el) => { el.textContent = A.fDur(Number(el.dataset.until) - now); });
    if (A.S) { const act = now - A.S.lastActivity < 3 * MIN; $('#live').classList.toggle('active', act); if ($('#live').classList.contains('on')) $('#live-text').textContent = act ? 'in uso' : 'aggiornato'; }
  }, 1000);

  // ------------------------------------------------------------ dati dal vivo
  let lastLive = 0, liveT = null;
  const live = () => { clearTimeout(liveT); const wait = Math.max(0, 4000 - (Date.now() - lastLive)); liveT = setTimeout(() => { lastLive = Date.now(); $$('.panel', main).forEach((p) => p._live && p._live()); }, wait); };
  function onSummary(d) {
    if (d.error) { main.innerHTML = A.empty(d.error); return; }
    if (uiVer && d.uiVersion && d.uiVersion !== uiVer && !$('#dlg').open) { location.reload(); return; }
    uiVer = uiVer || d.uiVersion; const prev = A.prev = A.S; A.S = d; A.applyPending();
    if (!prev) { A.syncBtns(); A.go(); return; }
    if (d.lastActivity > prev.lastActivity) A.Sfx.tick();
    const was = new Set(prev.alerts.map((a) => a.id)); for (const a of d.alerts) if (!was.has(a.id)) { A.Sfx.alert(); A.toast(a.name); }
    if (prev.claude.week.end !== d.claude.week.end) { A.Sfx.chime(); A.toast('Nuova settimana: limite di Claude azzerato'); }
    const pb = prev.planner.block, nb = d.planner.block; if (nb && (!pb || pb.start !== nb.start)) { A.Sfx.chime(); A.toast(`Nuova finestra da 5 ore fino alle ${A.fTime(nb.end)}`); }
    if (prev.todayKey !== d.todayKey) A.go(true); else live();
    if (JSON.stringify([prev.config.dashboards, prev.config.views]) !== JSON.stringify([d.config.dashboards, d.config.views])) A.drawSide();
  }
  function connect() {
    const es = new EventSource('/api/stream');
    es.addEventListener('summary', (e) => { $('#live').classList.add('on'); onSummary(JSON.parse(e.data)); });
    es.onerror = () => { $('#live').classList.remove('on'); $('#live-text').textContent = 'riconnessione…'; };
  }
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  connect();
  setTimeout(() => { if (!A.S) fetch('/api/summary').then((r) => r.json()).then((d) => { if (!A.S) onSummary(d); }).catch(() => {}); }, 4000);
})();
