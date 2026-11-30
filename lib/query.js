// Motore di interrogazione: un solo registro di eventi, filtri uguali per tutta l'app.
'use strict';
const H = 3600e3, DAY = 864e5;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const CTX = [[5e4, '0'], [1e5, '1'], [2e5, '2'], [4e5, '3'], [Infinity, '4']];
const ctxBucket = (c) => CTX.find((b) => c < b[0])[1];
const tzHour = (t) => { const d = new Date(t); d.setMinutes(0, 0, 0); return d.getTime(); };
const localWeek = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dayKey(d.getTime()); };

// dimensioni: nome → valore dell'evento
const DIMS = {
  src: (e) => e.src, surface: (e) => e.surface, area: (e) => e.area, project: (e) => e.p, model: (e) => e.m, session: (e) => e.s,
  day: (e) => e.d, month: (e) => e.d.slice(0, 7), hour: (e) => (e.exact ? String(new Date(e.t).getHours()) : null),
  dow: (e) => String((new Date(e.t).getDay() + 6) % 7), hourStart: (e) => (e.exact ? String(tzHour(e.t)) : null),
  isoweek: (e) => localWeek(e.t), week: (e) => (e.week != null ? String(e.week) : null), window: (e) => (e.win != null ? String(e.win) : null), period: (e) => (e.period != null ? String(e.period) : null),
  ctx: (e) => (e.exact ? ctxBucket(e.ctx) : null), sub: (e) => (e.exact ? (e.sub ? '1' : '0') : null), effort: (e) => e.effort || null, skill: (e) => e.skill || null,
  branch: (e) => e.branch || null, entry: (e) => e.entry || null, quality: (e) => e.q
};
const METRICS = ['tok', 'cost', 'n', 'i', 'o', 'cw', 'r', 'th', 'ci', 'co', 'ccw', 'cr', 'cs', 'ctxAvg', 'ctxMax', 'cacheHit', 'thShare', 'sessions', 'days', 'projects', 'costPerN', 'tokPerN', 'outPerN', 'prompts', 'tools', 'toolErr'];

