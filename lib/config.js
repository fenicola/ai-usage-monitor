// Valori iniziali, validazione e riparazione della configurazione.
'use strict';
const DEFAULTS = {
  port: 4317, claudeOfficialLimits: false,
  subscriptionClaudeMonthly: 20, subscriptionChatGPTMonthly: 20,
  claudeWeeklyBudgetUSD: null, claude5hBudgetUSD: null,
  weekResetDay: 4, weekResetHour: 14, claudeWeekAnchor: null,
  claudeBillingDay: null, chatgptBillingDay: null,
  cleanupDays: null,
  resetOffers: [], usedResets: [],
  areas: [
    { id: 'study', name: 'Studio', keywords: ['universit', 'esam', 'corso', 'lezion', 'tesi'] },
    { id: 'work', name: 'Lavoro', keywords: ['work', 'lavoro', 'client'] },
    { id: 'personal', name: 'Progetti personali', keywords: [] }
  ],
  defaultArea: 'personal', projectAreas: {}, projectNames: {},
  thresholds: { warn: 60, serious: 85 },
  alerts: [
    { id: 'w50', name: 'Claude settimana oltre il 50%', metric: 'claudeWeek', op: '>=', value: 50, level: 'info', enabled: true },
    { id: 'w75', name: 'Claude settimana oltre il 75%', metric: 'claudeWeek', op: '>=', value: 75, level: 'warning', enabled: true },
    { id: 'w90', name: 'Claude settimana oltre il 90%', metric: 'claudeWeek', op: '>=', value: 90, level: 'critical', enabled: true }
  ],
  tips: { heavyCtx: 150000, topShare: 80, cacheHit: 90, thinking: 50, offerUse: 85, unused: 40 },
  modelGuide: [
    { name: 'Opus', use: 'Ragionamento lungo, codice difficile' },
    { name: 'Sonnet', use: 'Lavoro di tutti i giorni' },
    { name: 'Haiku', use: 'Compiti meccanici e routine' }
  ],
  priceRules: [], paths: { claude: null, codex: null },
  views: [], dashboards: [], ui: { layouts: {}, prefs: {} }
};
const METRICS = {
  claudeWeek: { label: 'Claude: settimana usata', unit: '%' }, claudeProj: { label: 'Claude: proiezione a fine settimana', unit: '%' }, claudeLeft: { label: 'Claude: settimana rimasta', unit: '%' }, claudeHours: { label: 'Claude: ore al reset settimanale', unit: 'h' },
  claude5h: { label: 'Claude: sessione 5h', unit: '%' }, gptWeek: { label: 'ChatGPT: settimana usata', unit: '%' }, gpt5h: { label: 'ChatGPT: sessione 5h', unit: '%' },
  todayCost: { label: 'Valore di oggi', unit: '$' }, todayTok: { label: 'Token di oggi', unit: 'tok' }, weekCost: { label: 'Claude: valore della settimana', unit: '$' },
  renewClaude: { label: 'Giorni al rinnovo Claude', unit: 'g' }, renewGpt: { label: 'Giorni al rinnovo ChatGPT', unit: 'g' }, dataAge: { label: 'Ore dall\'ultima rilevazione ufficiale Claude', unit: 'h' }
};
const err = (m) => { throw new Error(m); };
const str = (v, n, what) => (typeof v === 'string' && v.trim() && v.length <= n ? v.trim() : err(`${what}: testo mancante o troppo lungo`));
const num = (v, a, b, what) => (typeof v === 'number' && isFinite(v) && v >= a && v <= b ? v : err(`${what}: numero tra ${a} e ${b}`));
const numOrNull = (v, a, b, what) => (v == null || v === '' ? null : num(v, a, b, what));
const arr = (v, n, what) => (Array.isArray(v) && v.length <= n ? v : err(`${what}: elenco non valido`));
const obj = (v, what) => (v && typeof v === 'object' && !Array.isArray(v) ? v : err(`${what}: formato non valido`));
const ID = /^[\w.-]{1,60}$/;
const id = (v, what) => (typeof v === 'string' && ID.test(v) ? v : err(`${what}: identificativo non valido`));
const bool = (v) => v === true;
const uniq = (list, what) => { if (new Set(list.map((x) => x.id)).size !== list.length) err(`${what}: identificativi ripetuti`); return list; };
const SAFE_KEY = (k) => !['__proto__', 'constructor', 'prototype'].includes(k);
const cleanMap = (v, what, f) => Object.fromEntries(Object.entries(obj(v, what)).filter(([k]) => SAFE_KEY(k)).map(([k, x]) => [k.slice(0, 300), f(x)]));

