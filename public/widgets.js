/* Grafici generici: una descrizione (misura, raggruppamento, tipo) diventa un grafico collegato.
   Sono gli stessi mattoni delle sezioni e delle dashboard personali. */
(function () {
  'use strict';
  const A = window.App, Ch = window.Charts, { esc, $ } = A, W = A.W = {};
  const MAX_SERIES = 7, OTHER = '\u0000altri';
  W.TYPES = { number: 'Numero', bars: 'Barre', line: 'Linea', hbars: 'Classifica', donut: 'Ciambella', table: 'Tabella', matrix: 'Mappa di calore', treemap: 'Mappa ad albero', calendar: 'Calendario', scatter: 'Dispersione' };
  // quali campi servono a ciascun tipo
  W.NEEDS = { number: [], bars: ['by', 'by2'], line: ['by', 'by2'], hbars: ['by'], donut: ['by'], table: ['by', 'by2'], matrix: ['by', 'by2'], treemap: ['by'], calendar: [], scatter: ['by'] };
  const isTime = (d) => ['time', 'day', 'isoweek', 'month', 'hourStart'].includes(d);
  W.frame = (spec, F) => {
    const r = spec.period && spec.period !== 'global' ? A.range(spec.period) : { from: F.from, to: F.to };
    const filters = { ...F.filters };
    for (const [k, v] of Object.entries(spec.filters || {})) filters[k] = v; // il filtro del grafico vince sul filtro generale
    return { ...r, filters };
  };
  // ------------------------------------------------------------ dati
  W.load = async (spec, F) => {
    const fr = W.frame(spec, F), base = { from: fr.from, to: fr.to, filters: fr.filters };
    let by = spec.by || null, by2 = spec.by2 || null;
    if (spec.type === 'calendar') { by = 'day'; by2 = null; }
    if (['number'].includes(spec.type)) { by = null; by2 = null; }
    if (by === 'time') by = A.timeDim(fr);
    if (by2 === 'time') by2 = A.timeDim(fr);
    if (by === by2) by2 = null;
    const sort = A.METRICS[spec.metric] ? spec.metric : 'cost';
    const D = { fr, by, by2, main: await A.query({ ...base, by: by2 && W.NEEDS[spec.type].includes('by2') ? [by, by2] : by ? [by] : [], sort, limit: 4000 }) };
    const exactOnly = !['cost', 'tok', 'days'].includes(spec.metric), old = A.prevRange(fr).from < A.dFrom(A.S.cutoffDay);
    D.unsure = F.cmp && (A.prevUnsure(fr, isTime(by) ? null : by) || (exactOnly && old));
    if (F.cmp && !D.unsure) D.prev = await A.query({ ...base, ...A.prevRange(fr), by: spec.type === 'hbars' || spec.type === 'table' ? (by && !by2 ? [by] : []) : isTime(by) ? [by] : [], sort, limit: 4000 });
    return D;
  };
  const missing = (row) => row.unpricedTok > 0;
  const val = (row, m) => (row[m] == null ? null : row[m]);
  const isCost = (m) => ['cost', 'ci', 'ccw', 'cr', 'co', 'costPerN'].includes(m);
  // avvertenze sull'origine dei dati, da mostrare nella ⓘ
  W.notes = (spec, D) => {
    const t = D.main.total, out = [], M = A.METRICS[spec.metric];
    if (M && M.info) out.push(M.info + '.');
    if (t.estTok > 0) {
      out.push(M && M.add && ['cost', 'tok'].includes(spec.metric) ? `${A.fPct(t.estTok / Math.max(1, t.tok) * 100)} dei token viene da giorni ricostruiti o stimati (barre più chiare).` : 'Solo dai log esatti: i giorni ricostruiti non hanno questo dettaglio.');
    }
    if (isCost(spec.metric) && t.unpricedTok > 0) out.push(`${A.fTok(t.unpricedTok)} token senza prezzo non sono inclusi: aggiungilo in Impostazioni, Prezzi.`);
    if (D.unsure) out.push(A.UNSURE);
    return out.join(' ').replace(/\.\.+/g, '.');
  };
  const tipFor = (dim, k, row, spec, extra) => { const M = A.METRICS[spec.metric]; return `<b>${esc(dim === 'day' ? A.fDay(A.dFrom(k)) : dim === 'hourStart' ? A.fDT(Number(k)) : dim === 'isoweek' ? 'Settimana dal ' + A.label(dim, k) : A.label(dim, k, row))}</b>${row ? A.tipRow('', M.l, M.f(val(row, spec.metric))) : '<div class="muted">nessuna attività</div>'}${extra || ''}${row && spec.metric !== 'tok' && M.add ? A.tipRow('', 'Token', A.fTok(row.tok)) : ''}${row && row.estTok > 0 ? `<div class="muted">${row.estTok >= row.tok * 0.999 ? 'ricostruito' : 'in parte ricostruito'}</div>` : ''}${row && missing(row) && isCost(spec.metric) ? '<div class="muted">modelli senza prezzo esclusi</div>' : ''}`; };

  function series(D, spec) {
    // raggruppa la seconda dimensione: le prime voci, il resto in "Altri"
    const tot = new Map(), M = A.METRICS[spec.metric];
    for (const r of D.main.rows) tot.set(r.k[1], (tot.get(r.k[1]) || 0) + (val(r, spec.metric) || 0));
    const keys = [...tot].filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    const top = keys.length > MAX_SERIES + 1 && M.add ? keys.slice(0, MAX_SERIES) : keys.slice(0, MAX_SERIES + 1);
    // ordine stabile: quello dei colori, non la classifica del momento
    const list = top.map((k) => ({ key: k, label: A.label(D.by2, k), color: A.color(D.by2, k) }));
    const order = (s) => { const i = [1, 2, 3, 4, 5, 6, 7, 8].findIndex((n) => A.css('--m' + n) === s.color); return i < 0 ? 99 : i; };
    list.sort((a, b) => order(a) - order(b));
    const seenC = new Set(); for (const s of list) { if (seenC.has(s.color) && s.color !== A.col.muted()) s.color = A.col.muted(); seenC.add(s.color); }
    if (M.add && keys.length > top.length) list.push({ key: OTHER, label: 'Altri', color: A.col.muted() });
    const rows = new Map();
    for (const r of D.main.rows) { const it = rows.get(r.k[0]) || { k: r.k[0], values: {}, rows: [], tok: 0, estTok: 0 }; const key = top.includes(r.k[1]) ? r.k[1] : OTHER; it.values[key] = M.add ? (it.values[key] || 0) + (val(r, spec.metric) || 0) : val(r, spec.metric); it.rows.push(r); it.tok += r.tok; it.estTok += r.estTok; rows.set(r.k[0], it); }
    return { list, rows };
  }
  const natural = { hour: Array.from({ length: 24 }, (_, i) => String(i)), dow: ['0', '1', '2', '3', '4', '5', '6'], ctx: ['0', '1', '2', '3', '4'] };
  function keysFor(D, spec, rows) {
    if (isTime(D.by)) { const b = A.timeBuckets(D.by, D.fr); const first = b.findIndex((k) => rows.has(k)); return first > 0 && D.fr.from <= A.S.firstEver + A.DAY ? b.slice(first) : b; }
    if (natural[D.by]) return natural[D.by];
    if (['week', 'window', 'period'].includes(D.by)) return [...rows.keys()].filter(Boolean).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).slice(-(spec.limit || 40));
    return [...rows.keys()].slice(0, spec.limit || 20);
  }

  // ------------------------------------------------------------ disegno
  const R = {};
  R.number = (el, spec, D) => {
    const M = A.METRICS[spec.metric], v = val(D.main.total, spec.metric);
    el.innerHTML = `<div class="bignum num">${M.f(v)}</div>${D.prev ? A.delta(v, val(D.prev.total, spec.metric)) + `<div class="s">prima ${M.f(val(D.prev.total, spec.metric))}</div>` : ''}`;
  };
  R.bars = (el, spec, D) => {
    const M = A.METRICS[spec.metric], stacked = D.by2 && M.add;
    let list, rows;
    if (D.by2) ({ list, rows } = series(D, spec)); else { list = [{ key: 'v', label: M.l, color: spec.color ? spec.color() : (spec.filters && spec.filters.src && spec.filters.src[0] === 'chatgpt') ? A.col.chatgpt() : A.slot(0) }]; rows = new Map(D.main.rows.map((r) => [r.k[0], { k: r.k[0], values: { v: val(r, spec.metric) || 0 }, rows: [r], tok: r.tok, estTok: r.estTok }])); }
    const keys = keysFor(D, spec, rows);
    if (!keys.some((k) => rows.has(k))) { el.innerHTML = A.empty('Nessun dato con questi filtri'); return; }
    const prev = D.prev && isTime(D.by) ? D.prev.rows : null;
    const prevKeys = prev ? A.timeBuckets(D.by, A.prevRange(D.fr)) : [], pm = prev ? new Map(prev.map((r) => [r.k[0], r])) : null;
    el.innerHTML = '<div class="chart"></div>' + A.legend(list.map((s) => ({ color: s.color, label: s.label })).concat(prev ? [{ color: A.col.text2(), label: 'periodo precedente' }] : []));
    Ch.bars($('.chart', el), { height: spec.height || 230, series: list, yFmt: M.f, maxBar: keys.length < 9 ? 40 : 26, yWidth: 52,
      items: keys.map((k, i) => { const it = rows.get(k), p = pm && pm.get(prevKeys[i]); return { label: A.label(D.by, k, it && it.rows[0]), k, it, values: it ? it.values : {}, prev: p ? val(p, spec.metric) : 0, p, pattern: it && it.estTok > it.tok * 0.5, marker: k === A.S.todayKey, noClick: !it }; }),
      onClick: (x, i, ev) => A.pick(ev, D.by, x.k, x.it.rows[0]),
      tip: (x) => { const it = x.it; if (!it) return tipFor(D.by, x.k, null, spec); const r = D.by2 ? { tok: it.tok, estTok: it.estTok, unpricedTok: it.rows.reduce((a, y) => a + y.unpricedTok, 0), [spec.metric]: stacked ? Object.values(it.values).reduce((a, b) => a + b, 0) : null } : it.rows[0];
        const ex = (D.by2 ? list.filter((s) => it.values[s.key]).map((s) => A.tipRow(s.color, s.label, M.f(it.values[s.key]))).join('') : '') + (x.p ? A.tipRow('', 'Prima', M.f(val(x.p, spec.metric))) : '');
        return tipFor(D.by, x.k, r, spec, ex); } });
  };
  R.line = (el, spec, D) => {
    const M = A.METRICS[spec.metric];
    if (!isTime(D.by)) return R.bars(el, spec, D);
    let list, rows; if (D.by2) ({ list, rows } = series(D, spec)); else { list = [{ key: 'v', label: M.l, color: spec.color ? spec.color() : A.slot(0) }]; rows = new Map(D.main.rows.map((r) => [r.k[0], { values: { v: val(r, spec.metric) }, rows: [r] }])); }
    const keys = keysFor(D, spec, rows), tOf = (k) => (D.by === 'hourStart' ? Number(k) : A.dFrom(k));
    const ss = list.map((s) => ({ ...s, points: keys.filter((k) => { const it = rows.get(k); return M.add || (it && it.values[s.key] != null); }).map((k) => { const it = rows.get(k); return [tOf(k), it ? it.values[s.key] || 0 : 0, k]; }), area: list.length === 1 }));
    if (!ss.some((s) => s.points.length)) { el.innerHTML = A.empty('Nessun dato con questi filtri'); return; }
    el.innerHTML = '<div class="chart"></div>' + A.legend(list);
    const pct = ['cacheHit', 'thShare'].includes(spec.metric);
    Ch.line($('.chart', el), { height: spec.height || 230, series: ss, yFmt: M.f, yWidth: 52, yMax: pct ? 100 : undefined,
      xTicks: (a, z) => { const n = Math.max(1, Math.ceil(keys.length / Math.max(2, Math.floor(el.clientWidth / 90)))); return keys.filter((_, i) => i % n === 0).map((k) => ({ v: tOf(k), label: A.label(D.by, k) })); },
      onClick: (xv, ev) => { let b = keys[0]; for (const k of keys) if (Math.abs(tOf(k) - xv) < Math.abs(tOf(b) - xv)) b = k; if (rows.has(b)) A.pick(ev, D.by, b); },
      tip: (xv, rs) => `<b>${esc(rs[0] ? (D.by === 'day' ? A.fDay(rs[0].p[0]) : A.label(D.by, rs[0].p[2])) : '')}</b>${rs.map((x) => A.tipRow(x.se.color, x.se.label, M.f(x.p[1]))).join('')}` });
  };
  R.hbars = (el, spec, D) => {
    const M = A.METRICS[spec.metric], all = D.main.rows.filter((r) => val(r, spec.metric) > 0), n = spec.limit || 10;
    if (!all.length) { el.innerHTML = A.empty('Nessun dato con questi filtri'); return; }
    const pm = D.prev ? new Map(D.prev.rows.map((r) => [r.k[0], r])) : null;
    let rows = natural[D.by] ? natural[D.by].map((k) => all.find((r) => r.k[0] === k)).filter(Boolean) : all.slice(0, n);
    const max = Math.max(...rows.map((r) => val(r, spec.metric))), tot = M.add ? all.reduce((a, r) => a + val(r, spec.metric), 0) : 0;
    const colored = ['src', 'area', 'model', 'surface'].includes(D.by);
    el.innerHTML = `<div class="hbars">${rows.map((r, i) => { const v = val(r, spec.metric); return `<button type="button" class="hb" data-i="${i}"><span class="name">${colored ? `<i class="dot" style="background:${A.color(D.by, r.k[0])}"></i>` : ''}<span>${esc(A.label(D.by, r.k[0], r))}</span></span><span class="track"><span class="fill" style="width:${v / max * 100}%;background:${colored ? A.color(D.by, r.k[0]) : A.slot(0)}"></span></span><span class="val">${M.f(v)}${tot ? ` · ${v / tot * 100 < 1 ? '<1' : Math.round(v / tot * 100)}%` : ''}${pm ? (pm.get(r.k[0]) && val(pm.get(r.k[0]), spec.metric) ? ` <small>${v >= val(pm.get(r.k[0]), spec.metric) ? '▲' : '▼'}${Math.min(999, Math.round(Math.abs(v / val(pm.get(r.k[0]), spec.metric) - 1) * 100))}%</small>` : ' <small>nuovo</small>') : ''}</span></button>`; }).join('')}</div>${all.length > rows.length ? `<button type="button" class="mini-btn more">Altre ${all.length - rows.length}</button>` : ''}`;
    A.$$('.hb', el).forEach((b) => { const r = rows[b.dataset.i]; b.addEventListener('click', (ev) => A.pick(ev, D.by, r.k[0], r)); b.addEventListener('mousemove', (ev) => Ch.showTip(tipFor(D.by, r.k[0], r, spec), ev)); b.addEventListener('mouseleave', Ch.hideTip); });
    const more = $('.more', el); if (more) more.addEventListener('click', () => R.hbars(el, { ...spec, limit: 100 }, D));
  };
  R.donut = (el, spec, D) => {
    const M = A.METRICS[spec.metric]; if (!M.add) return R.hbars(el, spec, D);
    const rows = D.main.rows.filter((r) => val(r, spec.metric) > 0), top = rows.slice(0, 6), rest = rows.slice(6), tot = rows.reduce((a, r) => a + val(r, spec.metric), 0);
    if (!rows.length) { el.innerHTML = A.empty('Nessun dato con questi filtri'); return; }
    const used = new Set(), items = top.map((r) => { let c = A.color(D.by, r.k[0]); if (used.has(c)) c = A.col.muted(); used.add(c); return { label: A.label(D.by, r.k[0], r), value: val(r, spec.metric), color: c, r }; });
    if (rest.length) items.push({ label: `Altri ${rest.length}`, value: rest.reduce((a, r) => a + val(r, spec.metric), 0), color: A.col.muted(), noClick: true });
    el.innerHTML = `<div class="donut-w"><div class="chart"></div><ul class="dl">${items.map((i, n) => `<li><button type="button" data-i="${n}" ${i.noClick ? 'disabled' : ''}><i class="dot" style="background:${i.color}"></i><span>${esc(i.label)}</span><b class="num">${M.f(i.value)}</b><small class="num">${Math.round(i.value / tot * 100)}%</small></button></li>`).join('')}</ul></div>`;
    Ch.donut($('.chart', el), { size: 168, items, center: { value: M.f(tot), label: M.l }, onClick: (it, ev) => A.pick(ev, D.by, it.r.k[0], it.r), tip: (it, f) => `<b>${esc(it.label)}</b>${A.tipRow(it.color, M.l, M.f(it.value))}${A.tipRow('', 'Quota', Math.round(f * 100) + '%')}` });
    A.$$('.dl button', el).forEach((b) => b.addEventListener('click', (ev) => { const it = items[b.dataset.i]; A.pick(ev, D.by, it.r.k[0], it.r); }));
  };
  R.treemap = (el, spec, D) => {
    const M = A.METRICS[spec.metric], rows = D.main.rows.filter((r) => val(r, spec.metric) > 0).slice(0, 40);
    el.innerHTML = '<div class="chart"></div>';
    Ch.treemap($('.chart', el), { height: spec.height || 280, items: rows.map((r) => ({ label: A.label(D.by, r.k[0], r), value: val(r, spec.metric), text: M.f(val(r, spec.metric)), color: A.color(D.by === 'session' || D.by === 'project' ? 'area' : D.by, D.by === 'session' || D.by === 'project' ? r.a0 : r.k[0]), r })), onClick: (it, ev) => A.pick(ev, D.by, it.r.k[0], it.r), tip: (it, f) => tipFor(D.by, it.r.k[0], it.r, spec, A.tipRow('', 'Quota', Math.round(f * 100) + '%')) });
    if (D.by === 'project' || D.by === 'session') { const areas = [...new Set(rows.map((r) => r.a0))]; el.insertAdjacentHTML('beforeend', A.legend(areas.map((a) => ({ color: A.color('area', a), label: A.areaName(a) })))); }
  };
  R.matrix = (el, spec, D) => {
    const M = A.METRICS[spec.metric]; if (!D.by2) return R.hbars(el, spec, D);
    const pick = (dim, idx, n) => { if (natural[dim]) return natural[dim]; const t = new Map(); for (const r of D.main.rows) t.set(r.k[idx], (t.get(r.k[idx]) || 0) + (val(r, spec.metric) || 0)); let l = [...t].filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).map((x) => x[0]); if (isTime(dim)) return l.sort().slice(-n); return l.slice(0, n); };
    const ry = pick(D.by, 0, 12), cx = pick(D.by2, 1, 24), m = new Map(D.main.rows.map((r) => [r.k.join('\u0001'), r]));
    if (!ry.length || !D.main.rows.length) { el.innerHTML = A.empty('Nessun dato con questi filtri'); return; }
    el.innerHTML = '<div class="chart"></div>';
    Ch.matrix($('.chart', el), { left: D.by === 'dow' ? 0 : 120, rows: ry.map((k) => A.label(D.by, k)), cols: cx.map((k) => A.label(D.by2, k)), values: ry.map((y) => cx.map((x) => { const r = m.get(y + '\u0001' + x); return r ? val(r, spec.metric) || 0 : 0; })), color: spec.color ? spec.color() : A.slot(0),
      onClick: (r, c, v, ev) => A.popAt(ev, [{ head: `${A.label(D.by, ry[r])} · ${A.label(D.by2, cx[c])}` }, ...(A.filterable() ? [{ label: 'Filtra su entrambi', fn: () => { const f = JSON.parse(JSON.stringify(A.R.filters)); for (const [d, k] of [[D.by, ry[r]], [D.by2, cx[c]]]) if (A.FILTER_DIMS.includes(d) && k !== '') f[d] = [k]; A.nav({ filters: f }); } }] : []), ...[[D.by, ry[r]], [D.by2, cx[c]]].filter(([d, k]) => A.hasPage(d, k)).map(([d, k]) => ({ label: 'Scheda: ' + A.label(d, k), fn: () => { location.hash = A.entityHash(d, k); } }))]),
      tip: (r, c, v) => { const x = m.get(ry[r] + '\u0001' + cx[c]); return `<b>${esc(A.label(D.by, ry[r]))} · ${esc(A.label(D.by2, cx[c]))}</b>${A.tipRow('', M.l, x ? M.f(val(x, spec.metric)) : M.f(0))}${x ? A.tipRow('', 'Risposte', A.fInt(x.n)) : ''}`; } });
  };
  R.calendar = (el, spec, D) => {
    const M = A.METRICS[spec.metric], m = new Map(D.main.rows.map((r) => [r.k[0], r])), values = {}, flags = {};
    for (const [k, r] of m) { values[k] = val(r, spec.metric) || 0; if (r.estTok > r.tok * 0.5) flags[k] = A.S.coverageDays[k] || 'stima'; }
    el.innerHTML = '<div class="chart cal-x"></div>';
    Ch.calendar($('.chart', el), { start: D.fr.from, end: Math.max(D.fr.from, D.fr.to - A.DAY / 2), values, flags, color: spec.color ? spec.color() : A.col.claude(), today: A.S.todayKey, maxCell: 46, onClick: (k, v, ev) => A.pick(ev, 'day', k, m.get(k)), tip: (k) => tipFor('day', k, m.get(k), spec) });
  };
  R.scatter = (el, spec, D) => {
    const M = A.METRICS[spec.metric], rows = D.main.rows.filter((r) => r.ctxAvg > 0 && val(r, spec.metric) > 0).slice(0, 400);
    el.innerHTML = '<div class="chart"></div>';
    const cd = D.by === 'model' ? 'model' : 'area';
    Ch.scatter($('.chart', el), { height: spec.height || 280, logX: true, logY: true, xFmt: A.fTok, yFmt: M.f, xLabel: 'contesto medio', points: rows.map((r) => ({ x: r.ctxAvg, y: val(r, spec.metric), color: A.color(cd, cd === 'model' ? r.k[0] : r.a0), label: A.label(D.by, r.k[0], r), r })), onClick: (p, ev) => A.pick(ev, D.by, p.r.k[0], p.r), tip: (p) => tipFor(D.by, p.r.k[0], p.r, spec, A.tipRow('', 'Contesto medio', A.fTok(p.x)) + A.tipRow('', 'Risposte', A.fInt(p.r.n))) });
    if (cd === 'area') el.insertAdjacentHTML('beforeend', A.legend([...new Set(rows.map((r) => r.a0))].map((a) => ({ color: A.color('area', a), label: A.areaName(a) }))));
  };
  R.table = (el, spec, D) => { const t = W.table(spec, D); W.renderTable(el, t, spec); };
  // ------------------------------------------------------------ ogni grafico ha la sua tabella (anche per il CSV)
  W.table = (spec, D) => {
    const dims = [D.by, D.by2].filter(Boolean), ms = [...new Set([spec.metric, 'cost', 'tok', 'n'])];
    let rows = D.main.rows; if (isTime(D.by) || natural[D.by]) rows = [...rows].sort((a, b) => (isTime(D.by) ? (a.k[0] < b.k[0] ? 1 : -1) : Number(a.k[0]) - Number(b.k[0])));
    if (!dims.length) rows = [{ k: [], ...D.main.total }];
    return { dims, ms, rows };
  };
  W.renderTable = (el, t, spec) => {
    let sort = null, dir = -1, shown = 50;
    const draw = () => {
      const rows = sort == null ? t.rows : [...t.rows].sort((a, b) => { const x = typeof sort === 'number' ? A.label(t.dims[sort], a.k[sort], a).toLowerCase() : a[sort] == null ? -1 : a[sort], y = typeof sort === 'number' ? A.label(t.dims[sort], b.k[sort], b).toLowerCase() : b[sort] == null ? -1 : b[sort]; return x < y ? -dir : x > y ? dir : 0; });
      const th = (k, l, r) => `<th class="${r ? 'r' : ''}" aria-sort="${sort === k ? (dir < 0 ? 'descending' : 'ascending') : 'none'}"><button type="button" data-s="${k}">${esc(l)}${sort === k ? (dir < 0 ? ' ▾' : ' ▴') : ''}</button></th>`;
      el.innerHTML = t.rows.length ? `<div class="table-wrap"><table class="t"><thead><tr>${t.dims.map((d, i) => th(i, A.DIMS[d] || d)).join('')}${t.ms.map((m) => th(m, A.METRICS[m].l, true)).join('')}</tr></thead><tbody>${rows.slice(0, shown).map((r) => `<tr>${t.dims.map((d, i) => `<td>${A.hasPage(d, r.k[i]) ? A.link(d, r.k[i], esc(A.label(d, r.k[i], r))) : esc(A.label(d, r.k[i], r))}</td>`).join('')}${t.ms.map((m) => `<td class="r">${A.METRICS[m].f(val(r, m))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${rows.length > shown ? `<button type="button" class="mini-btn more">Altre ${rows.length - shown}</button>` : ''}` : A.empty('Nessun dato con questi filtri');
      A.$$('th button', el).forEach((b) => b.addEventListener('click', () => { const k = /^\d+$/.test(b.dataset.s) ? Number(b.dataset.s) : b.dataset.s; dir = sort === k ? -dir : typeof k === 'number' ? 1 : -1; sort = k; draw(); }));
      const more = $('.more', el); if (more) more.addEventListener('click', () => { shown += 200; draw(); });
    };
    draw();
  };
  W.csv = (spec, D) => { const t = W.table(spec, D); A.download(`${spec.title.replace(/[^\wÀ-ÿ]+/g, '-').toLowerCase()}.csv`, A.csv([...t.dims.map((d) => A.DIMS[d]), ...t.ms.map((m) => A.METRICS[m].l)], t.rows.map((r) => [...t.dims.map((d, i) => (['day', 'month', 'isoweek'].includes(d) ? r.k[i] : A.label(d, r.k[i], r))), ...t.ms.map((m) => (r[m] == null ? '' : Math.round(r[m] * 1e6) / 1e6))]))); };
  W.draw = (el, spec, D) => (R[spec.type] || R.table)(el, spec, D);

  // ------------------------------------------------------------ pannello: cornice, menu, caricamento, aggiornamento dal vivo
  // def: { id, title, span, info, spec } oppure { id, title, span, info, load?, render, table? }
  let gen = 0;
  A.newPage = () => { gen++; };
  A.panel = (grid, def, o = {}) => {
    const el = document.createElement('section'), my = gen;
    el.className = `panel s${o.span || def.span || 6}`; el.dataset.id = def.id; el.setAttribute('aria-label', def.title);
    el.innerHTML = `<div class="panel-h"><h2>${esc(def.title)}</h2><span class="itip p-info" tabindex="0" hidden>i</span><div class="tools"><span class="ptools"></span>${def.spec || def.table || o.menu ? '<button type="button" class="dots" aria-label="Opzioni">⋯</button>' : ''}<span class="edit-tools"><button type="button" class="mini-btn" data-size title="Larghezza">⇔</button><button type="button" class="mini-btn" data-hide title="Nascondi">✕</button></span></div></div><div class="panel-b" aria-live="off"></div>`;
    grid.appendChild(el);
    const body = $('.panel-b', el); let data = null, asTable = false, seq = 0, ver = -1;
    const paint = () => {
      const top = $('.table-wrap,.ticker', body), st = top ? top.scrollTop : 0;
      try {
        if (asTable && def.spec) W.renderTable(body, W.table(def.spec, data), def.spec);
        else if (def.spec) W.draw(body, def.spec, data); else def.render(body, data, el);
      } catch (e) { console.error(e); body.innerHTML = A.empty('Errore: ' + e.message); }
      const nt = $('.table-wrap,.ticker', body); if (nt) nt.scrollTop = st;
      const info = [def.info, def.spec && data ? W.notes(def.spec, data) : '', def.notes ? def.notes(data) : ''].filter(Boolean).join(' '), i = $('.p-info', el);
      i.hidden = !info; i.dataset.tip = info;
    };
    const run = async (force) => {
      const me = ++seq; ver = A.S.dataVersion;
      if (!def.spec && !def.load) { paint(); return; }
      if (data) el.classList.add('loading');
      try { const d = def.spec ? await W.load(def.spec, A.F()) : await def.load(A.F()); if (me !== seq || my !== gen) return; data = d; paint(); }
      catch (e) { if (me === seq && my === gen && !data) body.innerHTML = A.empty('Errore: ' + e.message); }
      el.classList.remove('loading');
    };
    if (def.spec || def.load) body.innerHTML = '<div class="skel"></div>';
    el._repaint = () => { if (data || !(def.spec || def.load)) paint(); };
    el._reload = run;
    // aggiornamento dal vivo: mai sotto il mouse o mentre si scrive
    el._live = () => { if (ver === A.S.dataVersion) return; if (el.contains(document.activeElement) && document.activeElement.matches('input,select,textarea')) return; if (el.matches(':hover')) { el._late = true; return; } if ((def.spec || def.load) && A.F().to < Date.now() && !def.always) { ver = A.S.dataVersion; return; } run(); };
    el.addEventListener('mouseleave', () => { if (el._late) { el._late = false; setTimeout(() => { if (my === gen) el._live(); }, 300); } });
    if (def.tools) def.tools($('.ptools', el), () => run());
    const dots = $('.dots', el);
    if (dots) dots.addEventListener('click', () => {
      const items = [];
      if (def.spec) {
        if (def.spec.type !== 'table') items.push({ label: asTable ? 'Mostra il grafico' : 'Mostra la tabella', fn: () => { asTable = !asTable; paint(); } });
        if (data) items.push({ label: 'Scarica CSV', fn: () => W.csv({ ...def.spec, title: def.title }, data) });
        if (!o.own) items.push({ label: 'Aggiungi a una mia dashboard', fn: () => A.addToDash({ ...def.spec, title: def.title }) });
      } else if (def.table && data !== null) items.push({ label: 'Scarica CSV', fn: async () => { const t = await def.table(data); A.download(def.title.replace(/[^\wÀ-ÿ]+/g, '-').toLowerCase() + '.csv', A.csv(t.cols, t.rows)); } });
      for (const x of o.menu || []) items.push(x);
      if (items.length) A.popBelow(dots, items);
    });
    run(); setTimeout(() => el.classList.add('calm'), 900);
    return el;
  };
})();
