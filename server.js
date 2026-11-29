#!/usr/bin/env node
// AI Usage Dashboard: server locale, zero dipendenze.
// Legge solo file sul tuo computer (~/.claude, ~/.codex, app Claude desktop) e ascolta solo su 127.0.0.1.
// Nessun dato esce dal computer. L'unica chiamata di rete è opzionale (spenta di default):
// legge le percentuali ufficiali da api.anthropic.com con il token che Claude Code ha già salvato.

'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const http = require('http');
const os = require('os');
const { execFile } = require('child_process');

const HOME = os.homedir();
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');

// I dati personali vivono FUORI dal repository: ../dati-personali se esiste, altrimenti ./data (ignorata da git).
const SIBLING_DATA = path.join(ROOT, '..', 'dati-personali');
const DATA = process.env.AIUD_DATA || (fs.existsSync(SIBLING_DATA) ? SIBLING_DATA : path.join(ROOT, 'data'));
const IMPORTS = path.join(DATA, 'imports');
const CACHE_FILE = path.join(DATA, 'cache.json');
const CONFIG_FILE = path.join(DATA, 'config.json');
const LIMITS_HISTORY = path.join(DATA, 'claude-limits-history.jsonl');
const ROUTINES_FILE = path.join(DATA, 'routines.json');

const CLAUDE_DIR = path.join(HOME, '.claude', 'projects');
const CLAUDE_STATS = path.join(HOME, '.claude', 'stats-cache.json');
const CLAUDE_JSON = path.join(HOME, '.claude.json');
const DESKTOP_PLAN_HISTORY = path.join(HOME, 'Library', 'Application Support', 'Claude', 'plan-usage-history.json');
const CODEX_DIR = path.join(HOME, '.codex', 'sessions');
const CODEX_AUTH = path.join(HOME, '.codex', 'auth.json');

const CACHE_VERSION = 4;
const CLEANUP_DAYS = 30; // Claude Code cancella le trascrizioni più vecchie di ~30 giorni (cleanupPeriodDays)

fs.mkdirSync(IMPORTS, { recursive: true });

// ---------------------------------------------------------------- config
const DEFAULT_CONFIG = {
  port: 4317,
  claudeOfficialLimits: false,
  subscriptionClaudeMonthly: 20,
  subscriptionChatGPTMonthly: 20,
  claudeWeeklyBudgetUSD: null,
  claude5hBudgetUSD: null,
  weekResetDay: 4,      // fallback se non c'è un reset ufficiale osservato: 0=dom ... 6=sab
  weekResetHour: 14,
  claudeWeekAnchor: null,
  claudeBillingDay: null,   // giorno del mese; null = ricavato da Claude Code
  chatgptBillingDay: null,  // null = ricavato da Codex
  resetOffers: [],          // [{ name, expires: ISO, note }]
  areas: [
    { id: 'study', name: 'Studio', keywords: ['universit', 'esam', 'corso', 'lezion', 'tesi'] },
    { id: 'work', name: 'Lavoro', keywords: ['work', 'lavoro', 'client'] },
    { id: 'personal', name: 'Progetti personali', keywords: [] }
  ],
  defaultArea: 'personal',
  projectAreas: {}
};

function loadJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
let config = Object.assign({}, DEFAULT_CONFIG, loadJSON(CONFIG_FILE, {}));
if (!config.calib) config.calib = {};
function saveConfig() { fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2)); }
if (!fs.existsSync(CONFIG_FILE)) saveConfig();

let pricing = loadJSON(path.join(ROOT, 'pricing.json'), { claude: {}, openai: {} });

// ---------------------------------------------------------------- helpers
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const dayStart = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const MIN = 60e3, H = 3600e3, DAY = 24 * H, WEEK = 7 * DAY;
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);

function projectFromDirName(dir) {
  let s = dir.replace(/^-Users-[^-]+/, '').replace(/^-/, '');
  s = s.replace(/^Desktop-?/, '');
  if (!s) return dir.includes('Desktop') ? 'Desktop' : 'Home';
  return s.replace(/-+/g, ' ').trim();
}
function projectFromCwd(cwd) {
  if (!cwd) return 'Sconosciuto';
  cwd = cwd.replace(/^file:\/\//, '');
  const m = cwd.match(/claude-\d+\/(-Users-[^/]+)/);
  if (m) return projectFromDirName(m[1]);
  const rel = path.relative(path.join(HOME, 'Desktop'), cwd);
  if (rel && !rel.startsWith('..')) return rel.split(path.sep)[0];
  if (cwd === HOME) return 'Home';
  if (cwd === path.join(HOME, 'Desktop')) return 'Desktop';
  return path.basename(cwd) || 'Sconosciuto';
}
function areaOf(project) {
  if (config.projectAreas && config.projectAreas[project]) return config.projectAreas[project];
  const p = String(project || '').toLowerCase().replace(/\s+/g, '-');
  const pSpace = p.replace(/-/g, ' ');
  for (const a of config.areas) {
    for (const k of a.keywords || []) {
      const kk = String(k).toLowerCase().trim();
      if (!kk) continue;
      if (p.includes(kk) || pSpace.includes(kk.replace(/-/g, ' '))) return a.id;
    }
  }
  return config.defaultArea;
}

function priceKey(model) {
  const m = String(model || '').toLowerCase().replace(/-\d{8}$/, '').replace(/\[.*\]$/, '');
  let best = null;
  for (const k of Object.keys(pricing.claude || {})) if (m.startsWith(k) && (!best || k.length > best.length)) best = k;
  return best;
}
function priceEntry(model) { const k = priceKey(model); return k ? pricing.claude[k] : null; }
function claudeCost(r) {
  const p = priceEntry(r.m);
  if (!p) return 0;
  let tier = p;
  if (p.long && (r.i + r.c5 + r.c1 + r.r) > p.long.threshold) tier = p.long;
  let c = (r.i * tier.in + r.c5 * tier.w5 + r.c1 * tier.w1 + r.r * tier.r + r.o * tier.out) / 1e6;
  if (r.sp === 'fast' && p.fast) c *= p.fast;
  if (r.geo === 'us') c *= (pricing.usGeoMultiplier || 1.1);
  c += (r.ws || 0) * (pricing.webSearchPer1000 || 10) / 1000;
  return c;
}
function openaiCost(e) {
  const p = (pricing.openai || {})[e.m];
  if (!p) return 0;
  return (e.i * (p.in || 0) + e.r * (p.cached || 0) + e.o * (p.out || 0)) / 1e6;
}
function prettyModel(m) {
  const s = String(m || '').replace(/^claude-/, '').replace(/-\d{8}$/, '');
  const mm = s.match(/^([a-z]+)-(\d+)(?:-(\d+))?/);
  if (!mm) return m;
  return mm[1][0].toUpperCase() + mm[1].slice(1) + ' ' + mm[2] + (mm[3] ? '.' + mm[3] : '');
}

async function walk(dir, out = []) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.name.endsWith('.jsonl')) out.push(p);
  }
  return out;
}

async function readNew(file, st, onLine) {
  let stat;
  try { stat = await fsp.stat(file); } catch { return false; }
  if (st.size === stat.size && st.mtime === stat.mtimeMs) return false;
  if (stat.size < st.offset) { st.offset = 0; st.partial = ''; st.reset = true; }
  const fh = await fsp.open(file, 'r');
  try {
    const CHUNK = 8 * 1024 * 1024;
    let pos = st.offset;
    let carry = st.partial || '';
    while (pos < stat.size) {
      const len = Math.min(CHUNK, stat.size - pos);
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, pos);
      if (!bytesRead) break;
      pos += bytesRead;
      const lines = (carry + buf.toString('utf8', 0, bytesRead)).split('\n');
      carry = lines.pop();
      for (const l of lines) if (l) onLine(l);
    }
    st.offset = pos; st.partial = carry; st.size = stat.size; st.mtime = stat.mtimeMs;
  } finally { await fh.close(); }
  return true;
}

// ---------------------------------------------------------------- stato (cache incrementale)
let state = loadJSON(CACHE_FILE, null);
if (!state || state.v !== CACHE_VERSION) {
  const old = state && state.claude ? state : null;
  state = { v: CACHE_VERSION, claudeFiles: {}, codexFiles: {}, claude: {}, codex: [], codexLimits: [] };
  // conserva le risposte già archiviate (anche quelle i cui file Claude Code ha poi cancellato)
  if (old) state.claude = old.claude;
}