function acc() { return { tok: 0, cost: 0, n: 0, i: 0, o: 0, cw: 0, r: 0, th: 0, ci: 0, co: 0, ccw: 0, cr: 0, cs: 0, ctxSum: 0, ctxMax: 0, exactN: 0, exactTok: 0, estTok: 0, unpriced: 0, unpricedTok: 0, prompts: 0, tools: 0, toolErr: 0, first: Infinity, last: 0, p0: null, m0: null, a0: null, src0: null, title: null, S: new Set(), D: new Set(), P: new Set() }; }
function add(a, e) {
  if (e.kind === 'prompt') { a.prompts++; return; }
  if (e.kind === 'tool') { a.tools++; if (e.err) a.toolErr++; return; }
  a.tok += e.tok; a.n += e.n;
  if (e.cost == null) { a.unpriced += e.n; a.unpricedTok += e.tok; } else a.cost += e.cost;
  if (e.exact) {
    a.i += e.i; a.o += e.o; a.cw += e.cw; a.r += e.r; a.th += e.th; a.ci += e.ci; a.co += e.co; a.ccw += e.ccw; a.cr += e.cr; a.cs += e.cs;
    a.ctxSum += e.ctx; if (e.ctx > a.ctxMax) a.ctxMax = e.ctx; a.exactN++; a.exactTok += e.tok;
    if (e.s) a.S.add(e.s); if (e.p) a.P.add(e.p);
  } else a.estTok += e.tok;
  a.D.add(e.d);
  if (e.t < a.first) a.first = e.t;
  if (e.t >= a.last) { a.last = e.t; a.p0 = e.p; a.m0 = e.m; a.a0 = e.area; a.src0 = e.src; if (e.title) a.title = e.title; }
}
function finish(a) {
  const side = a.i + a.cw + a.r;
  const known = a.tok > a.unpricedTok || a.tok === 0;
  return {
    tok: a.tok, cost: known ? a.cost : null, n: a.n, i: a.i, o: a.o, cw: a.cw, r: a.r, th: a.th, ci: a.ci, co: a.co, ccw: a.ccw, cr: a.cr, cs: a.cs,
    ctxAvg: a.exactN ? a.ctxSum / a.exactN : null, ctxMax: a.exactN ? a.ctxMax : null, cacheHit: side ? a.r / side * 100 : null, thShare: a.o ? a.th / a.o * 100 : null,
    sessions: a.S.size, days: a.D.size, projects: a.P.size, costPerN: known && a.n && !a.unpriced ? a.cost / a.n : null, tokPerN: a.n ? a.tok / a.n : null, outPerN: a.exactN ? a.o / a.exactN : null,
    prompts: a.prompts, tools: a.tools, toolErr: a.toolErr,
    unpriced: a.unpriced, unpricedTok: a.unpricedTok, estTok: a.estTok, exactTok: a.exactTok, first: a.first === Infinity ? null : a.first, last: a.last || null, p0: a.p0, m0: a.m0, a0: a.a0, src0: a.src0, title: a.title
  };
}
function checkDims(list) { for (const d of list) if (!Object.hasOwn(DIMS, d)) throw new Error('Dimensione sconosciuta: ' + d); return list; }
function makeFilter(q) {
  const f = q.filters || {};
  const tests = [];
  for (const [k, vals] of Object.entries(f)) {
    checkDims([k]);
    const list = (Array.isArray(vals) ? vals : [vals]).map(String);
    if (!list.length) continue;
    const not = list.filter((v) => v.startsWith('!')).map((v) => v.slice(1)), yes = list.filter((v) => !v.startsWith('!'));
    const get = DIMS[k];
    tests.push((e) => { const v = get(e); const s = v == null ? '' : String(v); return (!yes.length || yes.includes(s)) && !not.includes(s); });
  }
  const from = q.from == null ? -Infinity : Number(q.from), to = q.to == null ? Infinity : Number(q.to);
  if (Number.isNaN(from) || Number.isNaN(to)) throw new Error('Periodo non valido');
  return (e) => e.t >= from && e.t < to && tests.every((x) => x(e));
}
function run(events, q) {
  const by = checkDims([].concat(q.by || []).filter(Boolean));
  if (by.length > 2) throw new Error('Al massimo due raggruppamenti');
  const ok = makeFilter(q);
  const total = acc(), groups = new Map();
  for (const e of events) {
    if (!ok(e)) continue;
    add(total, e);
    if (!by.length) continue;
    // strumenti ed eventi senza un valore per la dimensione non creano gruppi propri quando non hanno senso
    const ks = by.map((d) => { const v = DIMS[d](e); return v == null ? '' : String(v); });
    const key = ks.join('\u0001');
    let g = groups.get(key);
    if (!g) { if (e.kind) { if (ks.some((k) => k === '')) continue; } groups.set(key, g = { k: ks, a: acc() }); }
    add(g.a, e);
  }
  let rows = [...groups.values()].map((g) => ({ k: g.k, ...finish(g.a) })).filter((r) => r.n > 0 || r.tok > 0 || q.keepEmpty);
  const sort = METRICS.includes(q.sort) || q.sort === 'last' || q.sort === 'first' ? q.sort : 'cost';
  const dir = q.dir === 'asc' ? 1 : -1;
  if (q.sort === 'key') rows.sort((a, b) => dir * -1 * (a.k[0] < b.k[0] ? -1 : 1));
  else rows.sort((a, b) => dir * ((a[sort] == null ? -1 : a[sort]) - (b[sort] == null ? -1 : b[sort])) || b.tok - a.tok);
  const count = rows.length;
  if (q.limit) rows = rows.slice(q.offset || 0, (q.offset || 0) + Math.min(5000, Number(q.limit)));
  return { total: finish(total), rows, count };
}
function list(events, q) {
  const ok = makeFilter(q);
  const all = events.filter((e) => !e.kind && ok(e));
  const key = ['t', 'cost', 'tok', 'ctx', 'o'].includes(q.sort) ? q.sort : 't', dir = q.dir === 'asc' ? 1 : -1;
  all.sort((a, b) => dir * ((a[key] == null ? -1 : a[key]) - (b[key] == null ? -1 : b[key])));
  const off = Number(q.offset) || 0, lim = Math.min(20000, Number(q.limit) || 100);
  return { count: all.length, rows: all.slice(off, off + lim).map((e) => ({ t: e.t, src: e.src, surface: e.surface, p: e.p, area: e.area, m: e.m, s: e.s, tok: e.tok, cost: e.cost, n: e.n, i: e.i, o: e.o, cw: e.cw, r: e.r, th: e.th, ctx: e.ctx, sub: e.sub ? 1 : 0, effort: e.effort, skill: e.skill, branch: e.branch, entry: e.entry, q: e.q, win: e.win, week: e.week, title: e.title })) };
}
module.exports = { run, list, DIMS, METRICS, dayKey, ctxBucket, localWeek, H, DAY };
