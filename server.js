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
const safe = require('./lib/safe');
const cfg = require('./lib/config');
const cron = require('./lib/cron');
const pricingLib = require('./lib/pricing');
const query = require('./lib/query');

process.umask(0o077); // tutto ciò che scriviamo è leggibile solo dal proprietario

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

const CLAUDE_STATS = path.join(HOME, '.claude', 'stats-cache.json');
const CLAUDE_JSON = path.join(HOME, '.claude.json');
const DESKTOP_PLAN_HISTORY = path.join(HOME, 'Library', 'Application Support', 'Claude', 'plan-usage-history.json');
const CODEX_AUTH = path.join(HOME, '.codex', 'auth.json');

const CACHE_VERSION = 5;
safe.ensureDir(DATA); safe.ensureDir(IMPORTS);
for (const f of fs.readdirSync(DATA)) { try { const p = path.join(DATA, f); if (fs.statSync(p).isFile()) fs.chmodSync(p, 0o600); } catch { /* */ } }

// ---------------------------------------------------------------- config
function loadJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const loaded = cfg.load(safe.readJSON(CONFIG_FILE, { fallback: {}, label: 'Impostazioni', recover: true, valid: isObj }));
let config = loaded.config;
for (const r of loaded.repaired) safe.notice('warning', `Impostazioni: ripristinato ${r}`);
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
function saveConfig() {
  safe.backup(CONFIG_FILE, stamp(), 20);
  safe.writeAtomic(CONFIG_FILE, JSON.stringify(config, null, 2));
}
function setConfig(patch) {
  const next = cfg.reconcile(Object.assign(structuredClone(config), cfg.validate(patch)));
  const old = config;
  config = next;
  try { build(); } catch (e) { config = old; throw new Error('Modifica rifiutata: ' + e.message); }
  if (JSON.stringify(old) !== JSON.stringify(next)) saveConfig();
}
if (!fs.existsSync(CONFIG_FILE) || loaded.repaired.length) saveConfig();
const CLAUDE_DIR = config.paths.claude || path.join(HOME, '.claude', 'projects');
const CODEX_DIR = config.paths.codex || path.join(HOME, '.codex', 'sessions');
// per quanti giorni Claude Code conserva le trascrizioni
const cleanupDays = () => config.cleanupDays || Number((loadJSON(path.join(HOME, '.claude', 'settings.json'), {}) || {}).cleanupPeriodDays) || 30;

const book = loadJSON(path.join(ROOT, 'pricing.json'), { claude: {}, openai: {} });
const prices = () => (prices.k === JSON.stringify(config.priceRules) ? prices.v : (prices.k = JSON.stringify(config.priceRules), prices.v = pricingLib.make(book, config.priceRules)));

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

const priceKey = (m) => { const e = prices().entry('claude', m); return e ? e.key : null; };
const priceEntry = (m, t) => prices().entry('claude', m, t);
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
  delete st.partial;
  if (st.size === stat.size && st.mtime === stat.mtimeMs) return false;
  if (stat.size < st.offset) { st.offset = 0; st.reset = true; }
  const fh = await fsp.open(file, 'r');
  try {
    const CHUNK = 8 * 1024 * 1024;
    let pos = st.offset, rest = Buffer.alloc(0);
    while (pos < stat.size) {
      const buf = Buffer.alloc(Math.min(CHUNK, stat.size - pos));
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
      if (!bytesRead) break;
      pos += bytesRead;
      const all = Buffer.concat([rest, buf.subarray(0, bytesRead)]);
      const nl = all.lastIndexOf(10);
      if (nl < 0) { rest = all; continue; }
      for (const l of all.toString('utf8', 0, nl).split('\n')) if (l) onLine(l);
      rest = Buffer.from(all.subarray(nl + 1));
    }
    // una riga ancora a metà si rilegge al prossimo giro
    st.offset = pos - rest.length; st.size = stat.size; st.mtime = stat.mtimeMs;
  } finally { await fh.close(); }
  return true;
}

// ---------------------------------------------------------------- stato (cache incrementale)
const validState = (v) => isObj(v) && isObj(v.claude);
let state = safe.readJSON(CACHE_FILE, { fallback: null, label: 'Archivio', recover: true, valid: validState });
if (!state || state.v !== CACHE_VERSION) {
  if (state) safe.backup(CACHE_FILE, `v${state.v}-${stamp()}`, 8); // prima di cambiare formato
  const old = state;
  state = { v: CACHE_VERSION, claudeFiles: {}, codexFiles: {}, claude: {}, codex: [], codexLimits: [], prompts: {}, tools: {} };
  // conserva le risposte già archiviate (anche quelle i cui file Claude Code ha poi cancellato)
  if (old) state.claude = old.claude;
}
for (const k of ['prompts', 'tools', 'claudeFiles', 'codexFiles']) if (!isObj(state[k])) state[k] = {};
for (const k of ['codex', 'codexLimits']) if (!Array.isArray(state[k])) state[k] = [];
const parseErrors = { claude: 0, codex: 0 };

// Si leggono solo numeri e metadati: mai il testo di messaggi, comandi o risultati.
function parseClaudeLine(line, project) {
  const isAnswer = line.includes('"type":"assistant"'), isUser = !isAnswer && line.includes('"type":"user"');
  if (!isAnswer && !isUser) return;
  let d; try { d = JSON.parse(line); } catch { parseErrors.claude++; return; }
  const t = Date.parse(d.timestamp);
  if (!t || !d.message) return;
  const where = d.cwd ? projectFromCwd(d.cwd) : project;
  if (d.type === 'user') {
    const c = d.message.content;
    const results = Array.isArray(c) ? c.filter((x) => x && x.type === 'tool_result') : [];
    for (const r of results) if (r.is_error && state.tools[r.tool_use_id]) state.tools[r.tool_use_id].e = 1;
    if (!results.length && !d.isMeta && !d.isSidechain && !d.isCompactSummary && d.uuid && d.userType !== 'internal' && (typeof c === 'string' ? !/^<(command-|local-command|bash-|task-notification|system-reminder)/.test(c) : Array.isArray(c) && c.some((x) => x && (x.type === 'text' || x.type === 'image')))) state.prompts[d.uuid] = { t, p: where, s: d.sessionId };
    return;
  }
  if (d.type !== 'assistant' || !d.message.usage || d.isApiErrorMessage) return;
  const msg = d.message, u = msg.usage;
  const model = msg.model || 'sconosciuto';
  if (model === '<synthetic>') return;
  for (const b of Array.isArray(msg.content) ? msg.content : []) if (b && b.type === 'tool_use' && b.id && !state.tools[b.id]) state.tools[b.id] = { t, n: String(b.name || '?').slice(0, 80), p: where, s: d.sessionId, m: model, sub: d.isSidechain ? 1 : undefined };
  const key = (msg.id || d.uuid) + ':' + (d.requestId || '');
  const cc = u.cache_creation || {};
  const cTot = u.cache_creation_input_tokens || 0;
  const c1 = cc.ephemeral_1h_input_tokens || 0;
  const c5 = cc.ephemeral_5m_input_tokens != null ? cc.ephemeral_5m_input_tokens : Math.max(0, cTot - c1);
  const prev = state.claude[key];
  // la stessa risposta occupa più righe (una per blocco): vale la più completa
  if (prev && prev.o > (u.output_tokens || 0)) return;
  const txt = (v) => (typeof v === 'string' && v ? v.slice(0, 80) : undefined);
  state.claude[key] = {
    t: prev ? Math.min(prev.t, t) : t, m: model,
    i: u.input_tokens || 0, o: u.output_tokens || 0, c5, c1, r: u.cache_read_input_tokens || 0,
    th: (u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0,
    ws: (u.server_tool_use && u.server_tool_use.web_search_requests) || 0,
    sp: u.speed === 'fast' ? 'fast' : undefined,
    geo: u.inference_geo === 'us' ? 'us' : undefined,
    p: where, s: d.sessionId, sub: d.isSidechain ? 1 : undefined,
    ef: txt(d.effort), sk: txt(d.attributionSkill), br: txt(d.gitBranch), en: txt(d.entrypoint)
  };
}

function parseCodexLine(line, st, file) {
  if (!(line.includes('token_count') || line.includes('turn_context') || line.includes('session_meta'))) return;
  let d; try { d = JSON.parse(line); } catch { parseErrors.codex++; return; }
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
      const st = state.claudeFiles[rel] || (state.claudeFiles[rel] = { offset: 0, size: -1, mtime: 0 });
      if (await readNew(f, st, (l) => parseClaudeLine(l, project))) changed = true;
    }
    for (const f of await walk(CODEX_DIR)) {
      const rel = path.relative(CODEX_DIR, f);
      const st = state.codexFiles[rel] || (state.codexFiles[rel] = { offset: 0, size: -1, mtime: 0 });
      let ok = await readNew(f, st, (l) => parseCodexLine(l, st, rel));
      if (st.reset) {
        state.codex = state.codex.filter((e) => e.f !== rel);
        st.last = null; st.reset = false; st.offset = 0; st.size = -1;
        await readNew(f, st, (l) => parseCodexLine(l, st, rel));
      }
      if (ok) changed = true;
    }
    if (await readPassiveOfficial()) changed = true;
    if (changed) {
      state.codex.sort((a, b) => a.t - b.t);
      state.codexLimits.sort((a, b) => a.t - b.t);
      state.codexLimits = state.codexLimits.filter((x, i, l) => !i || x.t !== l[i - 1].t || x.su !== l[i - 1].su || x.pu !== l[i - 1].pu);
      saveCacheSoon();
    }
  } catch (e) {
    console.error('Errore scansione:', e.message);
  } finally { scanning = false; }
  if (scanAgain) { scanAgain = false; return (await scan()) || changed; }
  return changed;
}

