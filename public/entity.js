/* Schede: ogni giorno, settimana, finestra, sessione, progetto, area, modello ha la sua pagina collegata alle altre. */
(function () {
  'use strict';
  const A = window.App, P = A.P, { esc, $, $$, w } = A;
  const KIND = { day: 'Giorno', week: 'Settimana del limite', window: 'Finestra 5 ore', session: 'Sessione', project: 'Progetto', area: 'Area', model: 'Modello', month: 'Mese', period: 'Periodo di fatturazione', src: 'Fonte', skill: 'Skill' };
  const HOME = { day: '#/attivita', week: '#/limiti/storico', window: '#/limiti/finestre', session: '#/progetti/sessioni', project: '#/progetti/elenco', area: '#/progetti', model: '#/modelli', month: '#/attivita/confronti', period: '#/spesa/periodi', src: '#/spesa', skill: '#/attivita/strumenti' };
  const timeKind = { day: 1, week: 1, window: 1, month: 1, period: 1 };
  const num = (id) => Number(String(id).slice(1));
  function span(type, id) {
    if (type === 'day') { const f = A.dFrom(id); return { from: f, to: A.addDays(f, 1) }; }
    if (type === 'month') { const d = new Date(A.dFrom(id)); return { from: d.getTime(), to: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() }; }
    if (type === 'week') { const x = id[0] === 'c' ? A.S.claude.weeks.find((k) => k.id === id) : A.S.codex.weeks.find((k) => k.id === id); return x ? { from: x.start, to: x.end } : { from: num(id), to: num(id) + A.WEEK }; }
    if (type === 'window') { const x = id[0] === 'c' ? A.S.claude.blockHistory.find((k) => k.id === id) : A.S.codex.fiveWindows.find((k) => k.id === id); return x ? { from: x.start, to: x.end } : { from: num(id), to: num(id) + 5 * A.H }; }
    if (type === 'period') { const f = num(id), b = A.S.billing[id[0] === 'c' ? 'claude' : 'chatgpt'], d = new Date(f); const y = d.getFullYear(), m = d.getMonth() + 1, last = new Date(y, m + 1, 0).getDate(); return { from: f, to: new Date(y, m, Math.min(b ? b.day : d.getDate(), last)).getTime() }; }
    return null;
  }
  const neighbors = (type, id) => {
    const r = span(type, id); if (!r) return {};
    if (type === 'day') return { prev: A.dkey(A.addDays(r.from, -1)), next: r.to <= Date.now() ? A.dkey(r.to) : null };
    if (type === 'month') return { prev: A.dkey(A.addDays(r.from, -1)).slice(0, 7), next: r.to <= Date.now() ? A.dkey(r.to).slice(0, 7) : null };
    const list = type === 'week' ? (id[0] === 'c' ? A.S.claude.weeks : A.S.codex.weeks).map((x) => x.id) : type === 'window' ? (id[0] === 'c' ? [...A.S.claude.blockHistory].reverse() : A.S.codex.fiveWindows).map((x) => x.id) : [];
    const i = list.indexOf(id); return i < 0 ? {} : { prev: list[i + 1], next: list[i - 1] };
  };
  A.entityTitle = (type, id, row) => {
    const r = span(type, id);
    if (type === 'day') return A.fDay(A.dFrom(id)); if (type === 'month') return new Date(A.dFrom(id)).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
    if (type === 'week' || type === 'period') return `${A.fDate(r.from)} – ${A.fDate(r.to, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    if (type === 'window') return `${A.fDate(r.from)}, ${A.fTime(r.from)} – ${A.fTime(r.to)}`;
    return A.label(type, id, row);
  };
  A.entityScope = () => {
    const [, type, id] = A.R.parts; if (A.R.parts[0] !== 'scheda' || !KIND[type]) return null;
    return { type, id, span: span(type, id), filter: type === 'day' || type === 'month' ? {} : { [type]: [id] } };
  };
  // dentro una scheda i filtri generali si sommano a quelli della scheda
  const F0 = A.F; A.F = () => {
    const f = F0(), s = A.entityScope(); if (!s) return f;
    const filters = { ...f.filters, ...s.filter };
    return s.span ? { ...f, ...s.span, filters } : { ...f, filters };
  };
  A.renderEntity = async (root) => {
    const [, type, id] = A.R.parts, tok = A.pageToken;
    if (!KIND[type] || !id) { root.innerHTML = A.empty('Scheda non trovata'); return; }
    if (['day', 'month'].includes(type) ? !/^\d{4}-\d{2}(-\d{2})?$/.test(id) || isNaN(A.dFrom(id)) : ['week', 'window', 'period'].includes(type) && !/^[cx]\d+$/.test(id)) { root.innerHTML = A.empty('Scheda non trovata'); return; }
    const F = A.F(), q = { from: F.from, to: F.to, filters: F.filters }, isT = !!timeKind[type], nb = neighbors(type, id);
    const T = (await A.query(q)).total; let row = null;
    if (type === 'session') row = (await A.query({ filters: { session: [id] }, by: ['session'] })).rows[0];
    if (tok !== A.pageToken) return;
    const title = A.entityTitle(type, id, row);
    const nav = (k, l, t) => (nb[k] ? `<a class="mini-btn" href="${esc(A.entityHash(type, nb[k], false))}" title="${t}" aria-label="${t}">${l}</a>` : '');
    root.innerHTML = `<div class="crumb"><a href="${HOME[type]}">${KIND[type]}</a></div><div class="page-head"><h1>${['area', 'model', 'src'].includes(type) ? `<i class="dot lg" style="background:${A.color(type, id)}"></i>` : ''}${esc(title)}</h1><div class="head-tools">${type === 'project' ? `<button type="button" class="mini-btn" data-rename>Rinomina</button><select class="mini" data-area-for="${esc(id)}" aria-label="Area">${A.opts(A.S.config.areas.map((a) => [a.id, a.name]), (A.S.meta.projects.find((p) => p.p === id) || {}).area)}</select>` : ''}${type === 'area' ? '<a class="mini-btn" href="#/impostazioni/aree">Modifica</a>' : ''}${type === 'model' ? '<a class="mini-btn" href="#/impostazioni/prezzi">Prezzo</a>' : ''}${nav('prev', '‹', 'Precedente')}${nav('next', '›', 'Successivo')}</div></div><div class="rel" data-rel></div><div class="grid"></div>`;
    A.wireAreas(root);
    const rn = $('[data-rename]', root); if (rn) rn.addEventListener('click', () => A.dialog('Rinomina progetto', `<div class="field"><label>Nome mostrato</label><input type="text" name="n" maxlength="100" value="${esc(A.projName(id))}"></div><p class="note">Nome originale: ${esc(id)}</p>`, (d) => { const n = { ...A.S.config.projectNames }, v = $('[name=n]', d).value.trim(); if (!v || v === id) delete n[id]; else n[id] = v; return A.saveConfig({ projectNames: n }, 'Nome aggiornato').then((ok) => { if (ok) A.go(true); return ok; }); }));
    const grid = $('.grid', root);
    if (!T.tok && !T.n && !T.prompts) { grid.innerHTML = `<section class="panel s12">${A.empty('Nessuna attività')}</section>`; return; }

    // ---- collegamenti ad altre schede
    const rels = { day: ['week', 'window', 'project', 'session', 'model'], week: ['window', 'project', 'area', 'model'], window: ['week', 'day', 'project', 'session', 'model'], session: ['project', 'area', 'model', 'day', 'window', 'week', 'skill'], project: ['area', 'model', 'skill', 'week'], area: ['project', 'model'], model: ['project', 'area'], month: ['project', 'area', 'model'], period: ['project', 'area', 'model', 'week'], src: ['area', 'project', 'model'], skill: ['project', 'model', 'session'] }[type];
    Promise.all(rels.map((d) => A.query({ ...q, by: [d], sort: ['day', 'window', 'week', 'session'].includes(d) ? 'last' : 'cost', limit: 7 }).then((r) => ({ d, r })))).then((list) => {
      if (tok !== A.pageToken) return;
      $('[data-rel]', root).innerHTML = list.map(({ d, r }) => { const l = r.rows.filter((x) => A.hasPage(d, x.k[0])).slice(0, 6); return l.length ? `<div class="rel-g"><span>${esc(A.DIMS[d])}</span>${l.map((x) => A.link(d, x.k[0], `${['area', 'model'].includes(d) ? `<i class="dot" style="background:${A.color(d, x.k[0])}"></i>` : ''}${esc(A.label(d, x.k[0], x))}`, 'chip')).join('')}${r.count > l.length ? `<small>+${r.count - l.length}</small>` : ''}</div>` : ''; }).join('');
    }).catch(() => {});

    // ---- pannelli
    const kp = { session: ['cost', 'tok', 'n', 'prompts', 'ctxMax', 'toolErr'], window: ['cost', 'tok', 'n', 'prompts', 'sessions', 'cacheHit'], model: ['cost', 'tok', 'n', 'costPerN', 'ctxAvg', 'cacheHit'] }[type] || ['cost', 'tok', 'n', 'prompts', 'sessions', 'cacheHit'];
    const list = [P.kpiRow(kp)];
    const week = type === 'week' && (id[0] === 'c' ? A.S.claude.weeks : A.S.codex.weeks).find((x) => x.id === id);
    if (week) list.push({ id: 'wk', title: 'Limite', span: 12, render(b) { const c = id[0] === 'c'; b.innerHTML = `<div class="kpis k4">${c ? A.kpi('Usato', A.fPctM(week), { info: A.kindText(week) }) + A.kpi('Probabile tra', week.low == null ? '–' : `${Math.round(week.low)}-${Math.round(week.high)}%`) + A.kpi('Ultimo ufficiale', week.real == null ? '–' : week.real + '%', { s: week.realAt ? A.fDT(week.realAt) : '' }) + (week.before || []).map((x) => A.kpi('Prima del reset', A.fPct(x.pct), { s: A.fDT(x.at) })).join('') : A.kpi('Massimo ufficiale', week.max + '%')}${A.kpi('Reset', A.fDT(week.end))}</div>`; } });
    const wn = type === 'window' && (id[0] === 'c' ? A.S.claude.blockHistory : A.S.codex.fiveWindows).find((x) => x.id === id);
    if (wn) list.push({ id: 'wn', title: 'Limite', span: 12, render(b) { b.innerHTML = `<div class="kpis k4">${id[0] === 'c' ? A.kpi('Usato', wn.pct == null ? '–' : '≈' + A.fPct(wn.pct), { info: 'Stima dal valore consumato' }) : A.kpi('Massimo ufficiale', wn.max + '%')}${A.kpi('Dalle', A.fTime(wn.start))}${A.kpi('Alle', A.fTime(wn.end))}</div>`; } });
    if (type === 'session') list.push({ id: 'growth', title: 'Crescita del contesto', span: 8, info: 'Quanto contesto rilegge ogni risposta. I cali sono compattazioni o nuovi inizi.', load: () => A.get('/api/events', { filters: { session: [id] }, sort: 't', dir: 'asc', limit: 5000 }), render(b, d) { const pts = d.rows.filter((r) => r.ctx && !r.sub); if (!pts.length) { b.innerHTML = A.empty('Nessun dettaglio'); return; } b.innerHTML = '<div class="chart"></div>'; Charts.line($('.chart', b), { height: 240, yFmt: A.fTok, yWidth: 52, series: [{ key: 'c', label: 'Contesto', color: A.slot(0), points: pts.map((r, i) => [i, r.ctx]), area: true }], xTicks: (a, z) => { const n = Math.max(1, Math.round((z - a) / 6)); const o = []; for (let i = 0; i <= z; i += n) o.push({ v: i, label: A.fTime(pts[i].t) }); return o; }, tip: (x, r) => { const e = pts[r[0].p[0]]; return `<b>${A.fDT(e.t)}</b>${A.tipRow('', 'Contesto', A.fTok(e.ctx))}${A.tipRow('', 'Uscita', A.fTok(e.o))}${A.tipRow('', 'Valore', A.fUSD(e.cost))}`; } }); } }, { ...P.typeSplit });
    else list.push(w('trend', 'Andamento', 'bars', 'cost', 'time', { span: 12, by2: type === 'model' || type === 'project' || type === 'skill' ? (type === 'model' ? 'area' : 'model') : type === 'area' ? 'project' : type === 'src' ? 'model' : 'area' }));
    const comp = { day: ['project', 'model'], week: ['project', 'area'], window: ['project', 'session'], session: [], project: ['model', 'session'], area: ['project', 'model'], model: ['project', 'area'], month: ['project', 'area'], period: ['project', 'area'], src: ['project', 'surface'], skill: ['project', 'session'] }[type];
    for (const d of comp) list.push(w('c-' + d, A.DIMS[d], 'hbars', 'cost', d, { limit: 8 }));
    if (['project', 'area', 'model', 'src', 'week', 'month', 'period'].includes(type)) list.push(w('map', 'Giorno e ora', 'matrix', 'cost', 'dow', { by2: 'hour', span: 12 }));
    if (type !== 'model' && type !== 'session') list.push({ ...P.typeSplit, span: 6 });
    if (['project', 'session', 'day', 'area', 'skill'].includes(type)) list.push({ ...P.tools, span: type === 'session' ? 12 : 6 });
    if (['project', 'area', 'day', 'window'].includes(type)) list.push(P.sessions());
    list.push(P.events());
    for (const p of list) A.panel(grid, p);
  };
  A.entityKind = KIND;
})();
