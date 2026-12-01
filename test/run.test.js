'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const cron = require('../lib/cron'), pricing = require('../lib/pricing'), cfg = require('../lib/config'), query = require('../lib/query');
const book = require('../pricing.json');

test('cron: passo nullo, campi errati, domenica 7, mensile', () => {
  for (const x of ['*/0 * * * *', '99 * * * *', '* * * *', 'a b c d e', '5-1 * * * *']) assert.throws(() => cron.parse(x));
  assert.equal(new Date(cron.next('0 6 * * 7', Date.UTC(2026, 10, 30))[0]).getUTCDay(), 0);
  assert.equal(new Date(cron.next('0 6 1 * *', Date.UTC(2026, 10, 30))[0]).toISOString(), '2026-12-01T06:00:00.000Z');
});
test('prezzi: calcolo a mano, fasce, modelli sconosciuti, regole con data', () => {
  const P = pricing.make(book);
  assert.ok(Math.abs(P.cost('claude', { m: 'claude-opus-5-5', i: 50000, o: 15000, r: 0, c5: 0, c1: 0 }).total - 0.5) < 1e-9); // esempio della pagina prezzi Anthropic
  assert.ok(Math.abs(P.cost('claude', { m: 'claude-opus-5-5', i: 10000, o: 15000, r: 40000, c5: 0, c1: 0 }).total - 0.348) < 1e-9);
  assert.ok(Math.abs(P.cost('claude', { m: 'claude-haiku-5-5', i: 0, o: 0, r: 200000, c5: 0, c1: 0 }).total - 0.01) < 1e-9);
  assert.ok(Math.abs(P.cost('openai', { m: 'gpt-6-sol', i: 1e5, o: 1e4, r: 1e5 }).total - (0.2 + 0.1 + 0.02)) < 1e-9);
  assert.ok(Math.abs(P.cost('openai', { m: 'gpt-6-sol', i: 2e5, o: 1e4, r: 1e5 }).total - (0.8 + 0.15 + 0.04)) < 1e-9);
  for (const m of ['claude-opus-4-9', 'gpt-6-sol-mini', 'gpt-6']) assert.equal(P.cost(m.startsWith('gpt') ? 'openai' : 'claude', { m, i: 1, o: 1, r: 0 }), null);
  const R = pricing.make(book, [{ provider: 'openai', match: 'gpt-6-sol', from: '2026-12-01', in: 1, out: 1, r: 1 }]);
  assert.equal(R.entry('openai', 'gpt-6-sol', Date.parse('2026-11-01')).in, 2);
  assert.equal(R.entry('openai', 'gpt-6-sol', Date.parse('2026-12-02')).in, 1);
});
test('configurazione: rifiuta i valori dannosi, ripara quella rovinata', () => {
  for (const p of [{ areas: [] }, { areas: 'x' }, { thresholds: { warn: 90, serious: 50 } }, { views: [{ id: 'a', name: 'a', hash: 'javascript:alert(1)' }] }, { alerts: [{ id: 'a', name: 'a', metric: 'constructor', op: '>=', value: 1 }] }, { dashboards: [{ id: 'a', name: 'b', widgets: [{ id: 'w', title: 't', type: 'bars', metric: 'cost', by: '__proto__' }] }] }]) assert.throws(() => cfg.validate(p));
  const l = cfg.load({ areas: [], subscriptionClaudeMonthly: 33 });
  assert.ok(l.config.areas.length && l.config.subscriptionClaudeMonthly === 33 && l.repaired.length === 1);
  const c = cfg.load({ areas: [{ id: 'a', name: 'A', keywords: [] }], projectAreas: { X: 'sparita' }, defaultArea: 'boh' }).config;
  assert.deepEqual(c.projectAreas, {}); assert.equal(c.defaultArea, 'a');
});
test('interrogazioni: totali uguali per ogni raggruppamento, prezzo mancante non vale zero', () => {
  const ev = Array.from({ length: 300 }, (_, i) => ({ t: 1.79e12 + i * 36e5, d: query.dayKey(1.79e12 + i * 36e5), src: i % 2 ? 'claude' : 'chatgpt', surface: 'code', area: 'a' + i % 3, p: 'p' + i % 5, m: 'm' + i % 4, s: 's' + i % 7, tok: 10 + i, cost: i % 4 === 0 ? null : i / 10, n: 1, i: 10, o: i, cw: 0, r: 0, th: 0, ci: 0, co: 0, ccw: 0, cr: 0, cs: 0, ctx: 10, q: 'log', exact: true }));
  const tot = query.run(ev, {}).total;
  for (const d of ['day', 'area', 'project', 'model', 'session', 'src', 'dow', 'hour', 'month', 'isoweek']) { const r = query.run(ev, { by: d }).rows; assert.equal(r.reduce((a, x) => a + x.tok, 0), tot.tok, d); assert.ok(Math.abs(r.reduce((a, x) => a + (x.cost || 0), 0) - tot.cost) < 1e-6, d); }
  assert.equal(query.run(ev, { filters: { model: ['m0'] } }).total.cost, null);
  assert.equal(query.run(ev, { filters: { area: ['!a0'] } }).total.n, 200);
  assert.throws(() => query.run(ev, { by: 'constructor' }));
});