let saveTimer = null;
function saveCacheNow() {
  clearTimeout(saveTimer); saveTimer = null;
  safe.backup(CACHE_FILE, query.dayKey(Date.now()), 5);
  safe.writeAtomic(CACHE_FILE, JSON.stringify(state));
}
function saveCacheSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { try { saveCacheNow(); } catch (e) { safe.notice('critical', 'Archivio non salvato: ' + e.message); } }, 10000);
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
    officialHistory = fs.readFileSync(LIMITS_HISTORY, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((s) => s && s.t).sort((a, b) => a.t - b.t);
  } catch { officialHistory = []; }
}
loadOwnHistory();

function addOfficial(snap) {
  if (!snap || !snap.t || (snap.fh == null && snap.sd == null)) return false;
  const dup = officialHistory.find((s) => Math.abs(s.t - snap.t) < 60e3);
  if (dup) {
    let upd = false;
    for (const k of ['fhReset', 'sdReset', 'fh', 'sd']) if (dup[k] == null && snap[k] != null) { dup[k] = snap[k]; upd = true; }
    if (upd) safe.writeAtomic(LIMITS_HISTORY, officialHistory.map((s) => JSON.stringify(s)).join('\n') + '\n');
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
let routinesCache = { m: -1, v: null };
function readRoutines() {
  let m = 0; try { m = fs.statSync(ROUTINES_FILE).mtimeMs; } catch { /* */ }
  if (routinesCache.m === m && m) return routinesCache.v;
  const f = safe.readJSON(ROUTINES_FILE, { fallback: null, label: 'Routine', recover: true, valid: (v) => isObj(v) && Array.isArray(v.routines) });
  const list = [];
  for (const [n, r] of (f ? f.routines : []).entries()) {
    // i file scritti a mano prima dell'editor: scopo descritto a parole, id facoltativo
    const x = { id: String(r.id || 'r' + n).replace(/[^\w.-]/g, '_').slice(0, 60), ...r, opensWindow: r.opensWindow != null ? !!r.opensWindow : /5 ore|finestr|window/i.test(r.purpose || '') };
    try { list.push({ ...cfg.validateRoutines([{ ...x, id: String(x.id).replace(/[^\w.-]/g, '_').slice(0, 60) }])[0] }); } catch (e) { safe.notice('warning', `Routine "${String(r.name).slice(0, 40)}" ignorata: ${e.message}`); }
  }
  try { m = fs.statSync(ROUTINES_FILE).mtimeMs; } catch { /* */ }
  routinesCache = { m, v: { updatedAt: f && f.updatedAt ? Date.parse(f.updatedAt) : null, routines: list } };
  return routinesCache.v;
}
function saveRoutines(list) {
  const clean = cfg.validateRoutines(list);
  safe.backup(ROUTINES_FILE, stamp(), 10);
  safe.writeAtomic(ROUTINES_FILE, JSON.stringify({ updatedAt: new Date().toISOString(), routines: clean }, null, 2));
  routinesCache.m = -1;
}
function runsOf(r, from, count, until) { return r.local ? cron.nextLocal(r.local, from, count, until) : cron.next(r.cron, from, count, until); }
function routinesInfo(now) {
  const f = readRoutines();
  const d0 = dayStart(dayKey(now)), d1 = dayStart(dayKey(d0 + 26 * H));
  const list = f.routines.map((r) => ({ ...r, modelName: prettyModel(r.model), next: r.enabled ? runsOf(r, now, 1)[0] || null : null, today: r.enabled ? runsOf(r, d0, 24, d1) : [], lastFiredAt: r.lastFiredAt ? Date.parse(r.lastFiredAt) : null }));
  // finestre da 5 ore previste oggi: confermate solo da una prova (esecuzione nota o rilevazione ufficiale)
  const windows = [];
  for (const r of list.filter((x) => x.enabled && x.opensWindow)) for (const t of r.today) {
    const end = t + 5 * H;
    const proof = (r.lastFiredAt && r.lastFiredAt >= t - 5 * MIN && r.lastFiredAt < t + H) || officialHistory.some((s) => s.fh > 0 && s.t >= t && s.t < Math.min(end, t + 4 * H));
    windows.push({ start: t, end, by: r.name, confirmed: !!proof });
  }
  windows.sort((a, b) => a.start - b.start);
  return { updatedAt: f.updatedAt, list, windows };
}

// ---------------------------------------------------------------- import export web
const estTokens = (chars) => Math.round(chars / 4);
// Si conservano titolo (serve ad assegnare l'area), date e dimensioni. Mai il testo.
function summarizeConversations(source, convs) {
  const rows = [], models = {};
  let conversations = 0, userMsgs = 0, aiMsgs = 0, textTok = 0, ctxTok = 0, first = null, last = null, n = 0;
  for (const c of convs) {
    const msgs = c.msgs.filter((m) => m.t && m.text != null).sort((a, b) => a.t - b.t);
    if (!msgs.length) continue;
    conversations++;
    const id = 'w' + (n++);
    let ctx = 0; const perDay = {};
    for (const m of msgs) {
      const tok = estTokens(m.text.length);
      const day = perDay[dayKey(m.t)] || (perDay[dayKey(m.t)] = { id, t: m.t, user: 0, ai: 0, ctx: 0, model: null });
      if (m.role === 'user') { userMsgs++; day.user++; } else { aiMsgs++; day.ai++; day.ctx += ctx + tok; ctxTok += ctx + tok; if (m.model) { models[m.model] = (models[m.model] || 0) + 1; day.model = m.model; } }
      ctx += tok; textTok += tok; day.t = m.t;
      if (!first || m.t < first) first = m.t;
      if (!last || m.t > last) last = m.t;
    }
    const title = String(c.title || '(senza titolo)').slice(0, 160);
    for (const r of Object.values(perDay)) rows.push({ ...r, title });
  }
  return { v: 2, source, importedAt: Date.now(), conversations, userMsgs, aiMsgs, textTok, ctxTok, first, last, rows, models: Object.entries(models).map(([m, k]) => ({ m, n: k })).sort((a, b) => b.n - a.n) };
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
const MAX_IMPORT = 512 * 1024 * 1024;
const unzip = (args, max) => new Promise((resolve, reject) => execFile('unzip', args, { maxBuffer: max }, (err, out) => (err ? reject(new Error(/maxBuffer/.test(err.message) ? 'Il contenuto dello zip è troppo grande' : 'Zip non leggibile')) : resolve(out))));
async function processImport(file) {
  let convs = [], source = null;
  const take = (raw) => { const p = parseExport(JSON.parse(raw)); if (source && source !== p.source) throw new Error('Lo zip mescola fonti diverse'); source = p.source; convs = convs.concat(p.convs); };
  if (file.endsWith('.zip')) {
    const names = (await unzip(['-Z1', file], 16e6)).split('\n').filter((n) => /(^|\/)conversations(-\d+)?\.json$/.test(n));
    if (!names.length) throw new Error('Nello zip non trovo conversations.json');
    for (const n of names) take(await unzip(['-p', file, n.replace(/[[\]*?\\]/g, '\\$&')], MAX_IMPORT));
  } else take(await fsp.readFile(file, 'utf8'));
  const summary = summarizeConversations(source, convs);
  safe.writeAtomic(path.join(IMPORTS, `${source}-summary.json`), JSON.stringify(summary));
  loadImports();
  return summary;
}

// ---------------------------------------------------------------- registro degli eventi
// Un solo elenco di eventi da cui derivano TUTTI i totali: così i numeri coincidono ovunque.
function weekBoundsAt(t) {
  let end = config.claudeWeekAnchor;
  if (!end) {
    const d = new Date(t);
    d.setHours(config.weekResetHour ?? 14, 0, 0, 0);
    d.setDate(d.getDate() + ((config.weekResetDay ?? 4) - d.getDay() + 7) % 7);
    end = d.getTime();
  }
  end += Math.ceil((t - end) / WEEK) * WEEK;
  if (end <= t) end += WEEK;
  return { start: end - WEEK, end };
}
// reset usati a metà settimana: azzerano il consumo, la scadenza della settimana resta la stessa
const usedResets = () => config.usedResets.map((o) => Date.parse(o.at)).sort((a, b) => a - b);
const lastReset = (t) => usedResets().filter((r) => r <= t).pop() || 0;
const cycleStart = (t) => Math.max(weekBoundsAt(t).start, lastReset(t));
// la finestra dura 5 ore dal primo messaggio; dove esiste un reset ufficiale osservato si usa quello
function blocks(recs) {
  const seen = officialHistory.filter((s) => s.fhReset).sort((a, b) => a.fhReset - b.fhReset), resets = usedResets();
  const out = [];
  let cur = null;
  for (const r of recs) {
    if (!cur || r.t >= cur.end) {
      const rs = lastReset(r.t);
      // un orario letto prima del reset non vale per le finestre aperte dopo, e viceversa
      const snap = seen.find((s) => r.t >= s.fhReset - 5 * H && r.t < s.fhReset && lastReset(s.t) === rs), k = snap && snap.fhReset;
      const d = new Date(r.t); d.setMinutes(0, 0, 0);
      const start = Math.max(k ? k - 5 * H : d.getTime(), cur ? cur.end : 0, rs);
      const cut = resets.find((x) => x > r.t), end = k || (start === rs ? d.getTime() : start) + 5 * H;
      cur = { start, end: cut ? Math.min(end, cut) : end, official: !!k, tok: 0, cost: 0, n: 0, first: r.t, last: r.t };
      out.push(cur);
    }
    cur.tok += r.tok; cur.cost += r.cost || 0; cur.n++; cur.last = r.t;
  }
  return out;
}
function lower(list, t) { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t < t) lo = m + 1; else hi = m; } return lo; }
function sumBetween(list, a, b, f) { let c = 0; for (let k = lower(list, a); k < list.length && list[k].t < b; k++) c += f(list[k]); return c; }
const monthStart = (day, t) => { const d = new Date(t), mk = (y, m) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate())).getTime(); const s = mk(d.getFullYear(), d.getMonth()); return s <= t ? s : mk(d.getFullYear(), d.getMonth() - 1); };
function nextMonthly(day, now) {
  if (!day) return null;
  const d = new Date(now);
  const mk = (y, m) => { const last = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(day, last)).getTime(); };
  const prevT = monthStart(day, now), p = new Date(prevT);
  const t = mk(p.getFullYear(), p.getMonth() + 1);
  return { next: t, prev: prevT, daysLeft: Math.round((t - dayStart(dayKey(now))) / DAY), periodDays: Math.round((t - prevT) / DAY) };
}
function billingDays() {
  return {
    claude: config.claudeBillingDay || (account.claude && account.claude.subscriptionCreatedAt ? new Date(account.claude.subscriptionCreatedAt).getDate() : null),
    chatgpt: config.chatgptBillingDay || (account.chatgpt && account.chatgpt.subscriptionStart ? new Date(account.chatgpt.subscriptionStart).getDate() : null)
  };
}