function parseClaudeLine(line, project) {
  if (!line.includes('"usage"')) return;
  let d; try { d = JSON.parse(line); } catch { return; }
  if (d.type !== 'assistant' || !d.message || !d.message.usage || d.isApiErrorMessage) return;
  const msg = d.message, u = msg.usage;
  const model = msg.model || 'sconosciuto';
  if (model === '<synthetic>') return;
  const key = (msg.id || d.uuid) + ':' + (d.requestId || '');
  const cc = u.cache_creation || {};
  const cTot = u.cache_creation_input_tokens || 0;
  const c1 = cc.ephemeral_1h_input_tokens || 0;
  const c5 = cc.ephemeral_5m_input_tokens != null ? cc.ephemeral_5m_input_tokens : Math.max(0, cTot - c1);
  const t = Date.parse(d.timestamp);
  if (!t) return;
  state.claude[key] = {
    t, m: model,
    i: u.input_tokens || 0, o: u.output_tokens || 0, c5, c1, r: u.cache_read_input_tokens || 0,
    th: (u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0,
    ws: (u.server_tool_use && u.server_tool_use.web_search_requests) || 0,
    sp: u.speed === 'fast' ? 'fast' : undefined,
    geo: u.inference_geo === 'us' ? 'us' : undefined,
    p: d.cwd ? projectFromCwd(d.cwd) : project,
    s: d.sessionId,
    sub: d.isSidechain ? 1 : undefined
  };
}

function parseCodexLine(line, st, file) {
  if (!(line.includes('token_count') || line.includes('turn_context') || line.includes('session_meta'))) return;
  let d; try { d = JSON.parse(line); } catch { return; }
  const p = d.payload || {};
  if (d.type === 'session_meta') { st.cwd = p.cwd; st.session = p.id || p.session_id; return; }
  if (d.type === 'turn_context') { if (p.model) st.model = p.model; if (p.cwd) st.cwd = p.cwd; return; }
  if (d.type !== 'event_msg' || p.type !== 'token_count') return;
  const t = Date.parse(d.timestamp);
  const info = p.info;
  if (info && info.total_token_usage) {
    const tot = info.total_token_usage;
    const prev = st.last || {};
    const di = (tot.input_tokens || 0) - (prev.input_tokens || 0);
    const dr = (tot.cached_input_tokens || 0) - (prev.cached_input_tokens || 0);
    const dout = (tot.output_tokens || 0) - (prev.output_tokens || 0);
    const drs = (tot.reasoning_output_tokens || 0) - (prev.reasoning_output_tokens || 0);
    if (di > 0 || dout > 0) {
      state.codex.push({
        t, m: st.model || 'sconosciuto',
        i: Math.max(0, di - Math.max(0, dr)), r: Math.max(0, dr), o: Math.max(0, dout), rs: Math.max(0, drs),
        ctx: info.last_token_usage ? info.last_token_usage.input_tokens : 0, win: info.model_context_window || 0,
        p: projectFromCwd(st.cwd), s: st.session || path.basename(file), f: file
      });
    }
    st.last = tot;
  }
  const rl = p.rate_limits;
  if (rl && (rl.primary || rl.secondary)) {
    const snap = {
      t,
      pu: rl.primary ? rl.primary.used_percent : null, pw: rl.primary ? rl.primary.window_minutes : null, pr: rl.primary ? rl.primary.resets_at : null,
      su: rl.secondary ? rl.secondary.used_percent : null, sw: rl.secondary ? rl.secondary.window_minutes : null, sr: rl.secondary ? rl.secondary.resets_at : null,
      plan: rl.plan_type || null, reached: rl.rate_limit_reached_type || null, credits: rl.credits ? rl.credits.balance : null
    };
    const last = state.codexLimits[state.codexLimits.length - 1];
    if (!last || last.pu !== snap.pu || last.su !== snap.su || last.pr !== snap.pr || last.sr !== snap.sr) state.codexLimits.push(snap);
  }
}

let scanning = false, scanAgain = false;
async function scan() {
  if (scanning) { scanAgain = true; return false; }
  scanning = true;
  let changed = false;
  try {
    for (const f of await walk(CLAUDE_DIR)) {
      const rel = path.relative(CLAUDE_DIR, f);
      const top = rel.split(path.sep)[0];
      const project = top.endsWith('.jsonl') ? 'Sconosciuto' : projectFromDirName(top);
      const st = state.claudeFiles[rel] || (state.claudeFiles[rel] = { offset: 0, size: -1, mtime: 0, partial: '' });
      if (await readNew(f, st, (l) => parseClaudeLine(l, project))) changed = true;
    }
    for (const f of await walk(CODEX_DIR)) {
      const rel = path.relative(CODEX_DIR, f);
      const st = state.codexFiles[rel] || (state.codexFiles[rel] = { offset: 0, size: -1, mtime: 0, partial: '' });
      const ok = await readNew(f, st, (l) => parseCodexLine(l, st, rel));
      if (st.reset) {
        state.codex = state.codex.filter((e) => e.f !== rel);
        st.last = null; st.reset = false; st.offset = 0; st.size = -1; st.partial = '';
        await readNew(f, st, (l) => parseCodexLine(l, st, rel));
      }
      if (ok) changed = true;
    }
    if (await readPassiveOfficial()) changed = true;
    if (changed) {
      state.codex.sort((a, b) => a.t - b.t);
      state.codexLimits.sort((a, b) => a.t - b.t);
      saveCacheSoon();
    }
  } catch (e) {
    console.error('Errore scansione:', e.message);
  } finally { scanning = false; }
  if (scanAgain) { scanAgain = false; return (await scan()) || changed; }
  return changed;
}

let saveTimer = null;
function saveCacheSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fsp.writeFile(CACHE_FILE + '.tmp', JSON.stringify(state)).then(() => fsp.rename(CACHE_FILE + '.tmp', CACHE_FILE)).catch(() => {});
  }, 3000);
}

// ---------------------------------------------------------------- limiti ufficiali Claude
// Fonti, tutte locali: (1) cache di Claude Code in ~/.claude.json, (2) storico dell'app desktop,
// (3) il nostro archivio claude-limits-history.jsonl, (4) opzionale: chiamata diretta all'endpoint.
let officialHistory = [];   // [{ t, fh, fhReset, sd, sdReset, src }]
let officialLatest = null;  // ultimo snapshot completo (con reset, breakdown...)
let official = { error: null, fetchedAt: null };
let passiveMtimes = {};
let resetStatus = null;

function loadOwnHistory() {
  try {
    officialHistory = fs.readFileSync(LIMITS_HISTORY, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((s) => s && s.t);
  } catch { officialHistory = []; }
}
loadOwnHistory();

function addOfficial(snap) {
  if (!snap || !snap.t || (snap.fh == null && snap.sd == null)) return false;
  const dup = officialHistory.find((s) => Math.abs(s.t - snap.t) < 60e3);
  if (dup) {
    let upd = false;
    for (const k of ['fhReset', 'sdReset', 'fh', 'sd']) if (dup[k] == null && snap[k] != null) { dup[k] = snap[k]; upd = true; }
    return upd;
  }
  officialHistory.push(snap);
  officialHistory.sort((a, b) => a.t - b.t);
  fs.appendFileSync(LIMITS_HISTORY, JSON.stringify(snap) + '\n');
  return true;
}

function normalizeUtil(u, t, src) {
  const fh = u.five_hour || {}, sd = u.seven_day || {};
  return {
    t, src,
    fh: typeof fh.utilization === 'number' ? fh.utilization : null, fhReset: fh.resets_at ? Date.parse(fh.resets_at) : null,
    sd: typeof sd.utilization === 'number' ? sd.utilization : null, sdReset: sd.resets_at ? Date.parse(sd.resets_at) : null
  };
}

async function readPassiveOfficial() {
  let changed = false;
  const mt = async (f) => { try { return (await fsp.stat(f)).mtimeMs; } catch { return 0; } };
  // (1) ~/.claude.json
  const m1 = await mt(CLAUDE_JSON);
  if (m1 && m1 !== passiveMtimes.cj) {
    passiveMtimes.cj = m1;
    const cj = loadJSON(CLAUDE_JSON, null);
    if (cj) {
      const cu = cj.cachedUsageUtilization;
      if (cu && cu.utilization && cu.fetchedAtMs) {
        const snap = normalizeUtil(cu.utilization, cu.fetchedAtMs, 'claude-code');
        if (addOfficial(snap)) changed = true;
        if (!officialLatest || officialLatest.t <= cu.fetchedAtMs) {
          const u = cu.utilization;
          const scoped = {};
          for (const k of ['seven_day_opus', 'seven_day_sonnet', 'seven_day_oauth_apps', 'seven_day_cowork']) {
            if (u[k] && typeof u[k].utilization === 'number') scoped[k] = { utilization: u[k].utilization, resets_at: u[k].resets_at ? Date.parse(u[k].resets_at) : null };
          }
          officialLatest = {
            ...snap, scoped,
            breakdown: u.seven_day_breakdown ? (u.seven_day_breakdown.rows || []).map((r) => ({ key: r.key, name: r.display_name, pct: r.percent, ofLimit: r.percent_of_limit })) : null,
            extraUsage: u.extra_usage ? { enabled: !!u.extra_usage.is_enabled } : null
          };
          changed = true;
        }
      }
      const rs = cj.unusedLimitResetStatusCache;
      resetStatus = rs ? { holds: !!rs.holdsUnusedReset, checkedAt: rs.checkedAt } : null;
      const acc = cj.oauthAccount || {};
      account.claude = {
        plan: ({ claude_pro: 'Pro', claude_max: 'Max', claude_max_5x: 'Max 5x', claude_max_20x: 'Max 20x', claude_team: 'Team', claude_enterprise: 'Enterprise' })[acc.organizationType] || acc.organizationType || null,
        billingType: acc.billingType || null,
        subscriptionCreatedAt: acc.subscriptionCreatedAt ? Date.parse(acc.subscriptionCreatedAt) : null,
        extraUsage: !!acc.hasExtraUsageEnabled
      };
      // peso dei modelli sui limiti (crediti per milione di token, dal feature flag di Claude Code)
      const ff = (cj.cachedGrowthBookFeatures || cj.cachedFeatureFlags || {}).tengu_amber_tally;
      if (ff) account.claudeCredits = { perMTok: ff.creditsPerMillionTokens || null, fiveHour: ff.fiveHourCredits || null };
    }
  }
  // (2) storico app desktop (macOS)
  const m2 = await mt(DESKTOP_PLAN_HISTORY);
  if (m2 && m2 !== passiveMtimes.dh) {
    passiveMtimes.dh = m2;
    const dh = loadJSON(DESKTOP_PLAN_HISTORY, null);
    for (const s of (dh && dh.samples) || []) {
      if (s.u && addOfficial({ t: s.t, src: 'desktop', fh: s.u.fh ?? null, sd: s.u.sd ?? null, fhReset: null, sdReset: null })) changed = true;
    }
  }
  // (3) piano ChatGPT dal token di Codex (si leggono solo i campi del piano, nient'altro)
  const m3 = await mt(CODEX_AUTH);
  if (m3 && m3 !== passiveMtimes.ca) {
    passiveMtimes.ca = m3;
    try {
      const a = loadJSON(CODEX_AUTH, {});
      let jwt = (a.tokens || {}).id_token || '';
      if (typeof jwt === 'object') jwt = jwt.raw_jwt || '';
      const claims = JSON.parse(Buffer.from(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
      const au = claims['https://api.openai.com/auth'] || {};
      account.chatgpt = {
        plan: au.chatgpt_plan_type || null,
        subscriptionStart: au.chatgpt_subscription_active_start ? Date.parse(au.chatgpt_subscription_active_start) : null,
        activeUntil: au.chatgpt_subscription_active_until ? Date.parse(au.chatgpt_subscription_active_until) : null,
        lastChecked: au.chatgpt_subscription_last_checked ? Date.parse(au.chatgpt_subscription_last_checked) : null
      };
    } catch { /* Codex non configurato */ }
  }
  // ancora della settimana: l'ultimo reset ufficiale osservato
  const withReset = officialHistory.filter((s) => s.sdReset).pop();
  if (withReset && config.claudeWeekAnchor !== withReset.sdReset) { config.claudeWeekAnchor = withReset.sdReset; saveConfig(); }
  return changed;
}
const account = { claude: null, chatgpt: null, claudeCredits: null };

function readKeychainToken() {
  return new Promise((resolve, reject) => {
    execFile('security', ['find-generic-password', '-s', 'Claude Code-credentials', '-w'], { timeout: 15000 }, (err, stdout) => {
      if (err) return reject(new Error('Impossibile leggere le credenziali di Claude Code dal Portachiavi'));
      try { const j = JSON.parse(stdout.trim()); const o = j.claudeAiOauth || j; resolve({ token: o.accessToken, expiresAt: o.expiresAt }); }
      catch { reject(new Error('Formato credenziali inatteso')); }
    });
  });
}
let lastOfficialFetch = 0;
async function fetchOfficial(force) {
  if (!config.claudeOfficialLimits) return false;
  if (!force && Date.now() - lastOfficialFetch < 110e3) return false;
  lastOfficialFetch = Date.now();
  try {
    const { token, expiresAt } = await readKeychainToken();
    if (!token) throw new Error('Token non trovato: fai login in Claude Code');
    if (expiresAt && expiresAt < Date.now()) throw new Error('Token scaduto: apri Claude Code una volta per rinnovarlo');
    const res = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'Content-Type': 'application/json', 'User-Agent': 'ai-usage-dashboard' }
    });
    if (!res.ok) throw new Error(`Risposta ${res.status} da Anthropic`);
    const u = await res.json();
    const snap = normalizeUtil(u, Date.now(), 'live');
    addOfficial(snap);
    officialLatest = Object.assign({}, officialLatest || {}, snap);
    official = { error: null, fetchedAt: Date.now() };
    return true;
  } catch (e) {
    official = { error: e.message, fetchedAt: Date.now() };
    return true;
  }
}

