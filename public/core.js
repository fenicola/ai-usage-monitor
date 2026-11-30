/* Base comune: formati, stato, filtri, navigazione, menu, dialoghi. */
(function () {
  'use strict';
  const A = window.App = {};
  const Ch = window.Charts, esc = A.esc = (t) => Ch.esc(t == null ? '' : t);
  const $ = A.$ = (s, r = document) => r.querySelector(s);
  const $$ = A.$$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const MIN = A.MIN = 6e4, H = A.H = 36e5, DAY = A.DAY = 864e5, WEEK = A.WEEK = 7 * DAY;
  A.Sfx = window.Sfx || { tick() {}, pop() {}, whoosh() {}, chime() {}, alert() {}, success() {}, isEnabled: () => false, toggle: () => false, setEnabled() {} };
  A.S = null;

  // ------------------------------------------------------------ formati
  const nf0 = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 }), nf1 = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 }), nf2 = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  A.fInt = (n) => (n == null ? 'n.d.' : nf0.format(n));
  A.fNum1 = (n) => (n == null ? 'n.d.' : nf1.format(n));
  A.fTok = (n) => { if (n == null) return 'n.d.'; const a = Math.abs(n); return a >= 1e9 ? nf1.format(n / 1e9) + ' Mld' : a >= 1e6 ? nf1.format(n / 1e6) + ' M' : a >= 1e3 ? nf1.format(n / 1e3) + 'k' : nf0.format(n); };
  A.fUSD = (v) => { if (v == null) return 'n.d.'; const a = Math.abs(v); return (v < 0 ? '-' : '') + '$' + (a >= 10000 ? nf1.format(a / 1000) + 'k' : a >= 100 ? nf0.format(a) : a === 0 ? '0' : a < 0.01 ? '<0,01' : nf2.format(a)); };
  A.fPct = (v) => (v == null || isNaN(v) ? '–' : Math.round(v) + '%');
  A.fDur = (ms) => {
    if (ms == null) return '–'; if (ms <= 0) return 'ora';
    const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / H), m = Math.floor((ms % H) / MIN), s = Math.floor((ms % MIN) / 1000);
    return d ? `${d}g ${h}h` : h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s).padStart(2, '0')}s`;
  };
  A.fDate = (t, o) => new Date(t).toLocaleDateString('it-IT', o || { day: 'numeric', month: 'short' });
  A.fTime = (t) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  A.fDT = (t) => (t ? new Date(t).toLocaleString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–');
  A.fDay = (t) => new Date(t).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  A.rel = (t) => { if (!t) return 'mai'; const d = Date.now() - t; return d < 0 ? 'tra ' + A.fDur(-d) : d < MIN ? 'adesso' : d < H ? Math.round(d / MIN) + ' min fa' : d < DAY ? Math.round(d / H) + ' h fa' : d < 2 * DAY ? 'ieri' : A.fDate(t, d > 300 * DAY ? { day: 'numeric', month: 'short', year: 'numeric' } : undefined); };
  const pad = A.pad = (n) => String(n).padStart(2, '0');
  const dkey = A.dkey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const dFrom = A.dFrom = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d || 1).getTime(); };
  A.addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
  const css = A.css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  A.slot = (i) => (i >= 0 && i < 8 ? css('--m' + (i + 1)) : css('--axis'));
  A.col = { claude: () => css('--claude'), chatgpt: () => css('--chatgpt'), muted: () => css('--axis'), text2: () => css('--text-2'), text3: () => css('--text-3'), input: () => css('--s-input'), cw: () => css('--s-cw'), cr: () => css('--s-cr'), out: () => css('--s-out') };
  A.status = (p) => {
    const t = A.S.config.thresholds;
    if (p == null) return { cls: '', label: 'Non disponibile', icon: '·', color: css('--axis') };
    if (p < t.warn) return { cls: 'good', label: 'Tranquillo', icon: '●', color: css('--good') };
    if (p < t.serious) return { cls: 'warning', label: 'Occhio', icon: '▲', color: css('--warning') };
    if (p < 100) return { cls: 'serious', label: 'Quasi al limite', icon: '◆', color: css('--serious') };
    return { cls: 'critical', label: 'Esaurito', icon: '■', color: css('--critical') };
  };
  // misura con origine: ≈ se stimata, forbice nella ⓘ
  A.kindText = (m) => ({ ufficiale: `Dato ufficiale ${A.rel(m.at)}`, misto: `Ufficiale ${A.fPct(m.base)} ${A.rel(m.at)}, più il consumo letto dai log dopo`, stima: 'Stima dai log, nessuna rilevazione ufficiale', ricostruito: 'Stima su giorni ricostruiti: poco affidabile', parziale: 'Ultimo dato ufficiale: il consumo successivo non è stimabile', assente: 'Nessun dato' }[m.kind] || '') + (m.low != null && m.high != null && m.high - m.low >= 1 ? `. Probabile tra ${Math.round(m.low)}% e ${Math.round(m.high)}%` : '');
  A.approx = (m) => m && m.pct != null && m.kind !== 'ufficiale';
  A.fPctM = (m) => (m.pct == null ? '–' : (A.approx(m) ? '≈' : '') + A.fPct(m.pct));

  // ------------------------------------------------------------ dizionario di misure e raggruppamenti
  A.METRICS = {
    cost: { l: 'Valore API', f: A.fUSD, add: true, info: 'Quanto costerebbe lo stesso uso pagando a token. Non è la spesa reale.' }, tok: { l: 'Token', f: A.fTok, add: true }, n: { l: 'Risposte', f: A.fInt, add: true, info: 'Contate solo dai log esatti' },
    prompts: { l: 'Messaggi scritti', f: A.fInt, add: true, info: 'Solo Claude Code, dalle trascrizioni ancora presenti' }, sessions: { l: 'Sessioni', f: A.fInt }, projects: { l: 'Progetti', f: A.fInt }, days: { l: 'Giorni attivi', f: A.fInt },
    i: { l: 'Token in ingresso', f: A.fTok, add: true }, cw: { l: 'Scritture in cache', f: A.fTok, add: true }, r: { l: 'Letture da cache', f: A.fTok, add: true }, o: { l: 'Token in uscita', f: A.fTok, add: true }, th: { l: 'Token di ragionamento', f: A.fTok, add: true },
    ci: { l: 'Valore ingresso', f: A.fUSD, add: true }, ccw: { l: 'Valore scritture cache', f: A.fUSD, add: true }, cr: { l: 'Valore letture cache', f: A.fUSD, add: true }, co: { l: 'Valore uscita', f: A.fUSD, add: true },
    ctxAvg: { l: 'Contesto medio', f: A.fTok }, ctxMax: { l: 'Contesto massimo', f: A.fTok }, cacheHit: { l: 'Cache', f: A.fPct, info: 'Quota dell\'ingresso letta dalla cache' }, thShare: { l: 'Ragionamento', f: A.fPct, info: 'Quota dei token in uscita' },
    costPerN: { l: 'Valore per risposta', f: A.fUSD }, tokPerN: { l: 'Token per risposta', f: A.fTok }, outPerN: { l: 'Uscita per risposta', f: A.fTok }, tools: { l: 'Strumenti usati', f: A.fInt, add: true }, toolErr: { l: 'Errori degli strumenti', f: A.fInt, add: true }
  };
  A.DIMS = {
    time: 'Tempo', day: 'Giorno', isoweek: 'Settimana (lun-dom)', week: 'Settimana del limite', month: 'Mese', period: 'Periodo di fatturazione', hour: 'Ora del giorno', dow: 'Giorno della settimana', window: 'Finestra 5h',
    src: 'Fonte', surface: 'Canale', area: 'Area', project: 'Progetto', session: 'Sessione', model: 'Modello', ctx: 'Dimensione del contesto', effort: 'Sforzo', skill: 'Skill', sub: 'Subagenti', branch: 'Ramo git', entry: 'App', quality: 'Origine del dato', hourStart: 'Ora'
  };
  const DOW = A.DOW = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
  const CTX = ['< 50k', '50-100k', '100-200k', '200-400k', '> 400k'];
  const SURF = { code: 'Claude Code', codex: 'Codex', web: 'Chat web' }, SRC = { claude: 'Claude', chatgpt: 'ChatGPT' };
  A.modelMeta = (m) => A.S.meta.models.find((x) => x.m === m);
  A.projName = (p) => A.S.config.projectNames[p] || p;
  A.areaName = (id) => { const a = A.S.config.areas.find((x) => x.id === id); return a ? a.name : id === 'none' ? 'Non attribuito' : id; };
  A.sessLabel = (r) => r.title || `${A.projName(r.p0 || r.p || '')} · ${A.fDate(r.first || r.t)} ${A.fTime(r.first || r.t)}`;
  A.label = (dim, v, row) => {
    if (v === '' || v == null) return 'Non indicato';
    switch (dim) {
      case 'src': return SRC[v] || v; case 'surface': return SURF[v] || v; case 'area': return A.areaName(v); case 'project': return A.projName(v);
      case 'model': { const m = A.modelMeta(v); return m ? (m.m === 'non specificato' ? 'Non specificato' : m.name) : v; }
      case 'session': return row ? A.sessLabel(row) : 'Sessione ' + v.slice(0, 8);
      case 'day': return A.fDate(dFrom(v)); case 'month': return new Date(dFrom(v)).toLocaleDateString('it-IT', { month: 'short', year: '2-digit' }); case 'isoweek': return A.fDate(dFrom(v));
      case 'week': case 'period': return A.fDate(Number(v.slice(1))) + (v[0] === 'x' ? ' GPT' : ''); case 'window': return `${A.fDate(Number(v.slice(1)))} ${A.fTime(Number(v.slice(1)))}${v[0] === 'x' ? ' GPT' : ''}`;
      case 'hour': return pad(v); case 'dow': return DOW[v]; case 'hourStart': return A.fTime(Number(v)); case 'ctx': return CTX[v]; case 'sub': return v === '1' ? 'Subagenti' : 'Conversazione';
      case 'quality': return { log: 'Esatto (log)', ricostruito: 'Ricostruito', stima: 'Stimato' }[v] || v; case 'effort': return { low: 'Basso', medium: 'Medio', high: 'Alto', xhigh: 'Molto alto', max: 'Massimo' }[v] || v; case 'entry': return { cli: 'Terminale', 'claude-vscode': 'VS Code' }[v] || v;
      default: return v;
    }
  };
  // il colore appartiene alla voce, non alla posizione in classifica
  A.color = (dim, v) => {
    if (dim === 'src') return v === 'claude' ? A.col.claude() : A.col.chatgpt();
    if (dim === 'surface') return v === 'code' ? A.col.claude() : v === 'codex' ? A.col.chatgpt() : A.slot(6);
    if (dim === 'area') return A.slot(A.S.config.areas.findIndex((a) => a.id === v));
    if (dim === 'model') { const l = A.S.meta.models.filter((m) => m.m !== 'non specificato' && m.m !== 'chat web'); return A.slot(l.findIndex((m) => m.m === v)); }
    if (dim === 'project') return A.slot(A.S.meta.projects.filter((p) => p.p !== 'Non attribuito').findIndex((p) => p.p === v));
    if (dim === 'skill') return A.slot(A.S.meta.skills.indexOf(v)); if (dim === 'effort') return A.slot(A.S.meta.efforts.indexOf(v));
    if (dim === 'ctx') return A.slot(Number(v)); if (dim === 'sub') return A.slot(v === '1' ? 1 : 0); if (dim === 'quality') return A.slot(['log', 'ricostruito', 'stima'].indexOf(v));
    return A.slot(0);
  };

  // ------------------------------------------------------------ rete
  A.post = async (url, body) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Errore ' + r.status); return j;
  };
  const memo = new Map();
  A.get = async (path, q) => {
    const key = path + JSON.stringify(q || {}), hit = memo.get(key);
    if (hit && hit.v === A.S.dataVersion) return hit.p;
    const p = fetch(path + (q ? '?q=' + encodeURIComponent(JSON.stringify(q)) : '')).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Errore'); return j; });
    memo.set(key, { v: A.S.dataVersion, p }); p.catch(() => memo.delete(key));
    if (memo.size > 200) memo.delete(memo.keys().next().value);
    return p;
  };
  A.query = (q) => A.get('/api/query', q);
  A.saveConfig = async (patch, msg) => {
    try { const r = await A.post('/api/config', patch); if (A.S && r.config) Object.assign(A.S.config, r.config, { ui: A.S.config.ui }); A.Sfx.success(); if (msg) A.toast(msg); return true; }
    catch (e) { A.Sfx.alert(); A.toast(e.message, true); return false; }
  };

  // ------------------------------------------------------------ preferenze (nel profilo locale: valgono nell'app e nel browser)
  const pend = { prefs: {}, layouts: {} }; let pt = null;
  const flush = () => { const b = JSON.parse(JSON.stringify(pend)); pend.prefs = {}; pend.layouts = {}; A.post('/api/ui', b).catch((e) => A.toast(e.message, true)); };
  const put = (g, k, v) => { const ui = A.S.config.ui; if (v === null) delete ui[g][k]; else ui[g][k] = v; pend[g][k] = v; clearTimeout(pt); pt = setTimeout(flush, 500); };
  A.applyPending = () => { for (const g of ['prefs', 'layouts']) for (const [k, v] of Object.entries(pend[g])) if (v === null) delete A.S.config.ui[g][k]; else A.S.config.ui[g][k] = v; };
  A.pref = (k, d) => { const v = A.S && A.S.config.ui.prefs[k]; return v === undefined ? d : v; };
  A.setPref = (k, v) => put('prefs', k, v);
  A.layout = (p) => A.S.config.ui.layouts[p] || {};
  A.setLayout = (p, l) => put('layouts', p, l);
  addEventListener('pagehide', () => { if (Object.keys(pend.prefs).length + Object.keys(pend.layouts).length) fetch('/api/ui', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Dashboard': '1' }, body: JSON.stringify(pend) }); });

  // ------------------------------------------------------------ navigazione: tutto lo stato sta nell'indirizzo
  const FILTER_DIMS = A.FILTER_DIMS = ['src', 'area', 'project', 'model', 'session', 'surface', 'effort', 'skill', 'sub', 'ctx', 'hour', 'dow', 'branch', 'entry', 'quality', 'week', 'window', 'period', 'month', 'isoweek'];
  A.parse = (hash) => {
    const [path, qs] = (hash || '#/oggi').replace(/^#\/?/, '').split('?');
    const parts = path.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
    const sp = new URLSearchParams(qs || ''), filters = {};
    for (const d of FILTER_DIMS) if (sp.has(d)) filters[d] = sp.getAll(d);
    return { parts, p: sp.get('p'), cmp: sp.get('cmp') === '1', filters, extra: Object.fromEntries([...sp].filter(([k]) => !FILTER_DIMS.includes(k) && !['p', 'cmp'].includes(k))) };
  };
  A.build = (r) => {
    const sp = new URLSearchParams(); if (r.p) sp.set('p', r.p); if (r.cmp) sp.set('cmp', '1');
    for (const [d, vs] of Object.entries(r.filters || {})) for (const v of vs) sp.append(d, v);
    for (const [k, v] of Object.entries(r.extra || {})) if (v != null && v !== '') sp.set(k, v);
    const q = sp.toString(); return '#/' + r.parts.map(encodeURIComponent).join('/') + (q ? '?' + q : '');
  };
  A.R = { parts: ['oggi'], filters: {}, extra: {} };
  A.nav = (patch, replace) => { const h = A.build({ ...A.R, ...patch }); if (h === location.hash) return; if (replace) { history.replaceState(null, '', h); A.go(); } else location.hash = h; };
  // il link conserva periodo e confronto, così non si perde il contesto
  A.entityHash = (type, id, keep = true) => A.build({ parts: ['scheda', type, id], p: keep ? A.R.p : null, cmp: false, filters: {}, extra: {} });
  A.link = (type, id, text, cls) => `<a class="ent ${cls || ''}" href="${esc(A.entityHash(type, id, !['day', 'week', 'window', 'month', 'period', 'session'].includes(type)))}">${text}</a>`;

  // ------------------------------------------------------------ periodo
  A.PERIODS = [['oggi', 'Oggi'], ['7g', '7 giorni'], ['30g', '30 giorni'], ['90g', '90 giorni'], ['sett', 'Settimana del limite'], ['mese', 'Questo mese'], ['anno', 'Quest\'anno'], ['tutto', 'Tutto']];
  A.periodKey = () => A.R.p || (A.R.parts[0] === 'scheda' ? 'tutto' : A.pref('period', '30g'));
  A.range = (key) => {
    const now = Date.now(), t0 = dFrom(A.S.todayKey), end = A.addDays(t0, 1);
    const days = (n) => ({ from: A.addDays(t0, -(n - 1)), to: end });
    if (key === 'oggi') return { from: t0, to: end };
    if (key === 'sett') return { from: A.S.claude.week.start, to: A.S.claude.week.end };
    if (key === 'mese') { const d = new Date(t0); return { from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: end }; }
    if (key === 'anno') return { from: new Date(new Date(t0).getFullYear(), 0, 1).getTime(), to: end };
    if (key === 'tutto') return { from: dFrom(dkey(A.S.firstEver)), to: end };
    const m = /^(\d+)g$/.exec(key); if (m) return days(Math.min(5000, Number(m[1])));
    const c = /^(\d{4}-\d{2}-\d{2})[.:]{1,2}(\d{4}-\d{2}-\d{2})$/.exec(key); if (c) return { from: dFrom(c[1]), to: A.addDays(dFrom(c[2]), 1) };
    return days(30);
  };
  A.periodLabel = (key) => { const p = A.PERIODS.find((x) => x[0] === key); if (p) return p[1]; const g = /^(\d+)g$/.exec(key); if (g) return g[1] + ' giorni'; const r = A.range(key); const last = A.addDays(r.to, -1); return dkey(r.from) === dkey(last) ? A.fDate(r.from, { day: 'numeric', month: 'short', year: 'numeric' }) : `${A.fDate(r.from)} – ${A.fDate(last, { day: 'numeric', month: 'short', year: 'numeric' })}`; };
  // periodo precedente della stessa durata; se quello attuale è in corso si confronta la stessa frazione già trascorsa
  A.prevRange = (r) => { const now = Date.now(), to = Math.min(r.to, now), len = r.to - r.from; return { from: r.from - len, to: r.from - len + (to - r.from) }; };
  A.timeDim = (r) => { const d = (r.to - r.from) / DAY; return d <= 2.1 ? 'hourStart' : d <= 93 ? 'day' : d <= 400 ? 'isoweek' : 'month'; };
  A.timeBuckets = (dim, r) => {
    const out = [], end = Math.min(r.to, A.addDays(dFrom(A.S.todayKey), 1));
    if (dim === 'hourStart') { for (let t = r.from; t < end; t += H) out.push(String(t)); return out; }
    if (dim === 'month') { const d = new Date(r.from); for (let m = new Date(d.getFullYear(), d.getMonth(), 1); m.getTime() < end; m.setMonth(m.getMonth() + 1)) out.push(dkey(m.getTime()).slice(0, 7)); return out; }
    let t = r.from; if (dim === 'isoweek') { const d = new Date(t); d.setHours(0, 0, 0, 0); t = A.addDays(d.getTime(), -((d.getDay() + 6) % 7)); } else t = dFrom(dkey(t));
    for (; t < end; t = A.addDays(t, dim === 'isoweek' ? 7 : 1)) out.push(dkey(t)); return out;
  };
  A.F = () => { const key = A.periodKey(), r = A.range(key); return { key, ...r, cmp: A.R.cmp, filters: A.R.filters }; };

  // ------------------------------------------------------------ menu a comparsa
  const pop = $('#pop');
  A.closePop = () => { pop.hidden = true; pop.innerHTML = ''; };
  A.popAt = (ev, items, html) => {
    pop.innerHTML = html || items.map((it, i) => (it === '-' ? '<hr>' : it.head ? `<div class="pop-h">${esc(it.head)}</div>` : `<button role="menuitem" data-i="${i}" class="${it.on ? 'on' : ''}">${it.color ? `<i class="dot" style="background:${it.color}"></i>` : ''}<span>${esc(it.label)}</span>${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ''}</button>`)).join('');
    pop.hidden = false;
    const r = pop.getBoundingClientRect(), x = Math.min(ev.clientX, innerWidth - r.width - 10), y = ev.clientY + r.height + 12 > innerHeight ? Math.max(8, ev.clientY - r.height - 6) : ev.clientY + 6;
    pop.style.left = Math.max(8, x) + 'px'; pop.style.top = y + 'px';
    if (items) $$('button[data-i]', pop).forEach((b) => b.addEventListener('click', () => { const it = items[b.dataset.i]; if (!it.stay) A.closePop(); it.fn(b); }));
    A.popT = performance.now();
    const f = $('button,input', pop); if (f) f.focus({ preventScroll: true });
  };
  A.popBelow = (el, items, html) => { const r = el.getBoundingClientRect(); A.popAt({ clientX: r.left, clientY: r.bottom }, items, html); };
  document.addEventListener('mousedown', (e) => { if (!pop.hidden && !pop.contains(e.target)) A.closePop(); });
  addEventListener('scroll', (e) => { if (!pop.hidden && !pop.contains(e.target) && performance.now() - A.popT > 300) A.closePop(); }, true);
  pop.addEventListener('keydown', (e) => { const l = $$('button', pop), i = l.indexOf(document.activeElement); if (e.key === 'ArrowDown') { e.preventDefault(); l[(i + 1) % l.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); l[(i - 1 + l.length) % l.length].focus(); } else if (e.key === 'Escape') { e.stopPropagation(); A.closePop(); } });

  // ------------------------------------------------------------ filtri
  A.toggleFilter = (dim, v, mode = 'add') => {
    const f = JSON.parse(JSON.stringify(A.R.filters)), cur = (f[dim] || []).filter((x) => x.replace(/^!/, '') !== String(v));
    if (mode === 'add') cur.push(String(v)); else if (mode === 'not') cur.push('!' + v);
    if (cur.length) f[dim] = cur; else delete f[dim];
    A.nav({ filters: f });
  };
  const ENT = ['day', 'week', 'window', 'session', 'project', 'area', 'model', 'month', 'period', 'src', 'skill'];
  A.hasPage = (dim, v) => ENT.includes(dim) && v !== '' && v != null && !(dim === 'project' && v === 'Non attribuito') && !(dim === 'area' && v === 'none');
  // clic su un segno qualunque: apri la scheda, filtra tutto, escludi
  A.pick = (ev, dim, v, row) => {
    if (dim === 'hourStart') { location.hash = A.entityHash('day', dkey(Number(v)), false); return; }
    const name = A.label(dim, v, row), items = [{ head: name }];
    if (A.hasPage(dim, v)) items.push({ label: 'Apri la scheda', fn: () => { location.hash = A.entityHash(dim, v, !['day', 'week', 'window', 'month', 'period', 'session'].includes(dim)); } });
    if (['day', 'month', 'isoweek'].includes(dim)) { const from = dFrom(v), to = dim === 'day' ? from : dim === 'isoweek' ? A.addDays(from, 6) : new Date(new Date(from).getFullYear(), new Date(from).getMonth() + 1, 0).getTime(); if (A.filterable()) items.push({ label: 'Mostra solo questo periodo', fn: () => A.nav({ p: `${dkey(from)}..${dkey(to)}` }) }); }
    if (FILTER_DIMS.includes(dim) && v !== '' && A.filterable() && !(A.R.parts[0] === 'scheda' && A.R.parts[1] === dim)) items.push({ label: 'Filtra tutto', fn: () => A.toggleFilter(dim, v) }, { label: 'Escludi', fn: () => A.toggleFilter(dim, v, 'not') });
    if (items.length === 2 && A.hasPage(dim, v)) { items[1].fn(); return; }
    if (items.length > 1) A.popAt(ev, items);
  };
  A.filterable = () => { const s = A.SECTIONS && A.SECTIONS[A.R.parts[0]]; return A.R.parts[0] === 'scheda' || A.R.parts[0] === 'dashboard' || !!(s && A.tabDef().filters); };

  // ------------------------------------------------------------ dialoghi, avvisi, pezzi comuni
  A.toast = (msg, bad) => { const t = $('#toast'); t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), bad ? 5200 : 2800); };
  A.dialog = (title, html, onOk, okLabel = 'Salva') => new Promise((res) => {
    const d = $('#dlg');
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><div class="dlg-b">${html}</div><div class="dlg-f"><button type="button" class="btn" data-no>Annulla</button><button type="submit" class="btn primary">${esc(okLabel)}</button></div></form>`;
    const done = (v) => { if (d.open) d.close(); res(v); };
    $('[data-no]', d).onclick = () => done(null);
    d.oncancel = () => done(null);
    $('form', d).onsubmit = async (e) => { e.preventDefault(); try { const v = onOk ? await onOk(d) : true; if (v !== false) done(v === undefined ? true : v); } catch (er) { A.toast(er.message, true); } };
    if (A.dlgInit) { A.dlgInit(d); A.dlgInit = null; }
    d.showModal(); const f = $('input,select', d); if (f) f.focus();
  });
  // conferma a due clic, senza finestre di sistema
  A.confirmBtn = (b, fn) => b.addEventListener('click', () => { if (b.dataset.sure) { delete b.dataset.sure; fn(); } else { const t = b.textContent; b.dataset.sure = '1'; b.textContent = 'Sicuro?'; setTimeout(() => { if (b.dataset.sure) { delete b.dataset.sure; b.textContent = t; } }, 3000); } });
  A.download = (name, text, type = 'text/csv;charset=utf-8') => { const u = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 10000); };
  A.csv = (cols, rows) => '﻿' + [cols, ...rows].map((r) => r.map((c) => { let s = c == null ? '' : typeof c === 'number' ? String(c).replace('.', ',') : String(c); if (typeof c === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(';')).join('\n');
  A.tipRow = (color, label, value) => `<div class="row"><span>${color ? `<i class="key" style="background:${color}"></i>` : ''}${esc(label)}</span><span>${value}</span></div>`;
  A.legend = (items) => (items.length < 2 ? '' : `<div class="legend">${items.map((i) => `<span><i style="background:${i.color}${i.hatch ? ';opacity:.55' : ''}"></i>${esc(i.label)}</span>`).join('')}</div>`);
  A.info = (text) => (text ? `<span class="itip" tabindex="0" data-tip="${esc(text)}">i</span>` : '');
  A.kpi = (l, v, o = {}) => `<${o.href ? `a href="${esc(o.href)}"` : 'div'} class="kpi"><div class="l">${o.dot ? `<span class="dot ${o.dot}"></span>` : ''}${esc(l)}${A.info(o.info)}</div><div class="v num">${v}</div>${o.delta || ''}${o.s ? `<div class="s">${o.s}</div>` : ''}</${o.href ? 'a' : 'div'}>`;
  // prima di questa data i log esatti non ci sono più: progetti, aree e sessioni non sono noti, quindi niente confronto
  A.prevUnsure = (r, by) => A.prevRange(r).from < dFrom(A.S.cutoffDay) && (!!by && !['src', 'model'].includes(by) || Object.keys(A.F().filters).some((k) => !['src', 'model'].includes(k)));
  A.UNSURE = 'Confronto non disponibile: il periodo precedente comprende giorni senza log esatti.';
  A.delta = (cur, prev) => { if (cur == null || prev == null) return ''; if (!prev) return cur ? '<div class="s">nuovo</div>' : ''; const d = (cur / prev - 1) * 100; return `<div class="s num">${d >= 0 ? '▲' : '▼'} ${Math.abs(d) >= 1000 ? '>999' : Math.round(Math.abs(d))}%</div>`; };
  A.seg = (name, options, cur, fn) => { const el = document.createElement('div'); el.className = 'seg'; el.innerHTML = options.map(([v, l]) => `<button type="button" data-v="${esc(v)}" class="${v === cur ? 'on' : ''}">${esc(l)}</button>`).join(''); el.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b || b.classList.contains('on')) return; $$('button', el).forEach((x) => x.classList.toggle('on', x === b)); if (name) A.setPref(name, b.dataset.v); A.Sfx.pop(); fn(b.dataset.v); }); return el; };
  A.opts = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  A.empty = (t) => `<div class="empty">${esc(t)}</div>`;
  A.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  document.addEventListener('mousemove', (e) => { const t = e.target.closest && e.target.closest('.itip'); if (t) Ch.showTip(esc(t.dataset.tip || ''), e); });
  document.addEventListener('mouseout', (e) => { if (e.target.closest && e.target.closest('.itip')) Ch.hideTip(); });
  document.addEventListener('focusin', (e) => { const t = e.target.closest && e.target.closest('.itip'); if (t) { const r = t.getBoundingClientRect(); Ch.showTip(esc(t.dataset.tip || ''), { clientX: r.left, clientY: r.bottom }); } });
  document.addEventListener('focusout', (e) => { if (e.target.closest && e.target.closest('.itip')) Ch.hideTip(); });
})();