function buildEvents(now) {
  const PR = prices(), bill = billingDays();
  const areaMemo = new Map(), area = (p) => { if (!areaMemo.has(p)) areaMemo.set(p, areaOf(p)); return areaMemo.get(p); };
  const mk = (provider, r, extra) => {
    const c = PR.cost(provider, r, r.t);
    const cw = (r.c5 || 0) + (r.c1 || 0), ctx = r.i + cw + r.r;
    return { t: r.t, d: dayKey(r.t), m: pricingLib.norm(r.m), p: r.p, area: area(r.p), s: r.s, tok: ctx + r.o, cost: c ? c.total : null, n: 1, i: r.i, o: r.o, cw, r: r.r, ci: c ? c.ci : 0, co: c ? c.co : 0, ccw: c ? c.cw : 0, cr: c ? c.cr : 0, cs: c ? c.cs : 0, q: 'log', exact: true, ...extra(ctx) };
  };
  const claude = Object.values(state.claude).map((r) => mk('claude', r, (ctx) => ({ src: 'claude', surface: 'code', th: r.th || 0, ctx, sub: r.sub, effort: r.ef, skill: r.sk, branch: r.br, entry: r.en, sp: r.sp }))).sort((a, b) => a.t - b.t);
  const codex = state.codex.map((e) => mk('openai', { ...e, c5: 0, c1: 0 }, (ctx) => ({ src: 'chatgpt', surface: 'codex', th: e.rs || 0, ctx: e.ctx || ctx, win0: e.win })));
  const bl = blocks(claude);
  let k = 0;
  for (const e of claude) { while (k < bl.length - 1 && e.t >= bl[k].end) k++; e.win = 'c' + bl[k].start; }

  // ---- storico ricostruito: giorni le cui trascrizioni sono state cancellate
  const cutoff = dayKey(now - cleanupDays() * DAY);
  const sc = loadJSON(CLAUDE_STATS, null), perDay = {}, perModel = {};
  const T = { tok: 0, cost: 0, i: 0, o: 0, cw: 0, r: 0 };
  for (const e of claude) {
    const d = perDay[e.d] || (perDay[e.d] = { tok: 0, models: {} });
    d.tok += e.tok; d.models[e.m] = (d.models[e.m] || 0) + e.tok;
    const m = perModel[e.m] || (perModel[e.m] = { tok: 0, cost: 0 }); m.tok += e.tok; m.cost += e.cost || 0;
    T.tok += e.tok; T.cost += e.cost || 0; T.i += e.i; T.o += e.o; T.cw += e.cw; T.r += e.r;
  }
  const share = T.tok ? { i: T.i / T.tok, o: T.o / T.tok, cw: T.cw / T.tok, r: T.r / T.tok } : { i: 0, o: 0.005, cw: 0.025, r: 0.97 };
  const costPerTok = (m) => {
    if (perModel[m] && perModel[m].tok > 1e6 && perModel[m].cost) return perModel[m].cost / perModel[m].tok;
    const p = priceEntry(m);
    return p ? (share.i * p.in + share.o * p.out + share.cw * p.w1 + share.r * p.r) / 1e6 : (T.tok ? T.cost / T.tok : 0);
  };
  const recon = [], coverage = {};
  let ratio = null, ratioSamples = 0;
  if (sc && Array.isArray(sc.dailyModelTokens)) {
    const ratios = [];
    for (const e of sc.dailyModelTokens) { const st = sum(Object.values(e.tokensByModel || {}), (x) => x); if (perDay[e.date] && st > 0 && e.date >= cutoff) ratios.push(perDay[e.date].tok / st); }
    const good = ratios.filter((x) => x > 0.15 && x < 1.5);
    ratioSamples = good.length;
    ratio = median(good) || 0.47; // stats-cache conta due volte le righe della stessa risposta
    const act = Object.fromEntries((sc.dailyActivity || []).map((a) => [a.date, a.messageCount]));
    const est = {}, tpm = [];
    for (const e of sc.dailyModelTokens) {
      const models = {};
      for (const [m, v] of Object.entries(e.tokensByModel || {})) { const n = pricingLib.norm(m); models[n] = (models[n] || 0) + v * ratio; }
      est[e.date] = { models, tok: sum(Object.values(models), (x) => x), q: 'ricostruito' };
      if (act[e.date]) tpm.push(est[e.date].tok / act[e.date]);
    }
    const perMsg = median(tpm), first = sc.dailyModelTokens.length ? pricingLib.norm(Object.keys(sc.dailyModelTokens[0].tokensByModel || {})[0] || '') : '';
    if (perMsg) for (const [d, n] of Object.entries(act)) if (!est[d] && n) est[d] = { models: { 'non specificato': n * perMsg }, tok: n * perMsg, q: 'stima', price: first };
    for (const [d, x] of Object.entries(est)) {
      const ex = perDay[d];
      if (ex && (d >= cutoff || ex.tok >= x.tok)) continue;
      // i log rimasti restano esatti: si aggiunge solo la parte mancante
      const missing = x.tok - (ex ? ex.tok : 0);
      const left = Object.entries(x.models).map(([m, v]) => [m, Math.max(0, v - (ex ? ex.models[m] || 0 : 0))]);
      const tot = sum(left, (v) => v[1]);
      if (missing < 1 || !tot) continue;
      const t = dayStart(d) + 12 * H;
      coverage[d] = x.q;
      for (const [m, v] of left) if (v > 0) { const tok = v / tot * missing; recon.push({ t, d, src: 'claude', surface: 'code', m, p: 'Non attribuito', area: 'none', s: null, tok, cost: tok * costPerTok(m === 'non specificato' ? x.price || 'claude-opus-4-8' : m), n: 0, q: x.q, exact: false }); }
    }
  }
  // ---- chat web importate (token stimati, senza prezzo)
  const web = [];
  for (const [src, imp] of Object.entries(imports)) for (const r of imp.rows || []) web.push({ t: r.t, d: dayKey(r.t), src, surface: 'web', m: r.model ? pricingLib.norm(r.model) : 'chat web', p: 'Chat web', area: area(r.title), s: `${src}-${r.id}`, title: r.title, tok: r.ctx, cost: null, n: r.ai, q: 'stima', exact: false });

  // ---- settimane e finestre di Codex (dai suoi limiti ufficiali)
  const lim = state.codexLimits;
  const xWeeks = {}, x5 = {};
  for (const s of lim) {
    if (s.sr != null) { const key = Math.round(s.sr / 3600), w = xWeeks[key] || (xWeeks[key] = { end: s.sr * 1000, start: s.sr * 1000 - (s.sw || 10080) * MIN, max: 0, snaps: 0, lastAt: 0 }); w.max = Math.max(w.max, s.su || 0); w.snaps++; w.lastAt = s.t; }
    if (s.pr != null) { const key = Math.round(s.pr / 600), w = x5[key] || (x5[key] = { end: s.pr * 1000, start: s.pr * 1000 - (s.pw || 300) * MIN, max: 0 }); w.max = Math.max(w.max, s.pu || 0); }
  }
  const xw = Object.values(xWeeks).sort((a, b) => a.end - b.end), xf = Object.values(x5).sort((a, b) => a.end - b.end);
  for (const e of codex) {
    const w = xw.find((x) => e.t >= x.start && e.t < x.end), f = xf.find((x) => e.t >= x.start - MIN && e.t < x.end);
    if (w) e.week = 'x' + w.start; if (f) e.win = 'x' + f.start;
  }
  for (const e of [...claude, ...recon]) e.week = 'c' + weekBoundsAt(e.t).start;
  const all = [...claude, ...recon, ...codex, ...web].sort((a, b) => a.t - b.t);
  for (const e of all) { const day = bill[e.src]; if (day) e.period = (e.src === 'claude' ? 'c' : 'x') + monthStart(day, e.t); }

  // ---- messaggi scritti e strumenti usati: solo conteggi
  const bySession = new Map();
  const side = [];
  const winOf = (t) => { const i = bl.findIndex((b) => t >= b.start && t < b.end); return i >= 0 ? 'c' + bl[i].start : null; };
  const common = (x) => ({ t: x.t, d: dayKey(x.t), src: 'claude', surface: 'code', p: x.p, area: area(x.p), s: x.s, week: 'c' + weekBoundsAt(x.t).start, win: winOf(x.t), q: 'log', exact: false });
  for (const x of Object.values(state.prompts)) side.push({ kind: 'prompt', ...common(x) });
  for (const x of Object.values(state.tools)) side.push({ kind: 'tool', tool: x.n, err: x.e, m: pricingLib.norm(x.m), sub: x.sub, ...common(x) });
  return { all: all.concat(side), usage: all, claude, claudeAll: [...claude, ...recon].sort((a, b) => a.t - b.t), codex, recon, web, bl, xw, xf, coverage, cutoff, ratio, ratioSamples, costPerTok, sc };
}