// ---------------------------------------------------------------- routine cloud
function cronField(spec, min, max) {
  const out = new Set();
  for (const part of String(spec).split(',')) {
    const [range, stepS] = part.split('/');
    const step = stepS ? Number(stepS) : 1;
    let a = min, b = max;
    if (range !== '*') { const [x, y] = range.split('-').map(Number); a = x; b = y != null && !isNaN(y) ? y : (stepS ? max : x); }
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}
function cronNext(expr, from, count) {
  const [mi, ho, dom, mon, dow] = expr.trim().split(/\s+/);
  const M = cronField(mi, 0, 59), Hh = cronField(ho, 0, 23), D = cronField(dom, 1, 31), Mo = cronField(mon, 1, 12), W = cronField(dow, 0, 6);
  const res = [];
  let t = Math.ceil(from / MIN) * MIN;
  const limit = from + 9 * DAY;
  while (t < limit && res.length < count) {
    const d = new Date(t); // cron delle routine è in UTC
    if (M.has(d.getUTCMinutes()) && Hh.has(d.getUTCHours()) && D.has(d.getUTCDate()) && Mo.has(d.getUTCMonth() + 1) && W.has(d.getUTCDay())) res.push(t);
    t += MIN;
  }
  return res;
}
function routinesInfo(now) {
  const f = loadJSON(ROUTINES_FILE, null);
  if (!f || !Array.isArray(f.routines)) return null;
  const list = f.routines.map((r) => {
    const next = r.enabled ? cronNext(r.cron, now, 1)[0] || null : null;
    const today = cronNext(r.cron, dayStart(dayKey(now)), 3).filter((t) => t < dayStart(dayKey(now)) + DAY);
    return { name: r.name, cron: r.cron, model: prettyModel(r.model), enabled: !!r.enabled, purpose: r.purpose || '', next, today, lastFiredAt: r.lastFiredAt ? Date.parse(r.lastFiredAt) : null };
  });
  const opener = list.filter((r) => r.enabled && /5 ore|finestr|window/i.test(r.purpose));
  // finestre da 5 ore previste oggi (dalle routine)
  const windows = [];
  for (const r of opener) for (const t of r.today) windows.push({ start: t, end: t + 5 * H, by: r.name });
  windows.sort((a, b) => a.start - b.start);
  return { updatedAt: f.updatedAt ? Date.parse(f.updatedAt) : null, list, windows };
}

// ---------------------------------------------------------------- import export web
const estTokens = (chars) => Math.round(chars / 4);
function summarizeConversations(source, convs) {
  const days = {}, models = {}, areas = {};
  let conversations = 0, userMsgs = 0, aiMsgs = 0, textTok = 0, ctxTok = 0, first = null, last = null;
  const longest = [];
  for (const c of convs) {
    const msgs = c.msgs.filter((m) => m.t && m.text != null).sort((a, b) => a.t - b.t);
    if (!msgs.length) continue;
    conversations++;
    const area = areaOf(c.title || '');
    let ctx = 0, convCtx = 0;
    for (const m of msgs) {
      const tok = estTokens(m.text.length);
      const dk = dayKey(m.t);
      const day = days[dk] || (days[dk] = { d: dk, user: 0, ai: 0, text: 0, ctx: 0, convs: 0, hours: Array(24).fill(0) });
      day.hours[new Date(m.t).getHours()]++;
      if (m.role === 'user') { userMsgs++; day.user++; } else { aiMsgs++; day.ai++; if (m.model) models[m.model] = (models[m.model] || 0) + 1; }
      const consumed = m.role === 'user' ? 0 : ctx + tok; // ogni risposta rilegge tutta la conversazione
      ctx += tok; textTok += tok; day.text += tok; ctxTok += consumed; day.ctx += consumed; convCtx += consumed;
      areas[area] = (areas[area] || 0) + consumed;
      if (!first || m.t < first) first = m.t;
      if (!last || m.t > last) last = m.t;
    }
    days[dayKey(msgs[0].t)].convs++;
    longest.push({ title: c.title || '(senza titolo)', msgs: msgs.length, ctx: convCtx, t: msgs[msgs.length - 1].t, area });
  }
  longest.sort((a, b) => b.ctx - a.ctx);
  return {
    source, importedAt: Date.now(), conversations, userMsgs, aiMsgs, textTok, ctxTok, first, last,
    daily: Object.values(days).sort((a, b) => a.d.localeCompare(b.d)),
    models: Object.entries(models).map(([m, n]) => ({ m, n })).sort((a, b) => b.n - a.n),
    areas, longest: longest.slice(0, 15)
  };
}
function parseExport(json) {
  if (!Array.isArray(json)) throw new Error('conversations.json non riconosciuto');
  const sample = json.find((x) => x && typeof x === 'object') || {};
  if (sample.mapping) {
    return {
      source: 'chatgpt',
      convs: json.map((c) => {
        const msgs = [], map = c.mapping || {}, chain = [], seen = new Set();
        let node = c.current_node && map[c.current_node];
        while (node && !seen.has(node.id)) { seen.add(node.id); chain.push(node); node = node.parent && map[node.parent]; }
        for (const n of (chain.length ? chain.reverse() : Object.values(map))) {
          const m = n.message;
          if (!m || !m.author || !m.content) continue;
          const role = m.author.role;
          if (role !== 'user' && role !== 'assistant') continue;
          const text = (m.content.parts || []).map((p) => (typeof p === 'string' ? p : (p && p.text) || '')).join('\n') || m.content.text || '';
          msgs.push({ role, text, t: (m.create_time || c.create_time || 0) * 1000, model: m.metadata && m.metadata.model_slug });
        }
        return { title: c.title, msgs };
      })
    };
  }
  if (sample.chat_messages) {
    return {
      source: 'claude',
      convs: json.map((c) => ({
        title: c.name,
        msgs: (c.chat_messages || []).map((m) => {
          let text = m.text || '';
          if (!text && Array.isArray(m.content)) text = m.content.map((x) => x.text || x.thinking || '').join('\n');
          return { role: m.sender === 'human' ? 'user' : 'assistant', text, t: Date.parse(m.created_at) };
        })
      }))
    };
  }
  throw new Error('Formato non riconosciuto: serve il conversations.json di ChatGPT o di Claude.ai');
}
let imports = {};
function loadImports() {
  imports = {};
  for (const src of ['chatgpt', 'claude']) { const s = loadJSON(path.join(IMPORTS, `${src}-summary.json`), null); if (s) imports[src] = s; }
}
loadImports();
function unzipConversations(zipFile) {
  return new Promise((resolve, reject) => {
    execFile('unzip', ['-p', zipFile, 'conversations.json'], { maxBuffer: 2 * 1024 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(new Error('Nello zip non trovo conversations.json'));
      resolve(stdout);
    });
  });
}
async function processImport(file) {
  const raw = file.endsWith('.zip') ? await unzipConversations(file) : await fsp.readFile(file, 'utf8');
  const parsed = parseExport(JSON.parse(raw));
  const summary = summarizeConversations(parsed.source, parsed.convs);
  await fsp.writeFile(path.join(IMPORTS, `${parsed.source}-summary.json`), JSON.stringify(summary));
  loadImports();
  return summary;
}

// ---------------------------------------------------------------- aggregazione
let claudeCache = { n: -1, list: [] };
function claudeRecords() {
  const keys = Object.keys(state.claude);
  if (claudeCache.n === keys.length) return claudeCache.list;
  const list = keys.map((k) => state.claude[k]);
  for (const r of list) { r.cost = claudeCost(r); r.tok = r.i + r.o + r.c5 + r.c1 + r.r; }
  list.sort((a, b) => a.t - b.t);
  claudeCache = { n: keys.length, list };
  return list;
}
function weekBoundsAt(t) {
  let end = config.claudeWeekAnchor;
  if (!end) {
    const d = new Date(t);
    d.setHours(config.weekResetHour ?? 14, 0, 0, 0);
    d.setDate(d.getDate() + ((config.weekResetDay ?? 4) - d.getDay() + 7) % 7);
    end = d.getTime();
  }
  while (end - WEEK > t) end -= WEEK;
  while (end <= t) end += WEEK;
  return { start: end - WEEK, end };
}
function blocks(recs) {
  const out = [];
  let cur = null;
  for (const r of recs) {
    if (!cur || r.t >= cur.end) {
      const s = new Date(r.t); s.setMinutes(0, 0, 0);
      cur = { start: s.getTime(), end: s.getTime() + 5 * H, tok: 0, cost: 0, n: 0, first: r.t, last: r.t };
      out.push(cur);
    }
    cur.tok += r.tok; cur.cost += r.cost; cur.n++; cur.last = r.t;
  }
  return out;
}
function costBetween(recs, a, b) {
  let c = 0;
  // ricerca binaria del primo record >= a
  let lo = 0, hi = recs.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (recs[m].t < a) lo = m + 1; else hi = m; }
  for (let k = lo; k < recs.length && recs[k].t <= b; k++) c += recs[k].cost;
  return c;
}
function nextMonthly(day, now) {
  if (!day) return null;
  const d = new Date(now);
  const mk = (y, m) => { const last = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(day, last)).getTime(); };
  let t = mk(d.getFullYear(), d.getMonth());
  if (t <= dayStart(dayKey(now))) t = mk(d.getFullYear(), d.getMonth() + 1);
  const prev = new Date(t); const prevT = mk(prev.getFullYear(), prev.getMonth() - 1);
  return { next: t, prev: prevT, daysLeft: Math.ceil((t - dayStart(dayKey(now))) / DAY), periodDays: Math.round((t - prevT) / DAY) };
}