// ---- server vero su una casa finta, con dati inventati
let home, proc; const PORT = 4391, U = `http://127.0.0.1:${PORT}`;
const line = (o) => JSON.stringify(o) + '\n';
const ans = (id, t, o, extra = {}) => line({ type: 'assistant', uuid: id + t, requestId: 'r' + id, timestamp: new Date(t).toISOString(), sessionId: 's1', cwd: path.join(home, 'Desktop', 'Demo'), message: { id, model: 'claude-opus-5-5', content: [], usage: { input_tokens: 1000, output_tokens: o, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...extra } } });
const start = () => new Promise((res, rej) => { proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, HOME: home, AIUD_DATA: path.join(home, 'data'), PORT: String(PORT) } }); proc.stdout.on('data', (d) => /→/.test(d) && res()); proc.on('exit', (c) => c && rej(new Error('uscita ' + c))); proc.stderr.on('data', () => {}); });
const stop = () => new Promise((r) => { proc.removeAllListeners('exit'); proc.on('exit', r); proc.kill(); });
const get = async (p, q) => { const r = await fetch(U + p + (q ? '?q=' + encodeURIComponent(JSON.stringify(q)) : '')); return { s: r.status, j: await r.json().catch(() => null) }; };
const post = async (p, b, h = { 'X-Dashboard': '1' }) => { const r = await fetch(U + p, { method: 'POST', headers: h, body: JSON.stringify(b) }); return { s: r.status, j: await r.json().catch(() => null) }; };
const file = () => path.join(home, '.claude', 'projects', '-Users-x-Desktop-Demo', 'a.jsonl');
before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'aium-')); fs.mkdirSync(path.dirname(file()), { recursive: true });
  const t = Date.now() - 2 * 36e5;
  fs.writeFileSync(file(), ans('m1', t, 100) + ans('m1', t, 100) + ans('m1', t + 1000, 250) + ans('m2', t + 60000, 500) + line({ type: 'user', uuid: 'u1', timestamp: new Date(t).toISOString(), sessionId: 's1', cwd: path.join(home, 'Desktop', 'Demo'), message: { role: 'user', content: 'SEGRETO-DA-NON-SALVARE' } }) + '{"type":"assistant","rotto');
  await start();
});
after(async () => { await stop(); fs.rmSync(home, { recursive: true, force: true }); });