// ---------------------------------------------------------------- versione dell'interfaccia
function uiVersion() {
  let v = 0;
  try { for (const f of fs.readdirSync(PUBLIC)) v = Math.max(v, fs.statSync(path.join(PUBLIC, f)).mtimeMs); } catch { /* */ }
  return Math.round(v);
}
const quant = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); };

let E = null, dataVersion = 0;
function build() {
  const now = Date.now(), today = dayKey(now), d0 = dayStart(today);
  E = buildEvents(now); dataVersion++;
  const { claude: recs, claudeAll, codex, bl, coverage, cutoff } = E;
  const wk = weekBoundsAt(now), cost = (e) => e.cost || 0;

  // ======== peso sui limiti rispetto a Opus 5.5 (crediti per MTok tenuti in locale da Claude Code)
  const credits = (account.claudeCredits && account.claudeCredits.perMTok) || {}, refKey = 'claude-opus-5-5';
  const ref = priceEntry(refKey), weightMemo = {};
  const weight = (m) => { if (!(m in weightMemo)) { const p = priceEntry(m), w = credits[priceKey(m)] && credits[refKey] ? credits[priceKey(m)] / credits[refKey] : null; weightMemo[m] = w && p && ref && p.in ? w * ref.in / p.in : 1; } return weightMemo[m]; };
  const lc = (e) => cost(e) * weight(e.m);

  // ======== calibrazione: quanto vale l'1% del limite. Solo tratti coperti interamente dai log.
  const complete = (a, b) => { for (let t = dayStart(dayKey(a)); t < b; t += DAY) { const k = dayKey(t + 2 * H); if (coverage[k] || k < cutoff) return false; } return true; };
  const calW = [], cal5 = [];
  for (const s of officialHistory) {
    if (s.sd != null && s.sd >= 10 && s.t > now - 120 * DAY) {
      const w = { start: Math.max(s.sdReset ? s.sdReset - WEEK : weekBoundsAt(s.t).start, lastReset(s.t)) };
      if (!complete(w.start, s.t)) continue;
      const c = sumBetween(recs, w.start, s.t, lc);
      if (c > 0) calW.push({ v: c / s.sd, w: cycleStart(s.t), sd: s.sd, c });
    }
    if (s.fh != null && s.fh >= 5 && s.t > now - 120 * DAY) {
      const b = bl.find((x) => x.start <= s.t && s.t < x.end), start = s.fhReset ? Math.max(s.fhReset - 5 * H, lastReset(s.t)) : b && b.start;
      if (start) { const c = sumBetween(recs, start, s.t, lc); if (c > 0) cal5.push(c / s.fh); }
    }
  }
  const vW = calW.map((x) => x.v);
  const perPctW = median(vW), perPct5 = median(cal5);
  const lowW = quant(vW, 0.1), highW = quant(vW, 0.9), low5 = quant(cal5, 0.1), high5 = quant(cal5, 0.9);
  // errore vero: ogni settimana prevista usando solo le altre
  const errs = calW.map((x) => { const o = calW.filter((y) => y.w !== x.w).map((y) => y.v); return o.length ? x.c / median(o) - x.sd : null; }).filter((x) => x != null);
  const accuracy = { samples: calW.length, weeks: new Set(calW.map((x) => x.w)).size, samples5: cal5.length, medianError: errs.length ? median(errs.map(Math.abs)) : null, maxError: errs.length ? Math.max(...errs.map(Math.abs)) : null, points: calW.map((x) => ({ real: x.sd, est: perPctW ? x.c / perPctW : null })) };
  const budgetW = perPctW ? perPctW * 100 : (config.claudeWeeklyBudgetUSD || null), budget5 = perPct5 ? perPct5 * 100 : (config.claude5hBudgetUSD || null);
  // da valore speso a punti percentuali, con forbice
  const toPct = (v, mid, lo, hi, budget) => (mid ? { pct: v / mid, low: v / hi, high: v / lo } : budget ? { pct: v / budget * 100, low: null, high: null } : null);
  const cap = (x) => (x == null ? null : Math.max(0, Math.min(100, x)));
  function measure(base, baseAt, since, mid, lo, hi, budget) {
    const d = toPct(since, mid, lo, hi, budget);
    if (base == null) return d ? { pct: cap(d.pct), low: cap(d.low), high: cap(d.high), raw: d.pct, kind: 'stima', at: null } : { pct: null, low: null, high: null, raw: null, kind: 'assente', at: null };
    if (!d) return { pct: base, low: base, high: null, raw: base, kind: since > 0 ? 'parziale' : 'ufficiale', at: baseAt };
    const p = base + d.pct;
    return { pct: cap(p), low: cap(base + (d.low ?? d.pct)), high: cap(base + (d.high ?? d.pct)), raw: p, kind: d.pct < 0.5 ? 'ufficiale' : 'misto', at: baseAt, base };
  }
  const lastOff = officialHistory[officialHistory.length - 1] || null;
  const weekCost = sumBetween(recs, wk.start, now + 1, cost);
  const cyc = cycleStart(now);
  const inWin = officialHistory.filter((s) => s.sd != null && s.t >= cyc && s.t <= now).pop();
  const week = measure(inWin ? inWin.sd : null, inWin ? inWin.t : null, sumBetween(recs, inWin ? inWin.t : cyc, now + 1, lc), perPctW, lowW, highW, config.claudeWeeklyBudgetUSD);
  const elapsed = (now - cyc) / (wk.end - cyc);
  const projected = elapsed > 0.02 && week.pct != null ? week.raw / elapsed : null;
  // ======== finestra da 5 ore in corso
  const curBlock = (() => {
    const b = bl[bl.length - 1];
    if (!b || now >= b.end) return null;
    const off = officialHistory.filter((s) => s.fh != null && s.t >= b.start && s.t <= now).pop();
    const mins = Math.max(1, (now - b.first) / MIN);
    const m = measure(off ? off.fh : null, off ? off.t : null, sumBetween(recs, off ? off.t : b.start, now + 1, lc), perPct5, low5, high5, config.claude5hBudgetUSD);
    return { start: b.start, end: b.end, official: b.official, tok: b.tok, cost: b.cost, n: b.n, burnTokMin: b.tok / mins, burnCostH: b.cost / (mins / 60), ...m, minutesToFull: budget5 && b.cost > 0 && m.pct != null && m.pct < 100 ? ((100 - m.pct) / 100 * budget5) / (b.cost / mins) : null };
  })();
  const pct5 = (b) => (budget5 ? sumBetween(recs, b.start, b.end, lc) / budget5 * 100 : null);
  const blockHistory = bl.slice(-120).map((b) => ({ id: 'c' + b.start, start: b.start, end: b.end, tok: b.tok, cost: b.cost, n: b.n, pct: pct5(b) }));

  // ======== settimane
  const usage = E.usage, firstEver = usage.length ? usage[0].t : now, firstClaude = claudeAll.length ? claudeAll[0].t : now;
  const weeks = [];
  for (let end = wk.end; end > firstClaude && weeks.length < 60; end -= WEEK) {
    const start = end - WEEK, to = Math.min(end, now + 1);
    const list = claudeAll.slice(lower(claudeAll, start), lower(claudeAll, to));
    // con un reset nel mezzo conta il ciclo dopo; i cicli chiusi dal reset restano in "before"
    const cuts = usedResets().filter((r) => r > start && r < to), from = cuts.length ? cuts[cuts.length - 1] : start;
    const before = cuts.map((r, i) => { const a = i ? cuts[i - 1] : start, o = officialHistory.filter((s) => s.sd != null && s.t > a && s.t < r), l = o.length ? o[o.length - 1] : null; const x = measure(l ? Math.max(...o.map((s) => s.sd)) : null, l ? l.t : null, sumBetween(claudeAll, l ? l.t : a, r, lc), perPctW, lowW, highW, config.claudeWeeklyBudgetUSD); return { from: a, at: r, pct: x.pct, real: l ? Math.max(...o.map((s) => s.sd)) : null, kind: x.kind }; });
    const obs = officialHistory.filter((s) => s.sd != null && s.t > from && s.t <= end);
    const last = obs.length ? obs[obs.length - 1] : null;
    const top = obs.length ? Math.max(...obs.map((s) => s.sd)) : null;
    const m = end === wk.end ? week : measure(top, last ? last.t : null, sumBetween(claudeAll, last ? last.t : from, to, lc), perPctW, lowW, highW, config.claudeWeeklyBudgetUSD);
    const q = list.some((e) => e.q !== 'log') ? 'ricostruito' : 'log';
    weeks.push({ id: 'c' + start, start, end, done: end <= now, tok: sum(list, (e) => e.tok), cost: sum(list, cost), activeDays: new Set(list.map((e) => e.d)).size, src: q, before, real: top, realAt: last ? last.t : null, pct: m.pct, low: m.low, high: m.high, raw: m.raw, kind: m.kind === 'stima' && q !== 'log' ? 'ricostruito' : m.kind });
  }

  // ======== Codex
  const lim = state.codexLimits, lastLim = lim[lim.length - 1] || null;
  const codexLimits = lastLim ? (() => {
    const fr = lastLim.pr ? lastLim.pr * 1000 : null, wr = lastLim.sr ? lastLim.sr * 1000 : null;
    const fs_ = !fr || fr < now, ws_ = !wr || wr < now;
    // dopo il reset il consumo non è noto finché Codex non scrive di nuovo: niente zeri inventati
    return { at: lastLim.t, plan: lastLim.plan, reached: lastLim.reached, credits: lastLim.credits,
      five: { pct: fs_ ? null : lastLim.pu, observed: lastLim.pu, resetsAt: fr, stale: fs_ }, week: { pct: ws_ ? null : lastLim.su, observed: lastLim.su, resetsAt: wr, stale: ws_ } };
  })() : null;

  // ======== live
  const ls = now - 60 * MIN, live = { claude: Array(60).fill(0), codex: Array(60).fill(0), cost: Array(60).fill(0) };
  for (let k = lower(usage, ls); k < usage.length; k++) { const e = usage[k], i = Math.floor((e.t - ls) / MIN); if (!e.exact || i < 0 || i > 59) continue; live[e.src === 'claude' ? 'claude' : 'codex'][i] += e.tok; live.cost[i] += cost(e); }
  const exact = usage.filter((e) => e.exact);
  const lastActivity = exact.length ? exact[exact.length - 1].t : 0;
  const dayList = usage.slice(lower(usage, d0));
  const todayAgg = { tok: sum(dayList, (e) => e.tok), cost: sum(dayList, cost), n: sum(dayList, (e) => e.n), unpriced: dayList.filter((e) => e.cost == null).length };

  // ======== fatturazione e reset
  const bd = billingDays(), billing = { claude: null, chatgpt: null };
  for (const [k, acc, monthly] of [['claude', account.claude, config.subscriptionClaudeMonthly], ['chatgpt', account.chatgpt, config.subscriptionChatGPTMonthly]]) {
    if (!bd[k]) continue;
    const nm = nextMonthly(bd[k], now), list = usage.slice(lower(usage, nm.prev)).filter((e) => e.src === k);
    billing[k] = { day: bd[k], auto: !config[k + 'BillingDay'], ...nm, plan: acc && acc.plan, via: acc && acc.billingType, since: acc && (acc.subscriptionCreatedAt || acc.subscriptionStart), monthly, periodCost: sum(list, cost), periodTok: sum(list, (e) => e.tok), valueRatio: monthly ? sum(list, cost) / monthly : null };
  }
  if (billing.claude) { let n = 0; for (let e = wk.end; e < billing.claude.next; e += WEEK) n++; billing.claude.weeklyResetsLeft = n; }
  const resets = { holds: resetStatus ? resetStatus.holds : null, checkedAt: resetStatus ? resetStatus.checkedAt : null,
    used: config.usedResets.map((o) => ({ name: o.name, at: Date.parse(o.at) })),
    offers: config.resetOffers.map((o) => { const x = Date.parse(o.expires); let n = 0; for (let e = wk.end; e < x; e += WEEK) n++; return { ...o, expiresAt: x, daysLeft: (x - now) / DAY, expired: x < now, weeklyResetsBefore: n }; }) };
  const routines = routinesInfo(now);

  // ======== consigli
  const hoursLeft = (wk.end - now) / H, remaining = week.pct != null ? Math.max(0, 100 - week.pct) : null;
  const planner = { week: { start: wk.start, from: cyc, reset: cyc > wk.start ? cyc : null, end: wk.end, hoursLeft, elapsed, remaining, projected, cost: weekCost, perDayLeft: remaining != null ? remaining / Math.max(hoursLeft / 24, 0.25) : null, budgetLeftUSD: budgetW && remaining != null ? budgetW * remaining / 100 : null, ...week },
    block: curBlock, perPctW, perPct5, lowW, highW, budgetW, budget5, accuracy, lastOfficial: lastOff ? { t: lastOff.t, fh: lastOff.fh, sd: lastOff.sd, src: lastOff.src } : null, advice: [] };
  const A = planner.advice, TP = config.tips;
  const fmtH = (h) => h >= 48 ? `${Math.round(h / 24)} giorni` : h >= 1 ? `${Math.round(h)} ore` : `${Math.round(h * 60)} minuti`;
  const hm = (t) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  if (remaining != null) {
    if (projected > 100 && remaining > 0) { const h = remaining / Math.max(week.raw / Math.max(0.5, (now - cyc) / H), 0.01); if (h < hoursLeft) A.push({ level: 'critical', icon: '⚠', link: '#/limiti', title: `Al ritmo attuale finisci il limite settimanale tra circa ${fmtH(h)}`, body: `Il reset è tra ${fmtH(hoursLeft)}. Dai priorità a ciò che ha una scadenza e rimanda il resto.` }); }
    if (hoursLeft < 40 && remaining > 25) A.push({ level: 'good', icon: '✦', link: '#/limiti', title: `Hai ancora circa il ${Math.round(remaining)}% e il reset è tra ${fmtH(hoursLeft)}`, body: 'Capacità che andrebbe persa: momento giusto per i lavori pesanti.' });
    else if (projected != null && projected < 70 && elapsed > 0.3) A.push({ level: 'good', icon: '✦', link: '#/limiti', title: `Proiezione a fine settimana: ${Math.round(projected)}%`, body: `Puoi permetterti circa il ${Math.round(planner.week.perDayLeft)}% al giorno fino al reset.` });
    else A.push({ level: 'info', icon: '◷', link: '#/limiti', title: `Circa ${Math.round(planner.week.perDayLeft)}% al giorno fino al reset`, body: `Resta il ${Math.round(remaining)}% e mancano ${fmtH(hoursLeft)}.` });
  }
  for (const o of resets.offers.filter((x) => !x.expired)) {
    const body = (week.pct || 0) >= TP.offerUse && hoursLeft > 36 ? 'Adesso conviene: sei quasi al limite e il reset naturale è lontano.' : o.weeklyResetsBefore <= 1 ? 'Ultima settimana utile: se non lo usi entro la scadenza lo perdi.' : `Conviene sopra il ${TP.offerUse}% con più di un giorno e mezzo al reset.`;
    A.push({ level: o.daysLeft < 4 ? 'warning' : 'info', icon: '↺', link: '#/limiti/pianifica', title: `${resets.holds === false ? 'Reset (forse già usato)' : 'Reset gratuito'}: scade tra ${fmtH(o.daysLeft * 24)}`, body });
  }
  if (curBlock && curBlock.minutesToFull != null && curBlock.minutesToFull < (curBlock.end - now) / MIN) A.push({ level: 'warning', icon: '⏱', link: '#/scheda/window/c' + curBlock.start, title: `Sessione da 5 ore: piena tra circa ${Math.round(curBlock.minutesToFull)} minuti`, body: `Si azzera verso le ${hm(curBlock.end)}.` });
  const curW = routines.windows.filter((w) => w.confirmed && w.start <= now && now < w.end).pop();
  if (curW && curW.end - now < 75 * MIN) A.push({ level: 'info', icon: '◔', link: '#/limiti/finestre', title: `La finestra di ${curW.by} chiude tra ${Math.round((curW.end - now) / MIN)} minuti`, body: 'Buon momento per sfruttare il margine residuo.' });
  for (const [k, n] of [['claude', 'Claude'], ['chatgpt', 'ChatGPT']]) if (billing[k] && billing[k].daysLeft <= 3) A.push({ level: 'info', icon: '€', link: '#/spesa/periodi', title: `Rinnovo ${n} tra ${billing[k].daysLeft} giorni`, body: '' });

  const tips = [];
  const usd = (v) => '$' + (v < 10 ? v.toFixed(2).replace('.', ',') : Math.round(v));
  const R30 = query.run(E.all, { from: now - 30 * DAY, filters: { src: ['claude'] } }).total;
  const heavy = query.run(E.all, { from: now - 30 * DAY, by: 'session', filters: { src: ['claude'] }, sort: 'cost' }).rows.filter((r) => r.ctxAvg > TP.heavyCtx);
  const topCost = sum(recs.filter((e) => e.t > now - 30 * DAY && /opus|fable|mythos/.test(e.m)), cost);
  if (heavy.length) tips.push({ level: 'warning', link: '#/progetti/sessioni?ordina=ctxAvg', title: `${heavy.length} sessioni con contesto medio oltre ${Math.round(TP.heavyCtx / 1000)}k token`, body: 'Ogni risposta rilegge tutto lo storico: /clear quando cambi argomento, /compact quando si allunga.' });
  if (R30.cost > 5 && topCost / R30.cost * 100 > TP.topShare) tips.push({ level: 'info', link: '#/modelli/simula', title: `${Math.round(topCost / R30.cost * 100)}% del valore degli ultimi 30 giorni su Opus/Fable`, body: 'Prova nel simulatore quanto libereresti spostando i compiti semplici.' });
  if (R30.cacheHit != null && R30.cacheHit < TP.cacheHit && R30.n > 50) tips.push({ level: 'info', link: '#/modelli/efficienza', title: `Cache al ${Math.round(R30.cacheHit)}% negli ultimi 30 giorni`, body: 'Continuare una sessione riusa il contesto già in cache.' });
  if (R30.ccw > R30.co * 0.8) tips.push({ level: 'info', link: '#/modelli/costo', title: `Scritture in cache: ${usd(R30.ccw)} in 30 giorni`, body: 'Contesti che cambiano spesso o pause oltre l\'ora fanno riscrivere la cache.' });
  if (R30.thShare > TP.thinking) tips.push({ level: 'info', link: '#/modelli/efficienza', title: `${Math.round(R30.thShare)}% dei token in uscita è ragionamento`, body: 'Per richieste meccaniche abbassa lo sforzo.' });
  const doneWeeks = weeks.filter((w) => w.done && w.pct != null && w.kind !== 'ricostruito').slice(0, 8);
  if (doneWeeks.length) { const u = sum(doneWeeks, (w) => 100 - w.pct) / doneWeeks.length; tips.push({ level: u > TP.unused ? 'warning' : 'good', link: '#/limiti/storico', title: `Claude: in media resta inutilizzato il ${Math.round(u)}% della settimana`, body: `Su ${doneWeeks.length} settimane chiuse.` }); }

  // ======== avvisi personalizzati
  const values = { claudeWeek: week.pct, claudeProj: projected, claudeLeft: remaining, claudeHours: hoursLeft, claude5h: curBlock ? curBlock.pct : null, gptWeek: codexLimits ? codexLimits.week.pct : null, gpt5h: codexLimits ? codexLimits.five.pct : null, todayCost: todayAgg.cost, todayTok: todayAgg.tok, weekCost, renewClaude: billing.claude ? billing.claude.daysLeft : null, renewGpt: billing.chatgpt ? billing.chatgpt.daysLeft : null, dataAge: lastOff ? (now - lastOff.t) / H : null };
  const hit = (m, op, v) => values[m] != null && (op === '>=' ? values[m] >= v : values[m] <= v);
  const alerts = config.alerts.filter((a) => a.enabled && hit(a.metric, a.op, a.value) && (!a.metric2 || hit(a.metric2, a.op2, a.value2))).map((a) => ({ id: a.id, name: a.name, level: a.level, value: values[a.metric], metric: a.metric }));

  // ======== curve della settimana
  const cum = (a, b, shift) => {
    const pts = [[a + shift, 0]], cuts = usedResets().filter((r) => r > a && r < b); let c = 0, lastP = 0;
    const drop = (t) => { while (cuts.length && cuts[0] <= t) { const r = cuts.shift() + shift; pts.push([r, perPctW ? c / perPctW : c], [r, 0]); c = 0; } };
    for (let k = lower(recs, a); k < recs.length && recs[k].t < b; k++) { drop(recs[k].t); c += lc(recs[k]); if (recs[k].t - lastP > 20 * MIN) { pts.push([recs[k].t + shift, perPctW ? c / perPctW : c]); lastP = recs[k].t; } }
    drop(Math.min(b, now));
    pts.push([Math.min(b, now) + shift, perPctW ? c / perPctW : c]);
    return pts;
  };
  const weekSeries = { unit: perPctW ? '%' : '$', cur: cum(wk.start, now + 1, 0), prev: cum(wk.start - WEEK, wk.start, WEEK), obs: officialHistory.filter((s) => s.sd != null && s.t >= wk.start).map((s) => [s.t, s.sd]) };
  const blocksToday = bl.filter((b) => b.end > d0 && b.first < d0 + DAY).map((b) => ({ id: 'c' + b.start, start: b.start, end: b.end, first: b.first, last: b.last, cost: b.cost, n: b.n, official: b.official }));

  // ======== elenchi per filtri e colori (ordine stabile nel tempo: primo uso)
  const seen = (f) => { const m = new Map(); for (const e of usage) { const k = f(e); if (k != null && !m.has(k)) m.set(k, e.t); } return [...m.keys()]; };
  const modelMeta = {};
  for (const e of usage) { const m = modelMeta[e.m] || (modelMeta[e.m] = { m: e.m, name: e.src === 'claude' ? prettyModel(e.m) : e.m, src: e.src, n: 0, tok: 0, priced: false, weight: e.src === 'claude' ? weight(e.m) : null }); m.n += e.n; m.tok += e.tok; if (e.cost != null) m.priced = true; }
  for (const m of Object.values(modelMeta)) { const p = prices().entry(m.src === 'claude' ? 'claude' : 'openai', m.m, now); m.price = p ? { in: p.in, out: p.out, r: p.r, w5: p.w5 ?? null, w1: p.w1 ?? null, custom: !!p.custom, long: p.long || null, weight: m.weight } : null; }
  const projects = query.run(E.all, { by: ['project'], sort: 'cost' }).rows.map((r) => ({ p: r.k[0], cost: r.cost, tok: r.tok, last: r.last, first: r.first, sessions: r.sessions, area: r.k[0] === 'Non attribuito' ? 'none' : areaOf(r.k[0]), src: [...new Set(usage.filter((e) => e.p === r.k[0]).map((e) => e.src))] }));
  const daysCount = { log: new Set(), ricostruito: new Set(), stima: new Set() };
  for (const e of usage) if (e.surface !== 'web') (coverage[e.d] ? daysCount[coverage[e.d]] : daysCount.log).add(e.d);

  const files = (dir) => { try { return fs.statSync(dir).mtimeMs; } catch { return null; } };
  const sources = [
    { id: 'claude', name: 'Claude Code', path: CLAUDE_DIR, ok: !!files(CLAUDE_DIR), records: recs.length, files: Object.keys(state.claudeFiles).length, last: recs.length ? recs[recs.length - 1].t : null, first: recs.length ? recs[0].t : null, errors: parseErrors.claude },
    { id: 'stats', name: 'Statistiche di Claude Code', path: CLAUDE_STATS, ok: !!files(CLAUDE_STATS), records: E.sc && E.sc.dailyModelTokens ? E.sc.dailyModelTokens.length : 0, last: files(CLAUDE_STATS) },
    { id: 'limits', name: 'Limiti ufficiali Claude', path: CLAUDE_JSON, ok: officialHistory.length > 0, records: officialHistory.length, last: lastOff ? lastOff.t : null, first: officialHistory.length ? officialHistory[0].t : null, errors: official.error ? 1 : 0 },
    { id: 'codex', name: 'Codex', path: CODEX_DIR, ok: !!files(CODEX_DIR), records: codex.length, files: Object.keys(state.codexFiles).length, last: codex.length ? codex[codex.length - 1].t : null, first: codex.length ? codex[0].t : null, errors: parseErrors.codex },
    { id: 'web-chatgpt', name: 'Chat ChatGPT', path: 'import', ok: !!imports.chatgpt, records: imports.chatgpt ? imports.chatgpt.conversations : 0, last: imports.chatgpt ? imports.chatgpt.last : null },
    { id: 'web-claude', name: 'Chat Claude.ai', path: 'import', ok: !!imports.claude, records: imports.claude ? imports.claude.conversations : 0, last: imports.claude ? imports.claude.last : null }
  ];
  const impOut = {}; for (const [k, v] of Object.entries(imports)) { const { rows, ...rest } = v; impOut[k] = { ...rest, old: !rows }; }
  const pubConfig = Object.fromEntries(cfg.KEYS.map((k) => [k, config[k]]));
  return {
    generatedAt: now, dataVersion, uiVersion: uiVersion(), todayKey: today, firstEver, lastActivity, cutoffDay: cutoff,
    config: { ...pubConfig, weekAnchored: !!config.claudeWeekAnchor, defaults: { tips: cfg.DEFAULTS.tips, thresholds: cfg.DEFAULTS.thresholds } }, metricDefs: cfg.METRICS,
    account, billing, resets, routines, planner, today: todayAgg, alerts, tips, live,
    recent: exact.slice(-40).reverse().map((e) => ({ t: e.t, src: e.src, m: e.m, p: e.p, s: e.s, tok: e.tok, cost: e.cost, ctx: e.ctx, sub: e.sub })),
    claude: { week: { start: wk.start, end: wk.end }, weeks: weeks.slice(0, 40), blockHistory, weekSeries, blocksToday, ratio: E.ratio, ratioSamples: E.ratioSamples, official: { enabled: config.claudeOfficialLimits, latest: officialLatest, history: officialHistory.slice(-300), error: official.error } },
    codex: { limits: codexLimits, weeks: [...E.xw].reverse().slice(0, 30).map((w) => ({ id: 'x' + w.start, ...w })), fiveWindows: [...E.xf].reverse().slice(0, 60).map((w) => ({ id: 'x' + w.start, ...w })), series: lim.slice(-500).map((s) => [s.t, s.pu, s.su]) },
    meta: { models: seen((e) => e.m).map((m) => modelMeta[m]), projects, skills: seen((e) => e.skill), efforts: seen((e) => e.effort), coverage: { log: daysCount.log.size, ricostruito: daysCount.ricostruito.size, stima: daysCount.stima.size }, unpriced: Object.values(modelMeta).filter((m) => !m.priced && m.m !== 'chat web').map((m) => m.m) },
    coverageDays: coverage, imports: impOut, sources, notices: safe.notices
  };
}