// versione dell'interfaccia: se cambiano i file in public/, le finestre aperte si ricaricano da sole
function uiVersion() {
  let v = 0;
  try { for (const f of fs.readdirSync(PUBLIC)) v = Math.max(v, fs.statSync(path.join(PUBLIC, f)).mtimeMs); } catch { /* */ }
  return Math.round(v);
}
function build() {
  const now = Date.now();
  const recs = claudeRecords();
  const today = dayKey(now);
  const wk = weekBoundsAt(now);
  const cutoffDay = dayKey(now - CLEANUP_DAYS * DAY);

  // ======== Claude Code: aggregati esatti dai log
  const C = { totals: { tok: 0, cost: 0, n: 0, i: 0, o: 0, cw: 0, r: 0, th: 0 }, daily: {}, hourly: Array(24).fill(0), hourlyCost: Array(24).fill(0), weekday: Array(7).fill(0), models: {}, projects: {}, sessions: {} };
  for (const r of recs) {
    const dk = dayKey(r.t);
    const p = priceEntry(r.m) || { in: 0, w5: 0, w1: 0, r: 0, out: 0 };
    const day = C.daily[dk] || (C.daily[dk] = { d: dk, tok: 0, cost: 0, n: 0, i: 0, o: 0, cw: 0, r: 0, ci: 0, co: 0, ccw: 0, cr: 0, models: {} });
    const raw = (r.i * p.in + r.c5 * p.w5 + r.c1 * p.w1 + r.r * p.r + r.o * p.out) / 1e6;
    const mult = raw > 0 ? r.cost / raw : 1;
    day.tok += r.tok; day.cost += r.cost; day.n++; day.i += r.i; day.o += r.o; day.cw += r.c5 + r.c1; day.r += r.r;
    day.ci += r.i * p.in / 1e6 * mult; day.co += r.o * p.out / 1e6 * mult; day.ccw += (r.c5 * p.w5 + r.c1 * p.w1) / 1e6 * mult; day.cr += r.r * p.r / 1e6 * mult;
    day.models[r.m] = (day.models[r.m] || 0) + r.tok;
    const T = C.totals; T.tok += r.tok; T.cost += r.cost; T.n++; T.i += r.i; T.o += r.o; T.cw += r.c5 + r.c1; T.r += r.r; T.th += r.th;
    const d = new Date(r.t);
    C.hourly[d.getHours()] += r.tok; C.hourlyCost[d.getHours()] += r.cost; C.weekday[d.getDay()] += r.cost;
    const m = C.models[r.m] || (C.models[r.m] = { m: r.m, name: prettyModel(r.m), tok: 0, cost: 0, n: 0, i: 0, o: 0, cw: 0, r: 0, th: 0 });
    m.tok += r.tok; m.cost += r.cost; m.n++; m.i += r.i; m.o += r.o; m.cw += r.c5 + r.c1; m.r += r.r; m.th += r.th;
    const pr = C.projects[r.p] || (C.projects[r.p] = { p: r.p, tok: 0, cost: 0, n: 0, last: 0, first: r.t, sessions: new Set(), cost7: 0, cost30: 0 });
    pr.tok += r.tok; pr.cost += r.cost; pr.n++; pr.last = r.t; pr.sessions.add(r.s);
    if (r.t > now - 7 * DAY) pr.cost7 += r.cost;
    if (r.t > now - 30 * DAY) pr.cost30 += r.cost;
    const s = C.sessions[r.s] || (C.sessions[r.s] = { s: r.s, p: r.p, tok: 0, cost: 0, n: 0, first: r.t, last: r.t, ctxSum: 0, ctxMax: 0, m: r.m });
    const ctx = r.i + r.c5 + r.c1 + r.r;
    s.tok += r.tok; s.cost += r.cost; s.n++; s.last = r.t; s.ctxSum += ctx; s.ctxMax = Math.max(s.ctxMax, ctx);
  }

  // ======== Ricostruzione dello storico (giorni le cui trascrizioni sono state cancellate)
  const sc = loadJSON(CLAUDE_STATS, null);
  const T = C.totals;
  const typeShare = T.tok ? { i: T.i / T.tok, o: T.o / T.tok, cw: T.cw / T.tok, r: T.r / T.tok } : { i: 0, o: 0.005, cw: 0.025, r: 0.97 };
  const costPerTok = (model) => {
    const ex = C.models[model];
    if (ex && ex.tok > 1e6) return ex.cost / ex.tok;
    const p = priceEntry(model);
    if (!p) return T.tok ? T.cost / T.tok : 0;
    return (typeShare.i * p.in + typeShare.o * p.out + typeShare.cw * p.w1 + typeShare.r * p.r) / 1e6;
  };
  // peso sui limiti: crediti per MTok (feature flag di Claude Code) rispetto a Opus 5.5
  const credits = (account.claudeCredits && account.claudeCredits.perMTok) || {};
  const refKey = 'claude-opus-5-5';
  const limitWeight = (m) => { const k = priceKey(m); return credits[k] && credits[refKey] ? credits[k] / credits[refKey] : null; };
  const cpt55 = costPerTok(refKey);
  const limitCostRecord = (r) => { const w = limitWeight(r.m), p = priceEntry(r.m), p55 = pricing.claude[refKey]; return w && p && p55 ? r.cost * w * (p55.in / p.in) : r.cost; };
  const limitCostTok = (m, tok) => { const w = limitWeight(m); return w ? tok * cpt55 * w : tok * costPerTok(m); };
  let ratio = null, tokPerMsg = null;
  const recon = {};
  if (sc && Array.isArray(sc.dailyModelTokens)) {
    const ratios = [];
    for (const e of sc.dailyModelTokens) {
      const mine = C.daily[e.date];
      const st = sum(Object.values(e.tokensByModel || {}), (x) => x);
      if (mine && st > 0 && e.date >= cutoffDay) ratios.push(mine.tok / st);
    }
    ratio = median(ratios.filter((x) => x > 0.15 && x < 1.5)) || 0.47; // stats-cache non deduplica: ~2x
    const act = {};
    for (const a of sc.dailyActivity || []) act[a.date] = a;
    const tpm = [];
    for (const e of sc.dailyModelTokens) {
      const byModel = {};
      let tok = 0, cost = 0;
      let lc = 0;
      for (const [m, v] of Object.entries(e.tokensByModel || {})) { const t2 = v * ratio; byModel[m] = t2; tok += t2; cost += t2 * costPerTok(m); lc += limitCostTok(m, t2); }
      recon[e.date] = { d: e.date, tok, cost, lc, models: byModel, msgs: act[e.date] ? act[e.date].messageCount : null, src: 'ricostruito' };
      if (act[e.date] && act[e.date].messageCount) tpm.push(tok / act[e.date].messageCount);
    }
    tokPerMsg = median(tpm);
    const firstModel = sc.dailyModelTokens.length ? Object.keys(sc.dailyModelTokens[0].tokensByModel || {})[0] : null;
    for (const a of sc.dailyActivity || []) {
      if (recon[a.date] || !tokPerMsg) continue;
      const tok = a.messageCount * tokPerMsg;
      recon[a.date] = { d: a.date, tok, cost: tok * costPerTok(firstModel || 'claude-opus-4-8'), lc: limitCostTok(firstModel || 'claude-opus-4-8', tok), models: { storico: tok }, msgs: a.messageCount, src: 'stima' };
    }
  }
  // giorno unificato: log esatti se completi (ultimi 30 giorni) o se superano la ricostruzione
  const allDays = new Set([...Object.keys(C.daily), ...Object.keys(recon)]);
  const days = [];
  for (const d of allDays) {
    const ex = C.daily[d], rc = recon[d];
    let use;
    if (ex && (d >= cutoffDay || !rc || ex.tok >= rc.tok)) use = { d, tok: ex.tok, cost: ex.cost, n: ex.n, models: ex.models, src: 'log', ci: ex.ci, co: ex.co, ccw: ex.ccw, cr: ex.cr, i: ex.i, o: ex.o, cw: ex.cw, r: ex.r };
    else use = { d, tok: rc.tok, cost: rc.cost, lc: rc.lc, n: rc.msgs, models: rc.models, src: rc.src };
    days.push(use);
  }
  days.sort((a, b) => a.d.localeCompare(b.d));
  const dayMap = Object.fromEntries(days.map((d) => [d.d, d]));
  const lifetime = { tok: sum(days, (d) => d.tok), cost: sum(days, (d) => d.cost), days: days.filter((d) => d.tok > 0).length, first: days.length ? days[0].d : null };
  const modelsLifetime = {};
  for (const d of days) for (const [m, v] of Object.entries(d.models || {})) {
    const x = modelsLifetime[m] || (modelsLifetime[m] = { m, name: m === 'storico' ? 'Non specificato' : prettyModel(m), tok: 0, cost: 0, days: 0 });
    x.tok += v; x.cost += v * (m === 'storico' ? costPerTok('claude-opus-4-8') : costPerTok(m)); x.days++;
  }
  // per il grafico dei modelli nel tempo: per settimana
  const modelWeeks = {};
  for (const d of days) {
    const wb = weekBoundsAt(dayStart(d.d) + 12 * H);
    const k = wb.start;
    const w = modelWeeks[k] || (modelWeeks[k] = { start: k, models: {} });
    for (const [m, v] of Object.entries(d.models || {})) w.models[m] = (w.models[m] || 0) + v;
  }

  // ======== Limiti ufficiali, calibrazione e stima live
  // quanto vale l'1% del limite settimanale (e di sessione) in valore API: mediana sugli snapshot ufficiali
  const calW = [], cal5 = [];
  const bl = blocks(recs);
  const findBlock = (t) => { for (let k = bl.length - 1; k >= 0; k--) if (bl[k].start <= t && t < bl[k].end) return bl[k]; return null; };
  for (const s of officialHistory) {
    if (s.sd != null && s.sd >= 10 && s.t > now - 120 * DAY) {
      const w = s.sdReset ? { start: s.sdReset - WEEK } : weekBoundsAt(s.t);
      const c = costBetween(recs, w.start, s.t);
      if (c > 0) calW.push(c / s.sd);
    }
    if (s.fh != null && s.fh >= 5 && s.t > now - 120 * DAY) {
      const start = s.fhReset ? s.fhReset - 5 * H : (findBlock(s.t) || {}).start;
      if (start) { const c = costBetween(recs, start, s.t); if (c > 0) cal5.push(c / s.fh); }
    }
  }
  const perPctW = median(calW), perPct5 = median(cal5);
  const budgetW = perPctW ? perPctW * 100 : (config.claudeWeeklyBudgetUSD || null);
  const budget5 = perPct5 ? perPct5 * 100 : (config.claude5hBudgetUSD || null);
  const lastOff = officialHistory[officialHistory.length - 1] || null;

  const weekCost = costBetween(recs, wk.start, now);
  const weekLive = (() => {
    const inWin = officialHistory.filter((s) => s.sd != null && s.t >= wk.start && s.t <= now).pop();
    let pct = null, base = null, since = 0;
    if (inWin) { since = costBetween(recs, inWin.t, now); pct = inWin.sd + (budgetW ? since / budgetW * 100 : 0); base = inWin; }
    else if (budgetW) pct = weekCost / budgetW * 100;
    const elapsed = (now - wk.start) / WEEK;
    const pace = elapsed > 0.02 && pct != null ? pct / elapsed : null; // proiezione lineare a fine settimana
    return { pct: pct != null ? Math.min(100, pct) : null, official: base ? { pct: base.sd, at: base.t } : null, sinceCost: since, cost: weekCost, projected: pace, elapsed };
  })();
  const curBlock = (() => {
    const b = bl[bl.length - 1];
    if (!b || now >= b.end) return null;
    const off = officialHistory.filter((s) => s.fh != null && s.t >= b.start).pop();
    const elapsedMin = Math.max(1, (now - b.first) / MIN);
    let pct = null;
    if (off) pct = off.fh + (budget5 ? costBetween(recs, off.t, now) / budget5 * 100 : 0);
    else if (budget5) pct = b.cost / budget5 * 100;
    return {
      start: b.start, end: b.end, tok: b.tok, cost: b.cost, n: b.n,
      burnTokMin: b.tok / elapsedMin, burnCostH: b.cost / (elapsedMin / 60),
      pct: pct != null ? Math.min(100, pct) : null, official: off ? { pct: off.fh, at: off.t } : null,
      minutesToFull: budget5 && b.cost > 0 && pct != null && pct < 100 ? ((100 - pct) / 100 * budget5) / (b.cost / elapsedMin) : null
    };
  })();
  const blockHistory = bl.slice(-80).map((b) => ({ start: b.start, tok: b.tok, cost: b.cost, n: b.n, pct: budget5 ? Math.min(100, b.cost / budget5 * 100) : null }));

  // settimane: costo + % (reale se osservata, altrimenti stimata)
  const weeks = [];
  const firstDay = days.length ? dayStart(days[0].d) : now;
  for (let end = wk.end; end > firstDay; end -= WEEK) {
    weeks.push({ start: end - WEEK, end, tok: 0, cost: 0, lc: 0, activeDays: 0, src: 'log' });
    if (weeks.length > 60) break;
  }
  const weekIdx = (t) => Math.floor((wk.end - 1 - t) / WEEK);
  for (const d of days) {
    if (d.src === 'log') continue;
    const w = weeks[weekIdx(dayStart(d.d) + 12 * H)];
    if (w) { w.tok += d.tok; w.cost += d.cost; w.lc += d.lc != null ? d.lc : d.cost; w.activeDays++; w.src = 'ricostruito'; }
  }
  const seen = {};
  for (const r of recs) {
    const dk = dayKey(r.t);
    if (dayMap[dk] && dayMap[dk].src !== 'log') continue;
    const w = weeks[weekIdx(r.t)];
    if (!w) continue;
    w.tok += r.tok; w.cost += r.cost; w.lc += limitCostRecord(r);
    const sk = w.start + dk; if (!seen[sk]) { seen[sk] = 1; w.activeDays++; }
  }
  for (const w of weeks) {
    const obs = officialHistory.filter((s) => s.sd != null && s.t > w.start && s.t <= w.end);
    w.real = obs.length ? Math.max(...obs.map((s) => s.sd)) : null;
    w.realAt = obs.length ? obs[obs.length - 1].t : null;
    w.est = budgetW ? Math.min(100, w.lc / budgetW * 100) : null;
    w.estRaw = budgetW ? w.lc / budgetW * 100 : null;
    // se l'ultima osservazione è molto prima della fine, la stima (dai log) può essere più alta
    w.pct = w.real != null ? Math.max(w.real, w.est != null && w.src === 'log' ? w.est : 0) : w.est;
    w.done = w.end <= now;
  }

  // ======== efficienza e sessioni
  const inputSide = T.i + T.cw + T.r;
  const sessions = Object.values(C.sessions).map((s) => ({ ...s, ctxAvg: s.n ? s.ctxSum / s.n : 0 }));
  const heavy = sessions.filter((s) => s.last > now - 30 * DAY && s.ctxAvg > 150000).sort((a, b) => b.cost - a.cost);
  const last30 = recs.filter((r) => r.t > now - 30 * DAY);
  const agg30 = { cost: sum(last30, (r) => r.cost), top: sum(last30.filter((r) => /opus|fable|mythos/.test(r.m)), (r) => r.cost), cw: sum(last30, (r) => r.c5 + r.c1), r: sum(last30, (r) => r.r), i: sum(last30, (r) => r.i), th: sum(last30, (r) => r.th), o: sum(last30, (r) => r.o), sub: sum(last30.filter((r) => r.sub), (r) => r.cost) };
  const ctxBuckets = [0, 0, 0, 0, 0]; // <50k, 50-100k, 100-200k, 200-400k, >400k
  for (const r of last30) { const c = r.i + r.c5 + r.c1 + r.r; ctxBuckets[c < 5e4 ? 0 : c < 1e5 ? 1 : c < 2e5 ? 2 : c < 4e5 ? 3 : 4] += r.cost; }
  const efficiency = {
    cacheHit: inputSide ? T.r / inputSide : 0,
    cacheHit30: (agg30.r + agg30.cw + agg30.i) ? agg30.r / (agg30.r + agg30.cw + agg30.i) : 0,
    avgCtx: T.n ? inputSide / T.n : 0,
    thinkingShare30: agg30.o ? agg30.th / agg30.o : 0,
    topModelShare30: agg30.cost ? agg30.top / agg30.cost : 0,
    subagentShare30: agg30.cost ? agg30.sub / agg30.cost : 0,
    ctxBuckets,
    costByType30: (() => { let ci = 0, co = 0, cw = 0, cr = 0; for (const d of days) if (dayStart(d.d) > now - 30 * DAY && d.src === 'log') { ci += d.ci; co += d.co; cw += d.ccw; cr += d.cr; } return { ci, co, cw, cr }; })(),
    heavySessions: heavy.slice(0, 8).map((s) => ({ s: s.s, p: s.p, area: areaOf(s.p), ctxAvg: s.ctxAvg, ctxMax: s.ctxMax, n: s.n, cost: s.cost, last: s.last }))
  };

  // ======== aree
  const areaAgg = {};
  for (const a of config.areas) areaAgg[a.id] = { id: a.id, name: a.name, claudeTok: 0, claudeCost: 0, claudeN: 0, cost7: 0, cost30: 0, codexTok: 0, codexN: 0, webCtx: 0, projects: {}, weekly: {} };
  const getArea = (id) => areaAgg[id] || areaAgg[config.defaultArea] || Object.values(areaAgg)[0];
  for (const r of recs) {
    const a = getArea(areaOf(r.p));
    a.claudeTok += r.tok; a.claudeCost += r.cost; a.claudeN++;
    if (r.t > now - 7 * DAY) a.cost7 += r.cost;
    if (r.t > now - 30 * DAY) a.cost30 += r.cost;
    const pj = a.projects[r.p] || (a.projects[r.p] = { p: r.p, tok: 0, cost: 0, n: 0, src: 'Claude Code', last: 0 });
    pj.tok += r.tok; pj.cost += r.cost; pj.n++; pj.last = r.t;
    const wk2 = weekBoundsAt(r.t).start;
    a.weekly[wk2] = (a.weekly[wk2] || 0) + r.cost;
  }

  // ======== Codex / ChatGPT
  const X = { totals: { tok: 0, i: 0, r: 0, o: 0, rs: 0, n: 0, cost: 0 }, daily: {}, hourly: Array(24).fill(0), models: {}, projects: {}, sessions: {} };
  for (const e of state.codex) {
    const tok = e.i + e.r + e.o, cost = openaiCost(e), dk = dayKey(e.t);
    const day = X.daily[dk] || (X.daily[dk] = { d: dk, tok: 0, i: 0, r: 0, o: 0, n: 0, cost: 0 });
    day.tok += tok; day.i += e.i; day.r += e.r; day.o += e.o; day.n++; day.cost += cost;
    const T2 = X.totals; T2.tok += tok; T2.i += e.i; T2.r += e.r; T2.o += e.o; T2.rs += e.rs; T2.n++; T2.cost += cost;
    X.hourly[new Date(e.t).getHours()] += tok;
    const m = X.models[e.m] || (X.models[e.m] = { m: e.m, tok: 0, n: 0, o: 0 }); m.tok += tok; m.n++; m.o += e.o;
    const pr = X.projects[e.p] || (X.projects[e.p] = { p: e.p, tok: 0, n: 0, last: 0 }); pr.tok += tok; pr.n++; pr.last = e.t;
    const s = X.sessions[e.s] || (X.sessions[e.s] = { s: e.s, p: e.p, tok: 0, n: 0, first: e.t, last: e.t, ctxMax: 0, win: e.win, m: e.m });
    s.tok += tok; s.n++; s.last = e.t; s.ctxMax = Math.max(s.ctxMax, e.ctx || 0);
    const a = getArea(areaOf(e.p));
    a.codexTok += tok; a.codexN++;
    const pj = a.projects['codex:' + e.p] || (a.projects['codex:' + e.p] = { p: e.p, tok: 0, cost: 0, n: 0, src: 'Codex', last: 0 });
    pj.tok += tok; pj.n++; pj.last = e.t;
  }
  const lim = state.codexLimits;
  const lastLim = lim[lim.length - 1] || null;
  const xWeeks = {};
  for (const s of lim) {
    if (s.sr == null) continue;
    const k = Math.round(s.sr / 3600);
    const w = xWeeks[k] || (xWeeks[k] = { end: s.sr * 1000, start: s.sr * 1000 - (s.sw || 10080) * MIN, max: 0, snaps: 0, lastAt: 0 });
    w.max = Math.max(w.max, s.su || 0); w.snaps++; w.lastAt = s.t;
  }
  const x5 = {};
  for (const s of lim) {
    if (s.pr == null) continue;
    const k = Math.round(s.pr / 600);
    const w = x5[k] || (x5[k] = { end: s.pr * 1000, max: 0 });
    w.max = Math.max(w.max, s.pu || 0);
  }
  const codexLimits = lastLim ? (() => {
    const fiveReset = lastLim.pr ? lastLim.pr * 1000 : null, weekReset = lastLim.sr ? lastLim.sr * 1000 : null;
    const fiveStale = !fiveReset || fiveReset < now, weekStale = !weekReset || weekReset < now;
    let nextWeekReset = weekReset;
    if (weekReset && lastLim.sw) while (nextWeekReset < now) nextWeekReset += lastLim.sw * MIN;
    return {
      at: lastLim.t, plan: lastLim.plan, reached: lastLim.reached, credits: lastLim.credits,
      five: { used: fiveStale ? 0 : lastLim.pu, observed: lastLim.pu, resetsAt: fiveReset, windowMin: lastLim.pw, stale: fiveStale },
      week: { used: weekStale ? 0 : lastLim.su, observed: lastLim.su, resetsAt: weekReset, nextReset: weekStale ? null : nextWeekReset, windowMin: lastLim.sw, stale: weekStale }
    };
  })() : null;
  for (const src of Object.keys(imports)) for (const [id, v] of Object.entries(imports[src].areas || {})) getArea(id).webCtx += v;

  // ======== combinato
  const combinedDaily = {};
  const addC = (d, k, v) => { const x = combinedDaily[d] || (combinedDaily[d] = { d, claude: 0, codex: 0, claudeWeb: 0, chatgptWeb: 0, claudeCost: 0, src: 'log' }); x[k] += v; };
  for (const d of days) { addC(d.d, 'claude', d.tok); addC(d.d, 'claudeCost', d.cost); if (d.src !== 'log') combinedDaily[d.d].src = d.src; }
  for (const d of Object.values(X.daily)) addC(d.d, 'codex', d.tok);
  if (imports.claude) for (const d of imports.claude.daily) addC(d.d, 'claudeWeb', d.ctx);
  if (imports.chatgpt) for (const d of imports.chatgpt.daily) addC(d.d, 'chatgptWeb', d.ctx);

  // ======== live
  const live = { claude: Array(60).fill(0), codex: Array(60).fill(0), claudeCost: Array(60).fill(0) };
  const lstart = now - 60 * MIN;
  for (let k = recs.length - 1; k >= 0 && recs[k].t >= lstart; k--) { const idx = Math.floor((recs[k].t - lstart) / MIN); if (idx >= 0 && idx < 60) { live.claude[idx] += recs[k].tok; live.claudeCost[idx] += recs[k].cost; } }
  for (let k = state.codex.length - 1; k >= 0 && state.codex[k].t >= lstart; k--) { const e = state.codex[k]; const idx = Math.floor((e.t - lstart) / MIN); if (idx >= 0 && idx < 60) live.codex[idx] += e.i + e.r + e.o; }
  const lastActivity = Math.max(recs.length ? recs[recs.length - 1].t : 0, state.codex.length ? state.codex[state.codex.length - 1].t : 0);
  const recent = recs.slice(-30).reverse().map((r) => ({ t: r.t, m: prettyModel(r.m), tok: r.tok, cost: r.cost, p: r.p, o: r.o, ctx: r.i + r.c5 + r.c1 + r.r, src: 'claude' }))
    .concat(state.codex.slice(-15).reverse().map((e) => ({ t: e.t, m: e.m, tok: e.i + e.r + e.o, cost: 0, p: e.p, o: e.o, ctx: e.ctx, src: 'codex' })))
    .sort((a, b) => b.t - a.t).slice(0, 30);
  const todayAgg = { claudeTok: C.daily[today] ? C.daily[today].tok : 0, claudeCost: C.daily[today] ? C.daily[today].cost : 0, claudeN: C.daily[today] ? C.daily[today].n : 0, codexTok: X.daily[today] ? X.daily[today].tok : 0 };

  // ======== fatturazione, reset, routine
  const claudeBillDay = config.claudeBillingDay || (account.claude && account.claude.subscriptionCreatedAt ? new Date(account.claude.subscriptionCreatedAt).getDate() : null);
  const chatBillDay = config.chatgptBillingDay || (account.chatgpt && account.chatgpt.subscriptionStart ? new Date(account.chatgpt.subscriptionStart).getDate() : null);
  const billing = {
    claude: claudeBillDay ? { day: claudeBillDay, ...nextMonthly(claudeBillDay, now), plan: account.claude && account.claude.plan, via: account.claude && account.claude.billingType, since: account.claude && account.claude.subscriptionCreatedAt, monthly: config.subscriptionClaudeMonthly } : null,
    chatgpt: chatBillDay ? { day: chatBillDay, ...nextMonthly(chatBillDay, now), plan: account.chatgpt && account.chatgpt.plan, since: account.chatgpt && account.chatgpt.subscriptionStart, lastChecked: account.chatgpt && account.chatgpt.lastChecked, monthly: config.subscriptionChatGPTMonthly } : null
  };
  if (billing.claude) {
    billing.claude.periodCost = costBetween(recs, billing.claude.prev, now);
    // settimane piene rimaste nel periodo e reset settimanali prima del rinnovo
    let n = 0; for (let e = wk.end; e < billing.claude.next; e += WEEK) n++;
    billing.claude.weeklyResetsLeft = n;
    billing.claude.valueRatio = billing.claude.monthly ? billing.claude.periodCost / billing.claude.monthly : null;
  }
  if (billing.chatgpt) {
    billing.chatgpt.periodTok = sum(state.codex.filter((e) => e.t >= billing.chatgpt.prev), (e) => e.i + e.r + e.o);
  }
  const offers = (config.resetOffers || []).map((o) => ({ ...o, expiresAt: Date.parse(o.expires) })).filter((o) => o.expiresAt);
  const resets = {
    holds: resetStatus ? resetStatus.holds : null, checkedAt: resetStatus ? resetStatus.checkedAt : null,
    offers: offers.map((o) => ({ ...o, daysLeft: (o.expiresAt - now) / DAY, expired: o.expiresAt < now, weeklyResetsBefore: (() => { let n = 0; for (let e = wk.end; e < o.expiresAt; e += WEEK) n++; return n; })() }))
  };
  const routines = routinesInfo(now);

  // ======== pianificatore e consigli
  const hoursLeftWeek = (wk.end - now) / H;
  const remaining = weekLive.pct != null ? Math.max(0, 100 - weekLive.pct) : null;
  const projected = weekLive.projected;
  const personalTop = Object.values((areaAgg[config.defaultArea] || {}).projects || {}).sort((a, b) => b.cost - a.cost)[0];
  const planner = {
    week: { start: wk.start, end: wk.end, hoursLeft: hoursLeftWeek, pct: weekLive.pct, remaining, projected, official: weekLive.official, cost: weekLive.cost,
      perDayLeft: remaining != null ? remaining / Math.max(hoursLeftWeek / 24, 0.25) : null,
      budgetLeftUSD: budgetW && remaining != null ? budgetW * remaining / 100 : null },
    block: curBlock, perPctW, perPct5, budgetW, budget5, calSamples: calW.length, calSamples5: cal5.length,
    lastOfficial: lastOff ? { t: lastOff.t, fh: lastOff.fh, sd: lastOff.sd, src: lastOff.src } : null,
    advice: []
  };
  const A = planner.advice;
  const fmtH = (h) => h >= 48 ? `${Math.round(h / 24)} giorni` : h >= 1 ? `${Math.round(h)} ore` : `${Math.round(h * 60)} minuti`;
  if (remaining != null) {
    if (projected != null && projected > 100 && remaining > 0) {
      const ratePerH = weekLive.pct / Math.max(0.5, (now - wk.start) / H);
      const hToFull = remaining / Math.max(ratePerH, 0.01);
      if (hToFull < hoursLeftWeek) A.push({ level: 'critical', icon: '⚠', title: `Al ritmo attuale finisci il limite settimanale tra circa ${fmtH(hToFull)}`, body: `Il reset è tra ${fmtH(hoursLeftWeek)}. Dai priorità a ciò che ha una scadenza (studio, lavoro) e rimanda i progetti personali dopo il reset.` });
    }
    if (hoursLeftWeek < 40 && remaining > 25) A.push({ level: 'good', icon: '✦', title: `Hai ancora il ${Math.round(remaining)}% e il reset è tra ${fmtH(hoursLeftWeek)}`, body: `Capacità che altrimenti andrebbe persa: è il momento giusto per lavori pesanti${personalTop ? ` o per un progetto personale come ${personalTop.p}` : ''}.` });
    else if (projected != null && projected < 70 && (now - wk.start) / WEEK > 0.3) A.push({ level: 'good', icon: '✦', title: `Proiezione a fine settimana: ${Math.round(projected)}%`, body: `Ti resterebbe circa il ${Math.round(100 - projected)}% inutilizzato. Puoi permetterti circa ${Math.round(planner.week.perDayLeft)}% al giorno fino al reset.` });
    else if (planner.week.perDayLeft != null) A.push({ level: 'info', icon: '◷', title: `Budget consigliato: ~${Math.round(planner.week.perDayLeft)}% al giorno`, body: `Per arrivare al reset senza restare a secco, con il ${Math.round(remaining)}% rimasto e ${fmtH(hoursLeftWeek)} davanti.` });
  }
  for (const o of resets.offers.filter((x) => !x.expired)) {
    const holds = resets.holds;
    const pct = weekLive.pct || 0;
    let body;
    if (pct >= 85 && hoursLeftWeek > 36) body = 'Adesso conviene: sei quasi al limite e il reset naturale è lontano. Usalo da Impostazioni > Utilizzo.';
    else if (o.weeklyResetsBefore <= 1) body = `Ultima settimana utile: se non lo usi entro la scadenza lo perdi. Usalo appena superi l'80% o comunque prima della scadenza.`;
    else body = `Tienilo da parte: conviene usarlo quando superi l'85% del limite settimanale con ancora più di un giorno e mezzo al reset di ${new Date(wk.end).toLocaleDateString('it-IT', { weekday: 'long' })}.`;
    A.push({ level: o.daysLeft < 4 ? 'warning' : 'info', icon: '↺', title: `${holds === false ? 'Reset (forse già usato)' : 'Reset gratuito disponibile'}: scade tra ${fmtH(o.daysLeft * 24)}`, body });
  }
  if (curBlock && curBlock.minutesToFull != null && curBlock.minutesToFull < (curBlock.end - now) / MIN) A.push({ level: 'warning', icon: '⏱', title: `Finestra da 5 ore: piena tra circa ${Math.round(curBlock.minutesToFull)} minuti`, body: `Si azzera alle ${new Date(curBlock.end).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}. Per i task lunghi conviene aspettare la prossima finestra.` });
  if (routines && routines.windows.length) {
    const nextW = routines.windows.find((w) => w.start > now);
    const curW = routines.windows.filter((w) => w.start <= now && now < w.end).pop();
    if (curW) {
      const minsLeft = (curW.end - now) / MIN;
      if (minsLeft < 75) A.push({ level: 'info', icon: '◔', title: `La finestra aperta dalla routine ${curW.by} chiude tra ${Math.round(minsLeft)} minuti`, body: `Buon momento per sfruttare il margine residuo della sessione: alle ${nextW ? new Date(nextW.start).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : 'prossima routine'} se ne apre una nuova.` });
    }
  }
  if (billing.claude && billing.claude.daysLeft <= 3) A.push({ level: 'info', icon: '€', title: `Rinnovo Claude ${billing.claude.plan || ''} tra ${billing.claude.daysLeft} giorni`, body: `Nel periodo hai consumato l'equivalente di $${Math.round(billing.claude.periodCost)} di API, ${billing.claude.valueRatio ? Math.round(billing.claude.valueRatio) + ' volte' : ''} il costo dell'abbonamento.` });

  // consigli di ottimizzazione (più strutturali)
  const tips = [];
  const usd = (v) => '$' + (v < 10 ? v.toFixed(2) : Math.round(v));
  if (heavy.length) tips.push({ level: 'warning', title: `${heavy.length} sessioni recenti con contesto medio oltre 150k token`, body: `Ogni risposta rilegge tutto lo storico: nella più pesante (${heavy[0].p}) ogni messaggio pesa in media ${Math.round(heavy[0].ctxAvg / 1000)}k token. Usa /clear quando cambi argomento e /compact quando la sessione si allunga.` });
  if (efficiency.topModelShare30 > 0.8 && agg30.cost > 5) tips.push({ level: 'info', title: `Il ${Math.round(efficiency.topModelShare30 * 100)}% del consumo degli ultimi 30 giorni è su Opus/Fable`, body: `Per task semplici (rinomine, riassunti, piccoli fix) Sonnet pesa circa la metà sui limiti. Spostare il 30% del lavoro libererebbe circa ${usd(agg30.top * 0.3 * 0.45)} di valore in 30 giorni${budgetW ? `, cioè ~${Math.round(agg30.top * 0.3 * 0.45 / budgetW * 100 / 4.3)}% di limite a settimana` : ''}.` });
  if (efficiency.cacheHit30 < 0.9 && last30.length > 50) tips.push({ level: 'info', title: `Cache hit al ${Math.round(efficiency.cacheHit30 * 100)}% negli ultimi 30 giorni`, body: 'Riaprire spesso sessioni nuove sugli stessi file riscrive la cache. Continuare una sessione (claude --continue) riusa il contesto già in cache.' });
  if (efficiency.costByType30.cw > efficiency.costByType30.co * 0.8) tips.push({ level: 'info', title: `Le scritture in cache valgono ${usd(efficiency.costByType30.cw)} negli ultimi 30 giorni`, body: 'Sono il prezzo di contesti che cambiano spesso (file grandi letti di nuovo, molte sessioni brevi). Pause oltre l\'ora fanno scadere la cache: meglio chiudere e riprendere con un riassunto.' });
  if (efficiency.thinkingShare30 > 0.5) tips.push({ level: 'info', title: `Il ${Math.round(efficiency.thinkingShare30 * 100)}% dei token in uscita è ragionamento`, body: 'Per richieste meccaniche abbassa lo sforzo di ragionamento: i token in uscita sono i più cari.' });
  const doneWeeks = weeks.filter((w) => w.done && w.pct != null).slice(0, 8);
  if (doneWeeks.length) {
    const avgUnused = sum(doneWeeks, (w) => 100 - w.pct) / doneWeeks.length;
    tips.push({ level: avgUnused > 40 ? 'warning' : 'good', title: `Claude: lasci inutilizzato in media il ${Math.round(avgUnused)}% del limite settimanale`, body: avgUnused > 40 ? 'Hai margine strutturale: pianifica i lavori pesanti nelle settimane più scariche, soprattutto negli ultimi 2 giorni prima del reset.' : 'Usi bene la capacità del piano: attenzione solo alle settimane più cariche.' });
  }
  const xDone = Object.values(xWeeks).filter((w) => w.end < now);
  if (xDone.length) tips.push({ level: 'info', title: `ChatGPT (Codex): settimane chiuse con in media il ${Math.round(sum(xDone, (w) => 100 - w.max) / xDone.length)}% inutilizzato`, body: 'Codex ha limiti separati da Claude: usarlo per task di contorno (immagini, revisioni, script) alleggerisce il limite di Claude.' });

  // ======== serie per la pagina Pianifica
  const dowHour = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const r of recs) if (r.t > now - 60 * DAY) { const d = new Date(r.t); dowHour[(d.getDay() + 6) % 7][d.getHours()] += r.cost; }
  const cumSeries = (a, b, shift) => {
    const pts = [[a + shift, 0]];
    let c = 0;
    let lo = 0, hi = recs.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (recs[m].t < a) lo = m + 1; else hi = m; }
    let lastPush = 0;
    for (let k = lo; k < recs.length && recs[k].t < b; k++) {
      c += recs[k].cost;
      if (recs[k].t - lastPush > 20 * MIN) { pts.push([recs[k].t + shift, budgetW ? c / budgetW * 100 : c]); lastPush = recs[k].t; }
    }
    pts.push([Math.min(b, now) + shift, budgetW ? c / budgetW * 100 : c]);
    return pts;
  };
  const weekSeries = {
    unit: budgetW ? '%' : '$',
    cur: cumSeries(wk.start, now, 0),
    prev: cumSeries(wk.start - WEEK, wk.start, WEEK),
    obs: officialHistory.filter((s) => s.sd != null && s.t >= wk.start).map((s) => [s.t, s.sd]),
    prevObs: officialHistory.filter((s) => s.sd != null && s.t >= wk.start - WEEK && s.t < wk.start).map((s) => [s.t + WEEK, s.sd])
  };
  const d0 = dayStart(today);
  const blocksToday = bl.filter((b) => b.end > d0 - H).map((b) => ({ start: b.start, end: b.end, first: b.first, last: b.last, cost: b.cost, n: b.n, pct: budget5 ? Math.min(100, b.cost / budget5 * 100) : null }));
  const hourlyToday = Array(24).fill(0);
  for (let k = recs.length - 1; k >= 0 && recs[k].t >= d0; k--) hourlyToday[new Date(recs[k].t).getHours()] += recs[k].cost;

  // ======== output
  const projectsOut = Object.values(C.projects).map((p) => ({ p: p.p, tok: p.tok, cost: p.cost, cost7: p.cost7, cost30: p.cost30, n: p.n, last: p.last, first: p.first, sessions: p.sessions.size, area: areaOf(p.p) })).sort((a, b) => b.cost - a.cost);
  const areasOut = Object.values(areaAgg).map((a) => ({ ...a, projects: Object.values(a.projects).sort((x, y) => y.cost - x.cost || y.tok - x.tok), weekly: Object.entries(a.weekly).map(([s, v]) => ({ start: Number(s), cost: v })).sort((x, y) => x.start - y.start) }));
  const firstEver = Math.min(
    sc && sc.firstSessionDate ? Date.parse(sc.firstSessionDate) : Infinity,
    recs.length ? recs[0].t : Infinity, state.codex.length ? state.codex[0].t : Infinity,
    imports.claude && imports.claude.first ? imports.claude.first : Infinity, imports.chatgpt && imports.chatgpt.first ? imports.chatgpt.first : Infinity
  );

  return {
    generatedAt: now, uiVersion: uiVersion(), todayKey: today, firstEver: isFinite(firstEver) ? firstEver : now, lastActivity, cutoffDay,
    config: {
      claudeOfficialLimits: config.claudeOfficialLimits,
      subscriptionClaudeMonthly: config.subscriptionClaudeMonthly, subscriptionChatGPTMonthly: config.subscriptionChatGPTMonthly,
      claudeWeeklyBudgetUSD: config.claudeWeeklyBudgetUSD, claude5hBudgetUSD: config.claude5hBudgetUSD,
      weekResetDay: config.weekResetDay, weekResetHour: config.weekResetHour, weekAnchored: !!config.claudeWeekAnchor,
      claudeBillingDay: config.claudeBillingDay, chatgptBillingDay: config.chatgptBillingDay, resetOffers: config.resetOffers,
      areas: config.areas, defaultArea: config.defaultArea, projectAreas: config.projectAreas
    },
    account, billing, resets, routines, planner, today: todayAgg,
    claude: {
      totals: T, lifetime, days, ratio, hourly: C.hourly, hourlyCost: C.hourlyCost, weekday: C.weekday,
      models: Object.values(C.models).sort((a, b) => b.cost - a.cost),
      modelsLifetime: Object.values(modelsLifetime).sort((a, b) => b.tok - a.tok),
      modelWeeks: Object.values(modelWeeks).sort((a, b) => a.start - b.start).slice(-26),
      projects: projectsOut,
      sessions: sessions.sort((a, b) => b.last - a.last).slice(0, 40).map((s) => ({ s: s.s, p: s.p, tok: s.tok, cost: s.cost, n: s.n, first: s.first, last: s.last, ctxAvg: s.ctxAvg, ctxMax: s.ctxMax, m: prettyModel(s.m) })),
      week: { ...wk, live: weekLive }, weeks: weeks.slice(0, 30), block: curBlock, blockHistory,
      weekSeries, dowHour, blocksToday, hourlyToday,
      efficiency,
      official: { enabled: !!config.claudeOfficialLimits, latest: officialLatest, history: officialHistory.slice(-200), error: official.error, fetchedAt: official.fetchedAt },
      statsCache: sc ? { totalSessions: sc.totalSessions, totalMessages: sc.totalMessages, firstSessionDate: sc.firstSessionDate, longestSession: sc.longestSession, lastComputedDate: sc.lastComputedDate } : null
    },
    codex: {
      totals: X.totals, daily: Object.values(X.daily).sort((a, b) => a.d.localeCompare(b.d)), hourly: X.hourly,
      models: Object.values(X.models).sort((a, b) => b.tok - a.tok), projects: Object.values(X.projects).map((p) => ({ ...p, area: areaOf(p.p) })).sort((a, b) => b.tok - a.tok),
      sessions: Object.values(X.sessions).sort((a, b) => b.last - a.last).slice(0, 30),
      limits: codexLimits, weeks: Object.values(xWeeks).sort((a, b) => b.end - a.end), fiveWindows: Object.values(x5).sort((a, b) => b.end - a.end).slice(0, 40),
      limitSeries: lim.slice(-500).map((s) => [s.t, s.pu, s.su])
    },
    imports, areas: areasOut,
    combined: { daily: Object.values(combinedDaily).sort((a, b) => a.d.localeCompare(b.d)) },
    live, recent, tips
  };
}