test('server: deduplica, costo, riga a metà', async () => {
  let r = (await get('/api/query', {})).j.total;
  assert.equal(r.n, 2); assert.equal(r.tok, 2750); assert.ok(Math.abs(r.cost - (2000 * 4 + 750 * 20) / 1e6) < 1e-9); assert.equal(r.prompts, 1);
  fs.writeFileSync(file(), fs.readFileSync(file(), 'utf8').replace('{"type":"assistant","rotto', '') + ans('m3', Date.now(), 10));
  await post('/api/refresh', {}); r = (await get('/api/query', {})).j.total; assert.equal(r.n, 3);
});
test('server: nessun testo delle chat finisce su disco, file privati', async () => {
  await stop(); const dir = path.join(home, 'data');
  for (const f of fs.readdirSync(dir).filter((x) => fs.statSync(path.join(dir, x)).isFile())) { assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes('SEGRETO'), f); assert.equal(fs.statSync(path.join(dir, f)).mode & 0o077, 0, f); }
  await start();
});
test('server: protezioni', async () => {
  assert.equal((await post('/api/config', { subscriptionClaudeMonthly: 1 }, {})).s, 403);
  assert.equal((await fetch(U + '/api/summary', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  for (const p of ['/..%2f..%2fserver.js', '/%2e%2e/server.js', '/%', '/..%5cserver.js']) assert.ok([400, 403, 404].includes((await fetch(U + p)).status), p);
  assert.equal((await get('/api/query', { by: 'boh' })).s, 400); assert.equal((await fetch(U + '/api/query?q={')).status, 400);
  assert.match((await fetch(U + '/')).headers.get('content-security-policy'), /connect-src 'self'/);
  assert.equal((await post('/api/config', { areas: [] })).s, 400); assert.equal((await get('/api/summary')).s, 200);
  assert.equal((await post('/api/routines', { routines: [{ id: 'a', name: 'a', cron: '*/0 * * * *' }] })).s, 400);
});
test('server: reset usato a metà settimana, consumo e finestra ripartono', async () => {
  const before = (await get('/api/summary')).j, t0 = Date.now(), at = t0 - 3600e3;
  assert.equal((await post('/api/config', { usedResets: [{ name: 'x', at: 'boh' }] })).s, 400);
  assert.equal((await post('/api/config', { usedResets: [{ name: 'x', at: new Date(t0 + 864e5).toISOString() }] })).s, 400);
  // letture inventate: 80% prima del reset, 6% dopo; la settimana finisce tra 3 giorni
  const end = t0 + 3 * 864e5, H = path.join(home, 'data', 'claude-limits-history.jsonl');
  await stop();
  fs.writeFileSync(H, [{ t: at - 6e4, src: 'x', fh: 90, fhReset: at + 1800e3, sd: 80, sdReset: end }, { t: t0 - 1000, src: 'x', fh: 40, fhReset: at + 5 * 3600e3, sd: 6, sdReset: end }].map((x) => JSON.stringify(x)).join('\n') + '\n', { mode: 0o600 });
  await start();
  await post('/api/config', { usedResets: [{ name: 'Reset', at: new Date(at).toISOString() }] });
  const s = (await get('/api/summary')).j, w = s.planner.week;
  assert.equal(w.reset, at); assert.equal(w.end, end); assert.equal(w.base, 6); assert.ok(w.pct < 80);
  assert.ok(Math.abs(w.elapsed - (Date.now() - at) / (end - at)) < 0.001);
  const k = s.claude.weeks[0]; assert.equal(k.real, 6); assert.equal(k.before.length, 1); assert.equal(k.before[0].real, 80);
  const bl = s.claude.blockHistory; assert.ok(bl.some((b) => b.end === at) && bl.some((b) => b.start === at && b.end === at + 5 * 3600e3));
  assert.equal(s.planner.block.base, 40);
  assert.ok(before.resets.used.length === 0 && s.resets.used.length === 1);
  await post('/api/config', { usedResets: [] }); assert.equal((await get('/api/summary')).j.planner.week.reset, null);
  await stop(); fs.unlinkSync(H); await start();
});
test('server: recupero di config e archivio rovinati', async () => {
  await post('/api/config', { subscriptionClaudeMonthly: 77 }); await post('/api/config', { subscriptionClaudeMonthly: 78 });
  await stop(); const c = path.join(home, 'data', 'config.json'), k = path.join(home, 'data', 'cache.json');
  fs.writeFileSync(path.join(home, 'data', 'backup', 'config.json.9999'), fs.readFileSync(c)); fs.writeFileSync(c, '{"areas":['); fs.writeFileSync(path.join(home, 'data', 'backup', 'cache.json.9999'), fs.readFileSync(k)); fs.writeFileSync(k, '{"v":5,"cl'); fs.unlinkSync(file());
  await start(); const s = (await get('/api/summary')).j;
  assert.equal(s.config.subscriptionClaudeMonthly, 78); assert.equal((await get('/api/query', {})).j.total.n, 3); assert.ok(s.notices.length >= 2);
});
test('server: import chat, aree ricalcolate dopo, nessun testo', async () => {
  const conv = [{ title: 'Esame di diritto', mapping: { a: { id: 'a', message: { author: { role: 'user' }, content: { parts: ['x'.repeat(400)] }, create_time: Date.now() / 1000 - 50 } }, b: { id: 'b', parent: 'a', message: { author: { role: 'assistant' }, content: { parts: ['TESTOPRIVATO'.repeat(10)] }, create_time: Date.now() / 1000 - 40, metadata: { model_slug: 'gpt-x' } } } }, current_node: 'b' }];
  const r = await fetch(U + '/api/import?name=conversations.json', { method: 'POST', headers: { 'X-Dashboard': '1' }, body: JSON.stringify(conv) }); assert.equal(r.status, 200);
  const w = async () => (await get('/api/query', { filters: { surface: ['web'] }, by: 'area' })).j; let x = await w(); assert.equal(x.rows[0].k[0], 'study'); assert.equal(x.total.cost, null); assert.equal(x.total.tok, 130);
  await post('/api/config', { areas: [{ id: 'z', name: 'Z', keywords: ['diritto'] }] }); x = await w(); assert.equal(x.rows[0].k[0], 'z');
  for (const f of fs.readdirSync(path.join(home, 'data', 'imports'))) assert.ok(!fs.readFileSync(path.join(home, 'data', 'imports', f), 'utf8').includes('TESTOPRIVATO'));
  assert.equal((await fetch(U + '/api/import?name=a.json', { method: 'POST', headers: { 'X-Dashboard': '1' }, body: '{no' })).status, 400);
});
