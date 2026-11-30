/* Dashboard personali: si creano, si spostano e si modificano da qui, senza scrivere codice. */
(function () {
  'use strict';
  const A = window.App, { esc, $, $$ } = A;
  const list = () => A.S.config.dashboards;
  const save = (d, msg) => A.saveConfig({ dashboards: d }, msg);
  const clean = (s) => ({ title: s.title, type: s.type, metric: s.metric, by: s.by || null, by2: s.by2 || null, period: s.period || 'global', filters: s.filters || {}, limit: s.limit || 12 });
  const PRESETS = [
    ['Settimana', [['Valore', 'number', 'cost', null, null, 3, 'sett'], ['Token', 'number', 'tok', null, null, 3, 'sett'], ['Sessioni', 'number', 'sessions', null, null, 3, 'sett'], ['Cache', 'number', 'cacheHit', null, null, 3, 'sett'], ['Giorno per giorno', 'bars', 'cost', 'day', 'area', 8, 'sett'], ['Progetti', 'hbars', 'cost', 'project', null, 4, 'sett']]],
    ['Un\'area', [['Valore', 'number', 'cost', null, null, 4], ['Messaggi', 'number', 'prompts', null, null, 4], ['Giorni attivi', 'number', 'days', null, null, 4], ['Andamento', 'bars', 'cost', 'time', 'project', 12], ['Progetti', 'donut', 'cost', 'project', null, 6], ['Modelli', 'hbars', 'cost', 'model', null, 6]]],
    ['Efficienza', [['Cache', 'line', 'cacheHit', 'time', null, 6], ['Contesto medio', 'line', 'ctxAvg', 'time', null, 6], ['Valore per risposta', 'line', 'costPerN', 'time', 'model', 6], ['Sessioni', 'scatter', 'cost', 'session', null, 6]]]
  ];
  // ------------------------------------------------------------ editor del grafico, con anteprima vera
  A.editWidget = (spec) => {
    const s = { title: '', type: 'bars', metric: 'cost', by: 'time', by2: null, period: 'global', filters: {}, limit: 12, ...JSON.parse(JSON.stringify(spec || {})) };
    const dims = Object.entries(A.DIMS).filter(([k]) => k !== 'hourStart'), ent = { src: [['claude', 'Claude'], ['chatgpt', 'ChatGPT']], area: A.S.config.areas.map((a) => [a.id, a.name]), project: A.S.meta.projects.map((p) => [p.p, A.projName(p.p)]), model: A.S.meta.models.map((m) => [m.m, A.label('model', m.m)]) };
    A.dlgInit = (d) => {
      const read = () => { s.title = $('[name=title]', d).value; s.type = $('[name=type]', d).value; s.metric = $('[name=metric]', d).value; s.by = $('[name=by]', d).value || null; s.by2 = $('[name=by2]', d).value || null; s.period = $('[name=period]', d).value; s.limit = Number($('[name=limit]', d).value) || 12; s.filters = {}; for (const k of Object.keys(ent)) { const v = $(`[name=f-${k}]`, d).value; if (v) s.filters[k] = [v]; } };
      let n = 0;
      const prev = async () => {
        read(); const need = A.W.NEEDS[s.type]; $('[data-by]', d).hidden = !need.includes('by'); $('[data-by2]', d).hidden = !need.includes('by2'); $('[data-limit]', d).hidden = !['hbars'].includes(s.type);
        if (need.includes('by') && !s.by) { s.by = s.type === 'matrix' ? 'dow' : s.type === 'scatter' ? 'session' : ['hbars', 'donut', 'treemap', 'table'].includes(s.type) ? 'project' : 'time'; $('[name=by]', d).value = s.by; }
        if (s.type === 'scatter' && !['session', 'project', 'model'].includes(s.by)) { s.by = 'session'; $('[name=by]', d).value = 'session'; }
        if (['donut', 'treemap', 'hbars'].includes(s.type) && s.by === 'time') { s.by = 'project'; $('[name=by]', d).value = 'project'; }
        if (s.type === 'matrix' && !s.by2) { s.by2 = 'hour'; $('[name=by2]', d).value = 'hour'; }
        $('[name=title]', d).placeholder = auto(s); const me = ++n, box = $('[data-prev]', d);
        try { const D = await A.W.load(s, A.F()); if (me === n) A.W.draw(box, { ...s, title: s.title || auto(s), height: 200 }, D); } catch (e) { if (me === n) box.innerHTML = A.empty(e.message); }
      };
      d.classList.add('wide'); d.addEventListener('close', () => d.classList.remove('wide'), { once: true });
      $$('select,input', d).forEach((i) => i.addEventListener(i.type === 'text' ? 'change' : 'input', prev)); d._read = read; prev();
    };
    const auto = (x) => { const m = A.METRICS[x.metric].l, b = A.W.NEEDS[x.type].includes('by') && x.by ? ' per ' + A.DIMS[x.by].toLowerCase() : ''; return (m + b).slice(0, 80); };
    const sel = (n, o, v) => `<select name="${n}">${A.opts(o, v || '')}</select>`;
    return A.dialog(spec && spec.id ? 'Modifica grafico' : 'Nuovo grafico', `<div class="wb"><div class="wb-f"><div class="field"><label>Titolo</label><input type="text" name="title" maxlength="80" value="${esc(s.title)}"></div><div class="field"><label>Tipo</label>${sel('type', Object.entries(A.W.TYPES), s.type)}</div><div class="field"><label>Misura</label>${sel('metric', Object.entries(A.METRICS).map(([k, m]) => [k, m.l]), s.metric)}</div><div class="field" data-by><label>Raggruppa per</label>${sel('by', [['', '–'], ...dims], s.by)}</div><div class="field" data-by2><label>Dividi per</label>${sel('by2', [['', '–'], ...dims], s.by2)}</div><div class="field" data-limit><label>Voci mostrate</label><input type="number" name="limit" min="1" max="100" value="${s.limit}"></div><div class="field"><label>Periodo</label>${sel('period', [['global', 'Quello scelto in alto'], ...A.PERIODS, ...(['global', ...A.PERIODS.map((p) => p[0])].includes(s.period) ? [] : [[s.period, A.periodLabel(s.period)]])], s.period)}</div>${Object.keys(ent).map((k) => `<div class="field"><label>Solo ${A.DIMS[k].toLowerCase()}</label>${sel('f-' + k, [['', 'Tutto'], ...ent[k]], (s.filters[k] || [])[0])}</div>`).join('')}</div><div class="wb-p panel"><div data-prev></div></div></div>`, (d) => { d._read(); if (!s.title.trim()) s.title = auto(s); return { ...clean(s), title: s.title.trim() }; });
  };
  A.addToDash = async (spec) => {
    const ds = list(); const s = clean(spec);
    // un grafico preso da una vista filtrata porta con sé i filtri attivi
    const F = A.F(); s.filters = { ...F.filters, ...s.filters }; if (s.by === 'hourStart') s.by = 'time';
    const r = await A.dialog('Aggiungi a una dashboard', `<div class="field"><label>Dashboard</label><select name="d">${A.opts([...ds.map((d) => [d.id, d.name]), ['', '+ Nuova']], ds[0] ? ds[0].id : '')}</select></div><div class="field"><label>Nome, se nuova</label><input type="text" name="n" maxlength="60" placeholder="La mia dashboard"></div><div class="field"><label>Titolo del grafico</label><input type="text" name="t" maxlength="80" value="${esc(spec.title)}"></div>`, (d) => ({ id: $('[name=d]', d).value, name: $('[name=n]', d).value.trim() || 'La mia dashboard', t: $('[name=t]', d).value.trim() || spec.title }), 'Aggiungi');
    if (!r) return; const wd = { ...s, id: A.uid(), title: r.t, span: 6 };
    const nd = r.id ? ds.map((d) => (d.id === r.id ? { ...d, widgets: [...d.widgets, wd] } : d)) : [...ds, { id: A.uid(), name: r.name, widgets: [wd] }];
    if (await save(nd, 'Aggiunto')) A.drawSide();
  };
  const newDash = async () => {
    const r = await A.dialog('Nuova dashboard', `<div class="field"><label>Nome</label><input type="text" name="n" maxlength="60" required></div><div class="field"><label>Parti da</label><select name="p">${A.opts([['', 'Vuota'], ...PRESETS.map((p, i) => [i, p[0]])], '')}</select></div>`, (d) => ({ n: $('[name=n]', d).value.trim() || 'Dashboard', p: $('[name=p]', d).value }), 'Crea');
    if (!r) return; const id = A.uid(), widgets = r.p === '' ? [] : PRESETS[r.p][1].map(([title, type, metric, by, by2, span, period], i) => ({ id: A.uid() + i, title, type, metric, by, by2, span, period: period || 'global', filters: {}, limit: 12 }));
    if (await save([...list(), { id, name: r.n, widgets }])) { A.drawSide(); location.hash = '#/dashboard/' + id; }
  };
  A.renderDashboards = (root) => {
    const id = A.R.parts[1], d = list().find((x) => x.id === id);
    if (!d) {
      root.innerHTML = `<div class="page-head"><h1>Le mie dashboard</h1><div class="head-tools"><button type="button" class="btn primary" data-new>Nuova</button></div></div><div class="cards">${list().map((x) => `<a class="card dash" href="#/dashboard/${esc(x.id)}"><h3>${esc(x.name)}</h3><p>${x.widgets.length} grafici</p></a>`).join('')}</div>${list().length ? '' : A.empty('Crea la prima, oppure aggiungi un grafico da qualunque sezione con ⋯')}`;
      $('[data-new]', root).addEventListener('click', newDash); return;
    }
    const upd = async (widgets, msg) => { if (await save(list().map((x) => (x.id === id ? { ...x, widgets } : x)), msg)) A.go(true); };
    root.innerHTML = `<div class="crumb"><a href="#/dashboard">Le mie dashboard</a></div><div class="page-head"><h1>${esc(d.name)}</h1><div class="head-tools"><button type="button" class="btn primary" data-add>Aggiungi grafico</button><button type="button" class="mini-btn" data-menu aria-label="Opzioni">⋯</button></div></div><div class="grid ${d.widgets.length ? '' : 'none'}"></div>`;
    $('[data-add]', root).addEventListener('click', async () => { const w = await A.editWidget(); if (w) upd([...d.widgets, { ...w, id: A.uid(), span: w.type === 'number' ? 3 : 6 }], 'Aggiunto'); });
    $('[data-menu]', root).addEventListener('click', (e) => A.popBelow(e.currentTarget, [
      { label: 'Rinomina', fn: async () => { const n = await A.dialog('Rinomina', `<div class="field"><label>Nome</label><input type="text" name="n" maxlength="60" value="${esc(d.name)}"></div>`, (x) => $('[name=n]', x).value.trim() || d.name); if (n && await save(list().map((x) => (x.id === id ? { ...x, name: n } : x)))) { A.drawSide(); A.go(true); } } },
      { label: 'Duplica', fn: async () => { const nid = A.uid(); if (await save([...list(), { ...d, id: nid, name: (d.name + ' (copia)').slice(0, 60) }])) { A.drawSide(); location.hash = '#/dashboard/' + nid; } } },
      { label: 'Esporta', fn: () => A.download(`dashboard-${d.name.replace(/[^\wÀ-ÿ]+/g, '-')}.json`, JSON.stringify({ app: 'ai-usage-monitor', dashboard: d }, null, 2), 'application/json') },
      '-', { label: 'Elimina', fn: async () => { const ok = await A.dialog('Elimina dashboard', `<p>Elimini <b>${esc(d.name)}</b> e i suoi ${d.widgets.length} grafici. I dati non cambiano.</p>`, null, 'Elimina'); if (ok && await save(list().filter((x) => x.id !== id), 'Eliminata')) { A.drawSide(); location.hash = '#/dashboard'; } } }]));
    const grid = $('.grid', root); if (!d.widgets.length) { grid.innerHTML = A.empty('Aggiungi il primo grafico'); return; }
    d.widgets.forEach((wd, i) => {
      const el = A.panel(grid, { id: wd.id, title: wd.title, span: wd.span, spec: wd }, { own: true, menu: [
        { label: 'Modifica', fn: async () => { const n = await A.editWidget(wd); if (n) upd(d.widgets.map((x) => (x.id === wd.id ? { ...x, ...n } : x)), 'Salvato'); } },
        { label: 'Duplica', fn: () => upd([...d.widgets.slice(0, i + 1), { ...wd, id: A.uid() }, ...d.widgets.slice(i + 1)]) },
        { label: wd.span >= 12 ? 'Restringi' : 'Allarga', fn: () => { const z = [3, 4, 6, 8, 12]; upd(d.widgets.map((x) => (x.id === wd.id ? { ...x, span: z[(z.indexOf(wd.span) + 1) % z.length] } : x))); } }, '-', { label: 'Rimuovi', fn: () => upd(d.widgets.filter((x) => x.id !== wd.id), 'Rimosso') }] });
      const h = $('.panel-h', el); h.draggable = true; h.classList.add('grab');
      h.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', wd.id); el.classList.add('dragging'); }); h.addEventListener('dragend', () => el.classList.remove('dragging'));
      el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drop-before'); }); el.addEventListener('dragleave', () => el.classList.remove('drop-before'));
      el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('drop-before'); const from = d.widgets.findIndex((x) => x.id === e.dataTransfer.getData('text/plain')); if (from < 0 || from === i) return; const l = [...d.widgets], [m] = l.splice(from, 1); l.splice(from < i ? i - 1 : i, 0, m); upd(l); });
    });
  };
})();