// ---------------------------------------------------------------- HTTP + SSE
let summaryCache = null;
const clients = new Set();
// Risparmio energetico: se nessuno ha la dashboard aperta, si limita ad archiviare i log
// (lettura incrementale, pochi millisecondi) e non ricalcola statistiche e grafici.
let dirty = true, lastScan = 0;
function ensureSummary() {
  if (dirty || !summaryCache || Date.now() - summaryCache.generatedAt > 55e3) {
    claudeCache.n = -1;
    summaryCache = build();
    dirty = false;
    return true;
  }
  return false;
}
async function refresh(forceOfficial) {
  lastScan = Date.now();
  const changed = await scan();
  const off = await fetchOfficial(forceOfficial);
  if (changed || off) dirty = true;
  if (!clients.size) return;
  if (ensureSummary()) {
    const payload = `event: summary\ndata: ${JSON.stringify(summaryCache)}\n\n`;
    for (const res of clients) res.write(payload);
  }
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };
const okHost = (req) => { const h = (req.headers.host || '').replace(/:\d+$/, ''); return h === 'localhost' || h === '127.0.0.1'; };
function sendJSON(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('Body troppo grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
  });
}
const ALLOWED_CONFIG = ['claudeOfficialLimits', 'subscriptionClaudeMonthly', 'subscriptionChatGPTMonthly', 'claudeWeeklyBudgetUSD', 'claude5hBudgetUSD', 'weekResetDay', 'weekResetHour', 'claudeBillingDay', 'chatgptBillingDay', 'resetOffers', 'areas', 'defaultArea', 'projectAreas'];