// ---------------------------------------------------------------- HTTP + SSE
let summaryCache = null, builtAt = 0;
const clients = new Set();
// Risparmio energetico: se nessuno ha la dashboard aperta, si limita ad archiviare i log
// (lettura incrementale, pochi millisecondi) e non ricalcola statistiche e grafici.
let dirty = true, lastScan = 0;
function ensureSummary() {
  if (dirty || !summaryCache || Date.now() - builtAt > 55e3) {
    summaryCache = build(); builtAt = Date.now(); dirty = false;
    return true;
  }
  return false;
}
function push() { if (!summaryCache) return; const payload = `event: summary\ndata: ${JSON.stringify(summaryCache)}\n\n`; for (const res of clients) res.write(payload); }
async function refresh(forceOfficial) {
  lastScan = Date.now();
  const changed = await scan();
  const off = await fetchOfficial(forceOfficial);
  if (changed || off) dirty = true;
  if (clients.size && ensureSummary()) push();
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };
// il browser non può contattare nient'altro che questo server
const SECURITY = { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-store' };
const okHost = (req) => { const h = (req.headers.host || '').replace(/:\d+$/, ''); return h === 'localhost' || h === '127.0.0.1'; };
const okSite = (req) => !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']) || req.headers['sec-fetch-mode'] === 'navigate';
function sendJSON(res, code, obj, extra) { res.writeHead(code, { ...SECURITY, 'Content-Type': 'application/json', ...extra }); res.end(JSON.stringify(obj)); }
class BadRequest extends Error {}
function readBody(req, limit = 2e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new BadRequest('Dati troppo grandi')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
  });
}
async function readJSONBody(req) { const b = (await readBody(req)).toString() || '{}'; try { return JSON.parse(b); } catch { throw new BadRequest('JSON non valido'); } }
const bad = (f) => { try { return f(); } catch (e) { throw new BadRequest(e.message); } };
const qParam = (url) => { const raw = url.searchParams.get('q') || '{}'; return bad(() => { const q = JSON.parse(raw); if (!isObj(q)) throw new Error('Interrogazione non valida'); return q; }); };
const afterChange = async () => { dirty = true; ensureSummary(); push(); };