const WIDGET_TYPES = ['number', 'bars', 'line', 'hbars', 'donut', 'table', 'matrix', 'treemap', 'calendar', 'scatter'];
const RULES = {
  claudeOfficialLimits: bool,
  subscriptionClaudeMonthly: (v) => num(v, 0, 10000, 'Costo Claude'), subscriptionChatGPTMonthly: (v) => num(v, 0, 10000, 'Costo ChatGPT'),
  claudeWeeklyBudgetUSD: (v) => numOrNull(v, 0.01, 1e6, 'Budget settimanale'), claude5hBudgetUSD: (v) => numOrNull(v, 0.01, 1e6, 'Budget di sessione'),
  weekResetDay: (v) => num(v, 0, 6, 'Giorno di reset'), weekResetHour: (v) => num(v, 0, 23, 'Ora di reset'),
  claudeBillingDay: (v) => numOrNull(v, 1, 31, 'Rinnovo Claude'), chatgptBillingDay: (v) => numOrNull(v, 1, 31, 'Rinnovo ChatGPT'),
  cleanupDays: (v) => numOrNull(v, 1, 100000, 'Giorni di conservazione'),
  resetOffers: (v) => arr(v, 50, 'Reset').map((o) => ({ name: str(o.name, 100, 'Reset'), expires: isNaN(Date.parse(o.expires)) ? err('Reset: scadenza non valida') : new Date(o.expires).toISOString(), ...(o.note ? { note: String(o.note).slice(0, 500) } : {}) })),
  usedResets: (v) => arr(v, 100, 'Reset usati').map((o) => ({ name: str(o.name, 100, 'Reset'), at: typeof o.at !== 'string' || isNaN(Date.parse(o.at)) ? err('Reset usato: data non valida') : Date.parse(o.at) > Date.now() + 6e4 ? err('Reset usato: data nel futuro') : new Date(o.at).toISOString() })).sort((a, b) => (a.at < b.at ? -1 : 1)),
  areas: (v) => { if (!arr(v, 40, 'Aree').length) err('Serve almeno un\'area'); return uniq(v.map((a) => ({ id: id(a.id, 'Area'), name: str(a.name, 60, 'Area'), keywords: arr(a.keywords || [], 100, 'Parole chiave').map((k) => str(k, 80, 'Parola chiave')) })), 'Aree'); },
  defaultArea: (v) => id(v, 'Area predefinita'),
  projectAreas: (v) => cleanMap(v, 'Assegnazioni', (x) => id(x, 'Area')),
  projectNames: (v) => cleanMap(v, 'Nomi dei progetti', (x) => str(x, 100, 'Nome')),
  thresholds: (v) => { const t = { warn: num(obj(v, 'Soglie').warn, 1, 99, 'Prima soglia'), serious: num(v.serious, 2, 100, 'Seconda soglia') }; if (t.warn >= t.serious) err('La prima soglia deve essere più bassa della seconda'); return t; },
  alerts: (v) => uniq(arr(v, 100, 'Avvisi').map((a) => ({ id: id(a.id, 'Avviso'), name: str(a.name, 120, 'Avviso'), metric: Object.hasOwn(METRICS, a.metric) ? a.metric : err('Avviso: misura sconosciuta'), op: ['>=', '<='].includes(a.op) ? a.op : err('Avviso: confronto non valido'), value: num(a.value, -1e12, 1e12, 'Soglia'),
    ...(a.metric2 ? { metric2: Object.hasOwn(METRICS, a.metric2) ? a.metric2 : err('Avviso: misura sconosciuta'), op2: ['>=', '<='].includes(a.op2) ? a.op2 : err('Avviso: confronto non valido'), value2: num(a.value2, -1e12, 1e12, 'Soglia') } : {}),
    level: ['info', 'good', 'warning', 'critical'].includes(a.level) ? a.level : 'info', enabled: bool(a.enabled) })), 'Avvisi'),
  tips: (v) => { const t = obj(v, 'Consigli'); return { heavyCtx: num(t.heavyCtx, 1000, 1e7, 'Contesto pesante'), topShare: num(t.topShare, 1, 100, 'Quota modelli pesanti'), cacheHit: num(t.cacheHit, 1, 100, 'Cache'), thinking: num(t.thinking, 1, 100, 'Ragionamento'), offerUse: num(t.offerUse, 1, 100, 'Uso del reset'), unused: num(t.unused, 1, 100, 'Inutilizzato') }; },
  modelGuide: (v) => arr(v, 30, 'Guida').map((g) => ({ name: str(g.name, 60, 'Guida'), use: str(g.use, 200, 'Guida') })),
  priceRules: (v) => arr(v, 200, 'Prezzi').map((r) => ({ provider: ['claude', 'openai'].includes(r.provider) ? r.provider : err('Prezzo: fornitore non valido'), match: str(r.match, 80, 'Modello').toLowerCase(), from: !r.from ? '' : /^\d{4}-\d{2}-\d{2}$/.test(r.from) && !isNaN(Date.parse(r.from)) ? r.from : err('Prezzo: data non valida'), in: num(r.in, 0, 10000, 'Prezzo input'), out: num(r.out, 0, 10000, 'Prezzo output'), r: num(r.r, 0, 10000, 'Prezzo cache'), w5: numOrNull(r.w5, 0, 10000, 'Scrittura cache'), w1: numOrNull(r.w1, 0, 10000, 'Scrittura cache 1h') })),
  paths: (v) => { const p = obj(v, 'Percorsi'); const f = (x) => (!x ? null : typeof x === 'string' && require('path').isAbsolute(x) ? x : err('Percorso: deve essere assoluto')); return { claude: f(p.claude), codex: f(p.codex) }; },
  views: (v) => uniq(arr(v, 100, 'Viste').map((x) => ({ id: id(x.id, 'Vista'), name: str(x.name, 60, 'Vista'), hash: typeof x.hash === 'string' && x.hash.startsWith('#/') && x.hash.length < 1500 ? x.hash : err('Vista: indirizzo non valido') })), 'Viste'),
  dashboards: (v) => uniq(arr(v, 50, 'Dashboard').map((d) => ({ id: id(d.id, 'Dashboard'), name: str(d.name, 60, 'Dashboard'), widgets: uniq(arr(d.widgets || [], 60, 'Grafici').map(widget), 'Grafici') })), 'Dashboard'),
  ui: (v) => { const u = obj(v, 'Preferenze'); const s = JSON.stringify(u); if (s.length > 200000) err('Preferenze troppo grandi'); return { layouts: cleanMap(u.layouts || {}, 'Disposizione', (x) => obj(x, 'Disposizione')), prefs: cleanMap(u.prefs || {}, 'Preferenze', (x) => x) }; }
};
function widget(w) {
  const { DIMS, METRICS: QM } = require('./query');
  const dim = (d, opt) => (!d && opt ? null : d === 'time' || Object.hasOwn(DIMS, d) ? d : err('Grafico: raggruppamento sconosciuto'));
  return { id: id(w.id, 'Grafico'), title: str(w.title, 80, 'Titolo'), type: WIDGET_TYPES.includes(w.type) ? w.type : err('Grafico: tipo sconosciuto'), metric: QM.includes(w.metric) ? w.metric : err('Grafico: misura sconosciuta'),
    by: dim(w.by, true), by2: dim(w.by2, true), period: typeof w.period === 'string' && /^[\w:.-]{1,40}$/.test(w.period) ? w.period : 'global', filters: cleanMap(w.filters || {}, 'Filtri', (x) => arr([].concat(x), 50, 'Filtri').map(String)), span: [3, 4, 6, 8, 12].includes(w.span) ? w.span : 6, limit: num(w.limit == null ? 12 : w.limit, 1, 100, 'Numero di voci') };
}
// valida solo le chiavi presenti; lancia un errore leggibile
function validate(patch) {
  const out = {};
  for (const k of Object.keys(obj(patch, 'Configurazione'))) if (Object.hasOwn(RULES, k)) out[k] = RULES[k](patch[k]);
  return out;
}
// coerenza tra i campi: niente progetti assegnati ad aree che non esistono più
function reconcile(c) {
  const ids = new Set(c.areas.map((a) => a.id));
  if (!ids.has(c.defaultArea)) c.defaultArea = c.areas[c.areas.length - 1].id;
  for (const [p, a] of Object.entries(c.projectAreas)) if (!ids.has(a)) delete c.projectAreas[p];
  return c;
}
// all'avvio: i campi non validi tornano al valore iniziale, gli altri restano
function load(raw) {
  const c = { ...structuredClone(DEFAULTS) }, repaired = [];
  for (const [k, v] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!SAFE_KEY(k)) continue;
    if (!Object.hasOwn(RULES, k)) { c[k] = v; continue; }
    try { c[k] = RULES[k](v); } catch (e) { repaired.push(`${k} (${e.message})`); }
  }
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) c.port = DEFAULTS.port;
  if (c.claudeWeekAnchor != null && typeof c.claudeWeekAnchor !== 'number') c.claudeWeekAnchor = null;
  return { config: reconcile(c), repaired };
}
function validateRoutines(list) {
  const cron = require('./cron');
  return uniq(arr(list, 100, 'Routine').map((r) => {
    const o = { id: id(r.id, 'Routine'), name: str(r.name, 80, 'Routine'), model: String(r.model || '').slice(0, 80), enabled: bool(r.enabled), purpose: String(r.purpose || '').slice(0, 200), opensWindow: bool(r.opensWindow) };
    if (r.lastFiredAt && !isNaN(Date.parse(r.lastFiredAt))) o.lastFiredAt = r.lastFiredAt;
    if (r.local) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.local.time || '')) err('Routine: orario non valido');
      const days = [...new Set(arr(r.local.days, 7, 'Giorni'))].map((d) => num(d, 0, 6, 'Giorno'));
      if (!days.length) err('Routine: scegli almeno un giorno');
      o.local = { time: r.local.time, days: days.sort() };
    } else { cron.parse(r.cron); o.cron = String(r.cron).trim(); }
    return o;
  }), 'Routine');
}
module.exports = { DEFAULTS, METRICS, WIDGET_TYPES, KEYS: Object.keys(RULES), validate, reconcile, load, validateRoutines };