const server = http.createServer(async (req, res) => {
  if (!okHost(req)) { res.writeHead(403); return res.end('Forbidden'); }
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/api/summary') { await scan(); ensureSummary(); return sendJSON(res, 200, summaryCache); }
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      ensureSummary();
      if (summaryCache) res.write(`event: summary\ndata: ${JSON.stringify(summaryCache)}\n\n`);
      const ping = setInterval(() => res.write(`event: ping\ndata: ${Date.now()}\n\n`), 15000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (req.method === 'POST' && req.headers['x-dashboard'] !== '1') { res.writeHead(403); return res.end('Forbidden'); } // anti-CSRF
    if (req.method === 'POST' && url.pathname === '/api/config') {
      const body = JSON.parse((await readBody(req)).toString() || '{}');
      for (const k of ALLOWED_CONFIG) if (k in body) config[k] = body[k];
      saveConfig(); loadImports(); dirty = true; claudeCache.n = -1;
      await refresh(true);
      return sendJSON(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/refresh') { dirty = true; await refresh(true); return sendJSON(res, 200, { ok: true }); }
    if (req.method === 'POST' && url.pathname === '/api/import') {
      const name = path.basename(url.searchParams.get('name') || 'export.json').replace(/[^\w.\-]/g, '_');
      if (!/\.(zip|json)$/i.test(name)) return sendJSON(res, 400, { error: 'Carica il file .zip dell\'export o conversations.json' });
      const dest = path.join(IMPORTS, Date.now() + '-' + name);
      await new Promise((resolve, reject) => { const ws = fs.createWriteStream(dest); req.pipe(ws); ws.on('finish', resolve); ws.on('error', reject); req.on('error', reject); });
      try {
        const s = await processImport(dest);
        dirty = true; await refresh();
        return sendJSON(res, 200, { ok: true, source: s.source, conversations: s.conversations });
      } catch (e) { return sendJSON(res, 400, { error: e.message }); }
      finally { fsp.unlink(dest).catch(() => {}); } // si tiene solo il riepilogo aggregato, mai le chat
    }
    if (req.method === 'POST' && url.pathname === '/api/import/delete') {
      const src = url.searchParams.get('source');
      if (src === 'chatgpt' || src === 'claude') await fsp.unlink(path.join(IMPORTS, `${src}-summary.json`)).catch(() => {});
      loadImports(); dirty = true; await refresh();
      return sendJSON(res, 200, { ok: true });
    }
    if (req.method === 'GET') {
      const p = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      const file = path.join(PUBLIC, path.normalize(p));
      if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
      let data = await fsp.readFile(file).catch(() => null);
      if (!data) { res.writeHead(404); return res.end('Not found'); }
      // l'HTML chiede CSS e JS con la versione nel nome: nessuna cache può servire file vecchi
      if (file.endsWith('index.html')) { const v = uiVersion(); data = Buffer.from(data.toString().replace(/(src|href)="([\w-]+\.(?:js|css|svg))"/g, `$1="$2?v=${v}"`)); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(data);
    }
    res.writeHead(404); res.end();
  } catch (e) {
    console.error(e);
    sendJSON(res, 500, { error: e.message });
  }
});

// ---------------------------------------------------------------- tempo reale
let debounce = null;
const trigger = () => { clearTimeout(debounce); debounce = setTimeout(() => refresh().catch(() => {}), clients.size ? 1000 : 10000); };
for (const dir of [CLAUDE_DIR, CODEX_DIR]) {
  try { fs.watch(dir, { recursive: true }, (ev, f) => { if (!f || String(f).endsWith('.jsonl')) trigger(); }); } catch { /* cartella assente */ }
}
for (const f of [CLAUDE_JSON, DESKTOP_PLAN_HISTORY]) { try { fs.watchFile(f, { interval: 5000 }, trigger); } catch { /* */ } }
setInterval(() => { if (clients.size || Date.now() - lastScan > 120e3) refresh().catch(() => {}); }, 15000);
setInterval(() => { if (clients.size) fetchOfficial(false).then((ch) => ch && refresh()).catch(() => {}); }, 120000);

const PORT = Number(process.env.PORT) || config.port || 4317;
(async () => {
  const t0 = Date.now();
  console.log(`Dati personali in: ${DATA}`);
  console.log('Lettura dei log locali (la prima volta può richiedere qualche secondo)...');
  await refresh(true);
  console.log(`Pronto in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${Object.keys(state.claude).length} risposte Claude, ${state.codex.length} eventi Codex, ${officialHistory.length} rilevazioni ufficiali.`);
  server.listen(PORT, '127.0.0.1', () => {
    const u = `http://localhost:${PORT}`;
    console.log(`\n  AI Usage Monitor → ${u}\n`);
    if (process.argv.includes('--open')) execFile('open', [u]);
  });
})();
const bye = () => { try { fs.writeFileSync(CACHE_FILE, JSON.stringify(state)); } catch { /* */ } process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