const server = http.createServer(async (req, res) => {
  if (!okHost(req) || !okSite(req)) { res.writeHead(403); return res.end('Forbidden'); }
  let url; try { url = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400); return res.end(); }
  const P = url.pathname;
  try {
    if (req.method === 'GET') {
      if (P === '/api/summary') { await scan().then((c) => { if (c) dirty = true; }); ensureSummary(); return sendJSON(res, 200, summaryCache); }
      if (P === '/api/query') { ensureSummary(); const q = qParam(url); const list = Array.isArray(q) ? q : [q]; return sendJSON(res, 200, bad(() => ({ v: dataVersion, ...query.run(E.all, list[0]) }))); }
      if (P === '/api/events') { ensureSummary(); const q = qParam(url); return sendJSON(res, 200, bad(() => ({ v: dataVersion, ...query.list(E.all, q) }))); }
      if (P === '/api/tools') {
        ensureSummary(); const q = qParam(url);
        const r = bad(() => query.run(E.all.filter((e) => e.kind === 'tool').map((e) => ({ ...e, kind: null, n: 1, tok: 0, cost: 0, exact: false, skill: e.tool })), { ...q, by: 'skill', sort: 'n', limit: 100 }));
        const errs = bad(() => query.run(E.all.filter((e) => e.kind === 'tool' && e.err).map((e) => ({ ...e, kind: null, n: 1, tok: 0, cost: 0, exact: false, skill: e.tool })), { ...q, by: 'skill', sort: 'n' }));
        const em = Object.fromEntries(errs.rows.map((x) => [x.k[0], x.n]));
        return sendJSON(res, 200, { v: dataVersion, rows: r.rows.map((x) => ({ name: x.k[0], n: x.n, err: em[x.k[0]] || 0 })) });
      }
      if (P === '/api/export') return sendJSON(res, 200, { app: 'ai-usage-monitor', exportedAt: new Date().toISOString(), config: Object.fromEntries(cfg.KEYS.map((k) => [k, config[k]])), routines: readRoutines().routines }, { 'Content-Disposition': 'attachment; filename="ai-usage-monitor-impostazioni.json"' });
      if (P === '/api/stream') {
        res.writeHead(200, { ...SECURITY, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        res.write('retry: 3000\n\n');
        clients.add(res);
        const ping = setInterval(() => res.write(`event: ping\ndata: ${Date.now()}\n\n`), 15000);
        req.on('close', () => { clearInterval(ping); clients.delete(res); });
        ensureSummary();
        res.write(`event: summary\ndata: ${JSON.stringify(summaryCache)}\n\n`);
        return;
      }
      const p = P === '/' ? '/index.html' : bad(() => decodeURIComponent(P));
      const file = path.join(PUBLIC, path.normalize(p));
      if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
      let data = await fsp.readFile(file).catch(() => null);
      if (!data) { res.writeHead(404, SECURITY); return res.end('Not found'); }
      // l'HTML chiede CSS e JS con la versione nel nome: nessuna cache può servire file vecchi
      if (file.endsWith('index.html')) { const v = uiVersion(); data = Buffer.from(data.toString().replace(/(src|href)="([\w-]+\.(?:js|css|svg))"/g, `$1="$2?v=${v}"`)); }
      res.writeHead(200, { ...SECURITY, 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      return res.end(data);
    }
    if (req.method !== 'POST') { res.writeHead(405, SECURITY); return res.end(); }
    if (req.headers['x-dashboard'] !== '1') { res.writeHead(403, SECURITY); return res.end('Forbidden'); } // anti-CSRF
    if (P === '/api/config') { const body = await readJSONBody(req); bad(() => setConfig(body)); await afterChange(); if ('claudeOfficialLimits' in body) refresh(true).catch(() => {}); return sendJSON(res, 200, { ok: true, config: summaryCache.config }); }
    if (P === '/api/ui') { // preferenze e disposizione: unione, senza ricalcolare nulla
      const body = await readJSONBody(req);
      const ui = bad(() => cfg.validate({ ui: { layouts: { ...config.ui.layouts, ...(body.layouts || {}) }, prefs: { ...config.ui.prefs, ...(body.prefs || {}) } } }).ui);
      for (const g of ['layouts', 'prefs']) for (const k of Object.keys(ui[g])) if (body[g] && body[g][k] === null) delete ui[g][k];
      config.ui = ui; saveConfig(); if (summaryCache) summaryCache.config.ui = ui;
      return sendJSON(res, 200, { ok: true });
    }
    if (P === '/api/routines') { const body = await readJSONBody(req); bad(() => saveRoutines(body.routines)); await afterChange(); return sendJSON(res, 200, { ok: true }); }
    if (P === '/api/restore') {
      const body = await readJSONBody(req);
      if (body.app !== 'ai-usage-monitor' || !isObj(body.config)) throw new BadRequest('Non è un file di impostazioni di AI Usage Monitor');
      bad(() => { cfg.validate(body.config); if (body.routines) cfg.validateRoutines(body.routines); });
      bad(() => setConfig(body.config)); if (body.routines) bad(() => saveRoutines(body.routines));
      await afterChange(); return sendJSON(res, 200, { ok: true });
    }
    if (P === '/api/refresh') { dirty = true; await refresh(true); return sendJSON(res, 200, { ok: true }); }
    if (P === '/api/notices/clear') { safe.notices.length = 0; await afterChange(); return sendJSON(res, 200, { ok: true }); }
    if (P === '/api/import') {
      const name = path.basename(url.searchParams.get('name') || 'export.json').replace(/[^\w.\-]/g, '_');
      if (!/\.(zip|json)$/i.test(name)) throw new BadRequest('Carica il file .zip dell\'export o conversations.json');
      if (Number(req.headers['content-length']) > MAX_IMPORT) throw new BadRequest('File troppo grande (massimo 512 MB)');
      const dest = path.join(IMPORTS, Date.now() + '-' + name.toLowerCase());
      try {
        await new Promise((resolve, reject) => {
          let size = 0; const ws = fs.createWriteStream(dest, { mode: 0o600 });
          req.on('data', (c) => { size += c.length; if (size > MAX_IMPORT) { ws.destroy(); req.destroy(); reject(new BadRequest('File troppo grande (massimo 512 MB)')); } });
          req.on('aborted', () => { ws.destroy(); reject(new BadRequest('Caricamento interrotto')); });
          req.pipe(ws); ws.on('finish', resolve); ws.on('error', reject); req.on('error', reject);
        });
        const s = await processImport(dest).catch((e) => { throw new BadRequest(e instanceof SyntaxError ? 'Il file non è un JSON valido' : e.message); });
        await afterChange();
        return sendJSON(res, 200, { ok: true, source: s.source, conversations: s.conversations });
      } finally { fsp.unlink(dest).catch(() => {}); } // il file caricato non si conserva
    }
    if (P === '/api/import/delete') {
      const src = url.searchParams.get('source');
      if (src === 'chatgpt' || src === 'claude') await fsp.unlink(path.join(IMPORTS, `${src}-summary.json`)).catch(() => {});
      loadImports(); await afterChange();
      return sendJSON(res, 200, { ok: true });
    }
    res.writeHead(404, SECURITY); res.end();
  } catch (e) {
    if (res.headersSent) return res.end();
    if (!(e instanceof BadRequest)) console.error(e);
    sendJSON(res, e instanceof BadRequest ? 400 : 500, { error: e.message });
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
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `La porta ${PORT} è già in uso: forse AI Usage Monitor è già aperto. Per usarne un'altra: PORT=4318 npm start` : e.message);
    process.exit(1);
  });
  server.listen(PORT, '127.0.0.1', () => {
    const u = `http://localhost:${PORT}`;
    console.log(`\n  AI Usage Monitor → ${u}\n`);
    if (process.argv.includes('--open')) execFile('open', [u]);
  });
})();
const bye = () => { try { saveCacheNow(); } catch { /* */ } process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
