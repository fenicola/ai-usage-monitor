/* AI Usage Monitor: applicazione. Vanilla JS, nessuna dipendenza. */
(function () {
  'use strict';
  const Ch = window.Charts;
  const esc = Ch.esc;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const MIN = 6e4, H = 36e5, DAY = 864e5, WEEK = 7 * DAY;
  const main = $('#main');
  let S = null, prevS = null, page = null, editing = false;
  const Sfx = window.Sfx || { tick() {}, pop() {}, whoosh() {}, chime() {}, alert() {}, success() {}, isEnabled: () => false, toggle: () => false };

  // ------------------------------------------------------------ formattazione
  const nf0 = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 });
  const nf1 = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
  function fTok(n) {
    n = n || 0;
    if (n >= 1e9) return nf1.format(n / 1e9) + ' Mld';
    if (n >= 1e6) return nf1.format(n / 1e6) + ' M';
    if (n >= 1e3) return nf1.format(n / 1e3) + 'k';
    return nf0.format(n);
  }
  function fUSD(v) {
    v = v || 0;
    if (Math.abs(v) >= 1000) return '$' + nf1.format(v / 1000) + 'k';
    if (Math.abs(v) >= 10) return '$' + nf0.format(v);
    return '$' + v.toFixed(2).replace('.', ',');
  }
  const fPct = (v) => (v == null || isNaN(v) ? '–' : Math.round(v) + '%');
  function fDur(ms) {
    if (ms == null) return '–';
    if (ms <= 0) return 'ora';
    const d = Math.floor(ms / DAY), h = Math.floor((ms % DAY) / H), m = Math.floor((ms % H) / MIN), s = Math.floor((ms % MIN) / 1000);
    if (d) return `${d}g ${h}h`;
    if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
    return `${m}m ${String(s).padStart(2, '0')}s`;
  }
  const fDate = (t, o) => new Date(t).toLocaleDateString('it-IT', o || { day: 'numeric', month: 'short' });
  const fTime = (t) => new Date(t).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const fDT = (t) => new Date(t).toLocaleString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const fDay = (t) => new Date(t).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  function rel(t) {
    if (!t) return 'mai';
    const d = Date.now() - t;
    if (d < 0) return 'tra ' + fDur(-d);
    if (d < MIN) return 'adesso';
    if (d < H) return Math.round(d / MIN) + ' min fa';
    if (d < DAY) return Math.round(d / H) + ' h fa';
    if (d < 2 * DAY) return 'ieri';
    return fDate(t);
  }
  const pad = (n) => String(n).padStart(2, '0');
  const dkey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const dFromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const col = {
    claude: () => css('--claude'), chatgpt: () => css('--chatgpt'), muted: () => css('--axis'), text2: () => css('--text-2'), text3: () => css('--text-3'),
    input: () => css('--s-input'), cw: () => css('--s-cw'), cr: () => css('--s-cr'), out: () => css('--s-out'),
    area: (i) => css('--a' + ((i % 3) + 1)), model: (i) => css('--m' + ((i % 8) + 1)),
    good: () => css('--good'), warning: () => css('--warning'), serious: () => css('--serious'), critical: () => css('--critical')
  };
  function status(p) {
    if (p == null) return { cls: '', label: 'nessun dato', icon: '·', color: col.muted() };
    if (p < 60) return { cls: 'good', label: 'Tranquillo', icon: '●', color: col.good() };
    if (p < 85) return { cls: 'warning', label: 'Occhio', icon: '▲', color: col.warning() };
    if (p < 100) return { cls: 'serious', label: 'Quasi al limite', icon: '◆', color: col.serious() };
    return { cls: 'critical', label: 'Esaurito', icon: '■', color: col.critical() };
  }
  const tipRow = (color, label, value) => `<div class="row"><span>${color ? `<i class="dot" style="background:${color}"></i>` : ''}${esc(label)}</span><span>${value}</span></div>`;
  const legend = (items) => `<div class="legend">${items.map((i) => `<span><i style="background:${i.color}${i.hatch ? ';opacity:.55' : ''}"></i>${esc(i.label)}</span>`).join('')}</div>`;
  const kpi = (l, v, s, extra) => `<div class="kpi ${extra || ''}"><div class="l">${l}</div><div class="v num">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
  function toast(msg) { const t = $('#toast'); t.innerHTML = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3200); }

  // ------------------------------------------------------------ preferenze e layout (salvati nel browser)
  const pref = (k, d) => { try { const v = localStorage.getItem('aiud.pref.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const setPref = (k, v) => localStorage.setItem('aiud.pref.' + k, JSON.stringify(v));
  const getLayout = (p) => { try { return JSON.parse(localStorage.getItem('aiud.layout.' + p)) || {}; } catch { return {}; } };
  const setLayout = (p, l) => localStorage.setItem('aiud.layout.' + p, JSON.stringify(l));

  // ------------------------------------------------------------ API
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dashboard': '1' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Errore ' + r.status);
    return j;
  }
  const saveConfig = (patch) => post('/api/config', patch);

  // ------------------------------------------------------------ dati derivati comuni
  function modelColors() {
    const order = (S.claude.modelsLifetime || []).filter((m) => m.m !== 'storico').map((m) => m.m);
    const map = {};
    order.forEach((m, i) => { map[m] = i < 7 ? col.model(i) : col.muted(); });
    map.storico = col.muted();
    return map;
  }
  function areaColor(id) { const i = S.config.areas.findIndex((a) => a.id === id); return col.area(Math.max(0, i)); }
  function areaName(id) { const a = S.config.areas.find((x) => x.id === id); return a ? a.name : id; }
  function currentWindow() {
    // finestra da 5 ore: quella aperta da una routine (se c'è) o quella stimata dai log
    const now = Date.now();
    const rw = S.routines && S.routines.windows ? S.routines.windows.filter((w) => w.start <= now && now < w.end).pop() : null;
    const b = S.claude.block;
    if (rw && (!b || rw.start <= b.start + 59 * MIN)) return { start: rw.start, end: rw.end, by: rw.by, pct: b ? b.pct : 0, block: b };
    if (b) return { start: b.start, end: b.end, by: null, pct: b.pct, block: b };
    return null;
  }
  const nextRoutineWindow = () => (S.routines && S.routines.windows ? S.routines.windows.find((w) => w.start > Date.now()) : null) || (S.routines ? (() => { const n = S.routines.list.filter((r) => r.enabled && r.next && /5 ore|finestr/i.test(r.purpose)).sort((a, b) => a.next - b.next)[0]; return n ? { start: n.next, by: n.name } : null; })() : null);
  function last30cost() { const lim = Date.now() - 30 * DAY; return S.claude.days.filter((d) => dFromKey(d.d) > lim).reduce((a, d) => a + d.cost, 0); }

  // ------------------------------------------------------------ componenti riusabili
  function gaugeCard(o) {
    const st = status(o.pct);
    const id = 'g' + Math.random().toString(36).slice(2, 8);
    return {
      html: `<div class="gauge">
        <div class="gh"><span class="dot ${o.brand}"></span>${esc(o.title)}</div>
        <div class="gs">${o.sub || '&nbsp;'}</div>
        <div id="${id}"></div>
        <div class="reset">${o.until ? `${o.untilLabel || 'reset tra'} <b data-until="${o.until}">${fDur(o.until - Date.now())}</b>` : (o.noWin || '&nbsp;')}</div>
        <div class="gs">${o.when || '&nbsp;'}</div>
        <span class="status ${st.cls}"><i>${st.icon}</i>${o.statusLabel || st.label}</span>
        ${o.note ? `<span class="itip g-info" data-tip="${esc(o.note)}">i</span>` : ''}
      </div>`,
      mount: () => Ch.gauge(document.getElementById(id), { pct: o.pct, color: st.color, ghost: o.ghost, sub: o.gsub, size: 150 })
    };
  }
  function renderGauges(b, list) {
    const cards = list.map(gaugeCard);
    b.innerHTML = `<div class="gauges">${cards.map((c) => c.html).join('')}</div>`;
    cards.forEach((c) => c.mount());
  }
  function hbars(items, fmt) {
    const max = Math.max(...items.map((i) => i.value), 0) || 1;
    return `<div class="hbars">${items.map((i) => `<div class="hb" title="${esc(i.title || '')}"><div class="name">${i.color ? `<i class="dot" style="background:${i.color}"></i>` : ''}${esc(i.label)}</div><div class="track"><div class="fill" style="width:${(i.value / max) * 100}%;background:${i.color || col.text2()}"></div></div><div class="val">${fmt(i.value, i)}</div></div>`).join('')}</div>`;
  }
  function seg(name, options, cur, onChange) {
    const el = document.createElement('div');
    el.className = 'seg';
    el.innerHTML = options.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('');
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.classList.contains('on')) return;
      $$('button', el).forEach((x) => x.classList.toggle('on', x === b)); // evidenzia il pulsante scelto
      setPref(name, b.dataset.v); Sfx.pop(); onChange(b.dataset.v);
    });
    return el;
  }
  function streaks(values, startKey, endKey) {
    let best = 0, cur = 0;
    for (let t = dFromKey(startKey); t <= dFromKey(endKey); t += DAY) {
      const k = dkey(t + 2 * H);
      if (values[k] > 0) { cur++; best = Math.max(best, cur); } else cur = 0;
    }
    // serie in corso: oggi può essere ancora vuoto
    let now = 0;
    for (let t = dFromKey(endKey); ; t -= DAY) { const k = dkey(t + 2 * H); if (values[k] > 0) now++; else if (k !== endKey) break; if (now > 3000) break; if (t < dFromKey(startKey)) break; }
    return { best, now };
  }
  function importBox(src) {
    const imp = S.imports[src];
    const name = src === 'chatgpt' ? 'ChatGPT' : 'Claude.ai';
    const how = src === 'chatgpt'
      ? 'ChatGPT → Impostazioni → Controlli dati → Esporta dati. Ti arriva una mail con uno .zip.'
      : 'Claude.ai → Impostazioni → Privacy → Esporta dati. Ti arriva una mail con uno .zip.';
    if (imp) {
      return `<div class="kpis">${kpi('Conversazioni', nf0.format(imp.conversations))}${kpi('Messaggi', nf0.format(imp.userMsgs + imp.aiMsgs), `${nf0.format(imp.userMsgs)} tuoi`)}${kpi('Token stimati', fTok(imp.ctxTok), 'contesto incluso')}${kpi('Periodo', imp.first ? fDate(imp.first, { month: 'short', year: '2-digit' }) : '–', imp.last ? 'fino al ' + fDate(imp.last) : '')}</div>
      <p class="note">Importato ${rel(imp.importedAt)}. Le chat non vengono salvate: resta solo il riepilogo. Token stimati (4 caratteri ≈ 1 token, ogni risposta rilegge la conversazione). <button class="mini-btn" data-del-import="${src}">Rimuovi</button></p>`;
    }
    return `<div class="dropzone" data-drop="${src}">Trascina qui l'export di ${name} (.zip o conversations.json)<br><small>${how}</small></div>
      <p class="note">I file vengono letti in locale e poi cancellati: si conserva solo un riepilogo aggregato.</p>`;
  }
  function wireImports(root) {
    $$('[data-drop]', root).forEach((dz) => {
      const input = document.createElement('input'); input.type = 'file'; input.accept = '.zip,.json'; input.hidden = true; dz.after(input);
      const send = async (file) => {
        if (!file) return;
        dz.textContent = 'Analizzo ' + file.name + '…';
        try {
          const r = await fetch('/api/import?name=' + encodeURIComponent(file.name), { method: 'POST', headers: { 'X-Dashboard': '1' }, body: file });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error);
          Sfx.success(); toast(`Importate ${j.conversations} conversazioni da ${j.source === 'chatgpt' ? 'ChatGPT' : 'Claude.ai'}`);
        } catch (e) { dz.textContent = 'Errore: ' + e.message; Sfx.alert(); }
      };
      dz.addEventListener('click', () => input.click());
      input.addEventListener('change', () => send(input.files[0]));
      dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('over'));
      dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('over'); send(e.dataTransfer.files[0]); });
    });
    $$('[data-del-import]', root).forEach((b) => b.addEventListener('click', async () => { await post('/api/import/delete?source=' + b.dataset.delImport); toast('Import rimosso'); }));
  }
  function areaSelect(project, cur) {
    return `<select class="mini" data-area-for="${esc(project)}">${S.config.areas.map((a) => `<option value="${a.id}" ${a.id === cur ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`;
  }
  function wireAreaSelects(root) {
    $$('[data-area-for]', root).forEach((sel) => sel.addEventListener('change', async () => {
      const pa = Object.assign({}, S.config.projectAreas, { [sel.dataset.areaFor]: sel.value });
      await saveConfig({ projectAreas: pa }); Sfx.success(); toast(`${esc(sel.dataset.areaFor)} → ${esc(areaName(sel.value))}`);
    }));
  }

  // ============================================================ PANNELLI
  const P = {};

  // ---------------- PANORAMICA
  P.limits = { title: 'Limiti in tempo reale', hint: 'percentuali ufficiali + stima live dai log', span: 12, render(b) {
    const pl = S.planner, X = S.codex.limits, w = currentWindow(), nw = nextRoutineWindow();
    const off = pl.week.official;
    const list = [
      { brand: 'claude', title: 'Claude · settimana', sub: `piano ${S.billing.claude ? S.billing.claude.plan || '' : ''}`, pct: pl.week.pct, ghost: pl.week.projected != null ? Math.min(100, pl.week.projected) : null, gsub: pl.week.projected != null ? `proiezione ${Math.round(Math.min(pl.week.projected, 999))}%` : '', until: S.claude.week.end, when: fDT(S.claude.week.end),
        note: off ? `ufficiale ${off.pct}% ${rel(off.at)} + stima dai log` : 'stima dai log' },
      { brand: 'claude', title: 'Claude · sessione 5h', sub: w && w.by ? `aperta dalla routine ${esc(w.by)}` : (w ? 'aperta dalla tua attività' : 'nessuna finestra attiva'), pct: w ? w.pct || 0 : null, until: w ? w.end : null, when: w ? `${fTime(w.start)} → ${fTime(w.end)}` : (nw ? `prossima apertura ${fTime(nw.start)}` : ''),
        noWin: 'la finestra parte al primo messaggio', note: w && w.block && w.block.official ? `ufficiale ${w.block.official.pct}% + stima` : 'stima dai log (1% ≈ ' + fUSD(pl.perPct5 || 0) + ')' }
    ];
    if (X) {
      list.push({ brand: 'chatgpt', title: 'ChatGPT · settimana', sub: `piano ${(X.plan || '').replace(/^./, (c) => c.toUpperCase())} · Codex`, pct: X.week.used, until: X.week.nextReset || (X.week.stale ? null : X.week.resetsAt), when: X.week.nextReset ? fDT(X.week.nextReset) : '', noWin: 'finestra scaduta: riparte al primo uso',
        note: X.week.stale ? `ultimo dato ${rel(X.at)}: era ${X.week.observed}%` : `dato ufficiale ${rel(X.at)}` });
      list.push({ brand: 'chatgpt', title: 'ChatGPT · sessione 5h', sub: 'Codex', pct: X.five.used, until: X.five.stale ? null : X.five.resetsAt, when: X.five.stale ? '' : fTime(X.five.resetsAt), noWin: 'nessuna finestra attiva', note: X.five.stale ? `ultimo dato ${rel(X.at)}` : `dato ufficiale ${rel(X.at)}` });
    }
    renderGauges(b, list);
  } };

  P.kpis = { title: 'In sintesi', span: 12, render(b) {
    const t = S.today, pl = S.planner, L = S.claude.lifetime, bc = S.billing.claude, bx = S.billing.chatgpt;
    const v30 = last30cost();
    const offer = (S.resets.offers || []).find((o) => !o.expired);
    b.innerHTML = `<div class="kpis">
      ${kpi('<span class="dot claude"></span>Oggi', fTok(t.claudeTok + t.codexTok), `${fUSD(t.claudeCost)} di valore API · ${t.claudeN} risposte`)}
      ${kpi('Questa settimana', fUSD(pl.week.cost), `${fPct(pl.week.pct)} del limite · restano ${pl.week.budgetLeftUSD != null ? fUSD(pl.week.budgetLeftUSD) : '–'}`)}
      ${kpi('Da sempre', fTok(L.tok), `${fUSD(L.cost)} di valore dal ${L.first ? fDate(dFromKey(L.first), { day: 'numeric', month: 'short', year: 'numeric' }) : '–'}`)}
      ${kpi('Valore vs abbonamento', (bc && bc.monthly ? nf1.format(v30 / bc.monthly) : '–') + '×', `ultimi 30 giorni: ${fUSD(v30)} contro ${fUSD(bc ? bc.monthly : 0)} al mese`)}
      ${kpi('Rinnovi', bc ? `${bc.daysLeft}g` : '–', `Claude il ${bc ? bc.day : '–'} · ChatGPT ${bx ? `tra ${bx.daysLeft}g (il ${bx.day})` : '–'}`)}
      ${offer ? kpi('↺ Reset gratuito', `<span data-until="${offer.expiresAt}">${fDur(offer.expiresAt - Date.now())}</span>`, `scade ${fDT(offer.expiresAt)}${S.resets.holds ? ' · disponibile' : ''}`) : ''}
    </div>`;
  } };

  P.advice = { title: 'Cosa fare adesso', hint: 'consigli calcolati su limiti, reset e abitudini', span: 7, render(b) {
    const a = S.planner.advice;
    b.innerHTML = a.length ? `<div class="advice">${a.map((x) => `<div class="adv ${x.level}"><div class="ic">${x.icon || '•'}</div><div><b>${esc(x.title)}</b><span>${esc(x.body)}</span></div></div>`).join('')}</div>` : '<div class="empty">Tutto sotto controllo.</div>';
  } };

  P.live = { title: 'Live · ultimi 60 minuti', span: 5, render(b) {
    const L = S.live, w = currentWindow();
    const ct = L.claude.reduce((a, x) => a + x, 0), cc = L.claudeCost.reduce((a, x) => a + x, 0), xt = L.codex.reduce((a, x) => a + x, 0);
    b.innerHTML = `<div class="kpis" style="grid-template-columns:repeat(3,1fr)">
        ${kpi('<span class="dot claude"></span>Claude', fTok(ct), fUSD(cc))}
        ${kpi('<span class="dot chatgpt"></span>ChatGPT', fTok(xt), 'Codex')}
        ${kpi('Ritmo', w && w.block ? fUSD(w.block.burnCostH) + '/h' : '–', w && w.block ? fTok(w.block.burnTokMin) + ' token/min' : 'nessuna sessione')}
      </div>
      <div style="margin-top:14px" class="chart" id="sp-c"></div>
      <div style="margin-top:6px" class="chart" id="sp-x"></div>
      <p class="note">Ultima attività: <b>${rel(S.lastActivity)}</b>. Si aggiorna da solo quando Claude Code o Codex scrivono nei log.</p>`;
    const start = Date.now() - 60 * MIN;
    Ch.spark($('#sp-c', b), { values: L.claude, color: col.claude(), height: 46, tip: (i, v) => `<b>${fTime(start + i * MIN)}</b><br>Claude: ${fTok(v)} token · ${fUSD(L.claudeCost[i])}` });
    Ch.spark($('#sp-x', b), { values: L.codex, color: col.chatgpt(), height: 26, tip: (i, v) => `<b>${fTime(start + i * MIN)}</b><br>ChatGPT: ${fTok(v)} token` });
  } };

  P.heatmap = { title: 'Attività dell\'anno', hint: 'ogni quadretto è un giorno, da gennaio a dicembre', span: 12,
    tools(t, rerender) {
      const y0 = new Date(S.firstEver).getFullYear(), y1 = new Date().getFullYear();
      if (y1 > y0) { const ys = []; for (let y = y1; y >= y0; y--) ys.push([String(y), String(y)]); t.appendChild(seg('hm.year', ys, pref('hm.year', String(y1)), rerender)); }
      t.appendChild(seg('hm.metric', [['tok', 'Token'], ['usd', 'Valore']], pref('hm.metric', 'tok'), rerender));
      t.appendChild(seg('hm.src', [['all', 'Tutto'], ['claude', 'Claude'], ['chatgpt', 'ChatGPT']], pref('hm.src', 'all'), rerender));
    },
    render(b) {
      const metric = pref('hm.metric', 'tok'), src = pref('hm.src', 'all');
      const values = {}, flags = {}, raw = {};
      for (const d of S.combined.daily) {
        raw[d.d] = d;
        let v;
        if (metric === 'usd' && src !== 'chatgpt') v = d.claudeCost;
        else v = (src !== 'chatgpt' ? d.claude + d.claudeWeb : 0) + (src !== 'claude' ? d.codex + d.chatgptWeb : 0);
        values[d.d] = v;
        if (d.src !== 'log') flags[d.d] = d.src;
      }
      const year = Number(pref('hm.year', String(new Date().getFullYear())));
      const yStart = new Date(year, 0, 1).getTime(), yEnd = new Date(year, 11, 31).getTime();
      const startKey = dkey(Math.max(S.firstEver, yStart)), endKey = S.todayKey < dkey(yEnd) ? S.todayKey : dkey(yEnd);
      const active = Object.entries(values).filter(([k, v]) => v > 0 && k >= startKey && k <= endKey).length;
      const totalDays = Math.round((dFromKey(endKey) - dFromKey(startKey)) / DAY) + 1;
      const st = streaks(values, startKey, endKey);
      const color = src === 'chatgpt' ? col.chatgpt() : src === 'claude' ? col.claude() : col.claude();
      b.innerHTML = `<div class="kpis" style="margin-bottom:14px">${kpi('Giorni attivi', `${active}`, `su ${totalDays} dal ${fDate(dFromKey(startKey), { day: 'numeric', month: 'long', year: 'numeric' })}`)}${kpi('Serie più lunga', st.best + ' giorni')}${kpi('Serie attuale', st.now + ' giorni')}${kpi('Media nei giorni attivi', metric === 'usd' ? fUSD(Object.entries(values).filter(([k]) => k >= startKey && k <= endKey).reduce((a, [, v]) => a + v, 0) / Math.max(1, active)) : fTok(Object.entries(values).filter(([k]) => k >= startKey && k <= endKey).reduce((a, [, v]) => a + v, 0) / Math.max(1, active)))}</div><div class="chart" id="hm"></div>`;
      Ch.calendar($('#hm', b), {
        start: yStart, end: yEnd, values, flags, color, today: S.todayKey, maxCell: 60,

        tip: (k, v) => { const d = raw[k] || {}; return `<b>${fDate(dFromKey(k), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</b>${tipRow(col.claude(), 'Claude', fTok((d.claude || 0) + (d.claudeWeb || 0)))}${tipRow(col.chatgpt(), 'ChatGPT', fTok((d.codex || 0) + (d.chatgptWeb || 0)))}${tipRow('', 'Valore API', fUSD(d.claudeCost || 0))}${d.src && d.src !== 'log' ? `<div class="muted">${d.src === 'stima' ? 'stimato dai messaggi' : 'ricostruito da stats-cache'}</div>` : ''}`; }
      });
    } };

  P.weeksUse = { title: 'Settimane: usato e inutilizzato', hint: 'quanto limite settimanale di Claude è rimasto sul tavolo', span: 6, render(b) {
    const ws = S.claude.weeks.filter((w) => w.pct != null).slice(0, pref('wu.n', 12)).reverse();
    if (!ws.length) { b.innerHTML = '<div class="empty">Servono le percentuali ufficiali o un budget per calcolarlo.</div>'; return; }
    const done = ws.filter((w) => w.done);
    const avgUnused = done.length ? done.reduce((a, w) => a + (100 - w.pct), 0) / done.length : null;
    const bw = S.planner.budgetW;
    b.innerHTML = `<div class="kpis" style="margin-bottom:12px">${kpi('Inutilizzato in media', fPct(avgUnused), done.length + ' settimane chiuse')}${kpi('Valore lasciato', bw && avgUnused != null ? fUSD(bw * avgUnused / 100) : '–', 'a settimana, in media')}</div><div class="chart" id="wu"></div>${legend([{ color: col.claude(), label: 'usato' }, { color: col.muted(), label: 'inutilizzato' }, { color: col.text3(), label: 'settimana in corso: ancora disponibile', hatch: true }])}`;
    Ch.bars($('#wu', b), {
      height: 200, yMax: 100, yFmt: (v) => v + '%', yWidth: 38,
      series: [{ key: 'used', color: col.claude() }, { key: 'unused', color: col.muted() }, { key: 'left', color: col.text3() }],
      items: ws.map((w) => ({ label: fDate(w.start), values: { used: w.pct, unused: w.done ? 100 - w.pct : 0, left: w.done ? 0 : 100 - w.pct }, w })),
      tip: (it) => { const w = it.w; return `<b>${fDate(w.start)} → ${fDate(w.end)}</b>${tipRow(col.claude(), 'usato', fPct(w.pct))}${w.done ? tipRow(col.muted(), 'inutilizzato', fPct(100 - w.pct)) : tipRow('', 'ancora disponibile', fPct(100 - w.pct))}${tipRow('', 'valore', fUSD(w.cost))}<div class="muted">${w.real != null ? `ufficiale: ${w.real}% (ultima rilevazione ${fDT(w.realAt)})` : 'stima dal valore API'}${w.src !== 'log' ? ' · ricostruita' : ''}</div>${w.estRaw > 105 ? `<div class="muted">stima ${Math.round(w.estRaw)}%: oltre il limite, probabilmente un reset regalato o limiti diversi</div>` : ''}`; }
    });
  } };

  P.areasMini = { title: 'Per macroarea', span: 6,
    tools(t, rr) { t.appendChild(seg('am.range', [['7', '7 giorni'], ['30', '30 giorni'], ['all', 'Tutto']], pref('am.range', '30'), rr)); },
    render(b) {
      const r = pref('am.range', '30');
      const key = r === '7' ? 'cost7' : r === '30' ? 'cost30' : 'claudeCost';
      const tot = S.areas.reduce((a, x) => a + x[key], 0) || 1;
      b.innerHTML = hbars(S.areas.map((a) => ({ label: a.name, value: a[key], color: areaColor(a.id), title: `${a.projects.length} progetti` })), (v) => `${fUSD(v)} · ${Math.round(v / tot * 100)}%`) +
        `<p class="note">Valore API di Claude Code per area. Assegna i progetti alle aree nella sezione <a href="#areas">Aree</a>.</p>`;
    } };

  P.modelsMini = { title: 'Modelli usati da sempre', span: 6, render(b) {
    const mc = modelColors();
    const ms = S.claude.modelsLifetime.filter((m) => m.tok > 0);
    const tot = ms.reduce((a, m) => a + m.tok, 0);
    b.innerHTML = `<div class="split"><div class="chart" id="md"></div><div>${hbars(ms.map((m) => ({ label: m.name, value: m.tok, color: mc[m.m] })), (v) => `${fTok(v)} · ${Math.round(v / tot * 100)}%`)}</div></div>`;
    Ch.donut($('#md', b), { size: 180, items: ms.map((m) => ({ label: m.name, value: m.tok, color: mc[m.m] })), center: { value: fTok(tot), label: 'token' }, tip: (it, f) => `<b>${esc(it.label)}</b><br>${fTok(it.value)} token · ${Math.round(f * 100)}%` });
  } };

  P.ticker = { title: 'Ultime richieste', span: 6, render(b) {
    const fresh = prevS ? prevS.lastActivity : Infinity;
    b.innerHTML = `<div class="ticker">${S.recent.map((r) => `<div class="tk ${r.t > fresh ? 'fresh' : ''}"><span class="time">${fTime(r.t)}</span><span class="dot ${r.src}"></span><span class="what">${esc(r.p)} <small>· ${esc(r.m)} · contesto ${fTok(r.ctx)}</small></span><span class="amt">${r.src === 'claude' ? fUSD(r.cost) : fTok(r.tok)}</span></div>`).join('') || '<div class="empty">Nessuna attività recente</div>'}</div>`;
  } };

  // ---------------- PIANIFICA
  P.weekBurn = { title: 'Andamento della settimana', hint: 'consumo cumulato contro il ritmo ideale', span: 8, render(b) {
    const ws = S.claude.weekSeries, wk = S.claude.week, pl = S.planner, now = Date.now();
    const pct = ws.unit === '%';
    const series = [
      { key: 'ideal', label: 'ritmo costante', color: col.text3(), dashed: true, points: [[wk.start, 0], [wk.end, pct ? 100 : (pl.budgetW || 0)]], noTip: true },
      { key: 'prev', label: 'settimana scorsa', color: col.muted(), dashed: true, points: ws.prev },
      { key: 'cur', label: 'questa settimana (log)', color: col.claude(), area: true, points: ws.cur, lastDot: true }
    ];
    if (ws.obs.length) series.push({ key: 'obs', label: 'rilevazioni ufficiali', color: col.text2(), points: ws.obs, step: true });
    if (pl.week.projected != null && pl.week.pct != null) series.push({ key: 'proj', label: 'proiezione', color: col.claude(), dashed: true, points: [[now, pl.week.pct], [wk.end, Math.min(pl.week.projected, 140)]], noTip: true });
    b.innerHTML = `<div class="chart" id="wb"></div>${legend(series.map((s) => ({ color: s.color, label: s.label })))}<p class="note">La curva dai log conta solo Claude Code; le rilevazioni ufficiali includono anche chat e Cowork (${S.claude.official.latest && S.claude.official.latest.breakdown ? S.claude.official.latest.breakdown.map((r) => `${r.name} ${r.pct}%`).join(', ') : 'ripartizione non disponibile'}).</p>`;
    Ch.line($('#wb', b), {
      height: 260, xMin: wk.start, xMax: wk.end, yMax: pct ? Math.max(100, Math.min(140, Math.ceil((pl.week.projected || 0) / 10) * 10)) : undefined, yFmt: (v) => pct ? Math.round(v) + '%' : fUSD(v), series,
      refLines: pct ? [{ y: 100, label: 'limite', cls: 'limit' }] : [],
      vLines: [{ x: now, cls: 'now', label: 'adesso' }],
      xTicks: (a, z) => { const out = []; const d = new Date(a); d.setHours(0, 0, 0, 0); for (let t = d.getTime() + DAY; t < z; t += DAY) out.push({ v: t, label: new Date(t).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric' }) }); return out; },
      tip: (xv, rows) => `<b>${fDT(xv)}</b>${rows.map((r) => tipRow(r.se.color, r.se.label, pct ? fPct(r.p[1]) : fUSD(r.p[1]))).join('')}`
    });
  } };

  P.weekStats = { title: 'Margine fino al reset', span: 4, render(b) {
    const w = S.planner.week, bc = S.billing.claude;
    b.innerHTML = `<div class="kpis" style="grid-template-columns:1fr 1fr">
      ${kpi('Rimanente', fPct(w.remaining), w.official ? `ufficiale ${w.official.pct}% ${rel(w.official.at)}` : 'stima')}
      ${kpi('Valore rimasto', w.budgetLeftUSD != null ? fUSD(w.budgetLeftUSD) : '–', S.planner.budgetW ? `limite ≈ ${fUSD(S.planner.budgetW)}/sett.` : '')}
      ${kpi('Puoi usare', w.perDayLeft != null ? fPct(w.perDayLeft) : '–', 'al giorno fino al reset')}
      ${kpi('Reset tra', `<span data-until="${w.end}">${fDur(w.end - Date.now())}</span>`, fDT(w.end))}
      ${kpi('Proiezione', fPct(w.projected), 'a fine settimana, al ritmo attuale')}
      ${kpi('Reset prima del rinnovo', bc ? bc.weeklyResetsLeft : '–', bc ? `rinnovo il ${fDate(bc.next)}` : '')}
    </div>
    <p class="note">Calibrazione: 1% della settimana ≈ ${fUSD(S.planner.perPctW || 0)} di valore API (mediana di ${S.planner.calSamples} rilevazioni ufficiali).</p>`;
  } };

  P.windowsToday = { title: 'Finestre da 5 ore di oggi', hint: 'routine automatiche e tua attività', span: 12, render(b) {
    const d0 = dFromKey(S.todayKey), d1 = d0 + DAY, now = Date.now();
    const x = (t) => Math.max(0, Math.min(100, ((t - d0) / DAY) * 100));
    const rw = (S.routines && S.routines.windows) || [];
    const blocks = S.claude.blocksToday || [];
    const winHtml = rw.map((w) => `<div class="tl-win ${w.end < now ? 'past' : ''}" style="left:${x(w.start)}%;width:${x(w.end) - x(w.start)}%" title="${esc(w.by)}">⟳ ${fTime(w.start)}–${fTime(w.end)} · ${esc(w.by)}</div>`).join('');
    const blHtml = blocks.map((bk) => `<div class="tl-win alt ${bk.end < now ? 'past' : ''}" style="left:${x(bk.first)}%;width:${Math.max(0.6, x(bk.last) - x(bk.first))}%;background:color-mix(in oklab, var(--s-input) 25%, transparent);border-color:color-mix(in oklab, var(--s-input) 60%, transparent)" title="${fTime(bk.first)}–${fTime(bk.last)}: ${fUSD(bk.cost)} · ${bk.n} risposte">${fUSD(bk.cost)}</div>`).join('');
    const ticks = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((hh) => `<div class="tl-tick" style="left:${(hh / 24) * 100}%">${pad(hh % 24)}:00</div>`).join('');
    const next = (S.routines ? S.routines.list : []).filter((r) => r.enabled && r.next).sort((a, c) => a.next - c.next);
    b.innerHTML = `<div class="timeline"><div class="tl-axis"></div>${winHtml}${blHtml}${now < d1 ? `<div class="tl-now" style="left:${x(now)}%"></div>` : ''}${ticks}</div>
      ${legend([{ color: col.claude(), label: 'finestra aperta da una routine' }, { color: col.input(), label: 'la tua attività (valore API)' }])}
      <div class="chart" id="ht" style="margin-top:12px"></div>
      <p class="note">Prossime aperture: ${next.map((r) => `<b>${fTime(r.next)}</b> ${esc(r.name)}`).join(' · ') || 'nessuna routine attiva'}. Il limite di sessione dura 5 ore dal primo messaggio: le routine lo fanno partire a orari fissi, così sai quando si azzera.</p>`;
    Ch.spark($('#ht', b), { values: S.claude.hourlyToday, color: col.input(), height: 36, tip: (i, v) => `<b>${pad(i)}:00–${pad(i + 1)}:00</b><br>${fUSD(v)}` });
  } };

  P.bestTimes = { title: 'Quando lavori di più', hint: 'valore API per giorno e ora, ultimi 60 giorni', span: 7, render(b) {
    const mx = S.claude.dowHour;
    const routineHours = new Set(((S.routines && S.routines.list) || []).filter((r) => r.enabled && r.next).map((r) => new Date(r.next).getHours()));
    const flat = []; mx.forEach((row, r) => row.forEach((v, c) => flat.push({ r, c, v })));
    const top = flat.sort((a, c) => c.v - a.v).slice(0, 3).filter((x) => x.v > 0);
    const days = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
    const hourTot = Array(24).fill(0); mx.forEach((row) => row.forEach((v, c) => { hourTot[c] += v; }));
    const quiet = hourTot.map((v, i) => ({ v, i })).filter((x) => x.i >= 8 && x.i <= 23).sort((a, c) => a.v - c.v).slice(0, 3).map((x) => pad(x.i) + ':00');
    b.innerHTML = `<div class="chart" id="bt"></div><p class="note">Picchi: ${top.map((t) => `<b>${days[t.r]} ${pad(t.c)}:00</b>`).join(', ') || '–'}. Le colonne con il bordo sono gli orari in cui parte una routine. Ore diurne più tranquille: ${quiet.join(', ')}: ideali per task lunghi, perché la finestra da 5 ore è più libera.</p>`;
    Ch.matrix($('#bt', b), { rows: days, cols: Array.from({ length: 24 }, (_, i) => pad(i)), values: mx, color: col.claude(), mark: (r, c) => routineHours.has(c), tip: (r, c, v) => `<b>${days[r]} ${pad(c)}:00</b><br>${fUSD(v)} negli ultimi 60 giorni${routineHours.has(c) ? '<div class="muted">parte una routine</div>' : ''}` });
  } };

  P.fiveHist = { title: 'Sessioni da 5 ore recenti', hint: '% stimata del limite di sessione', span: 5, render(b) {
    const bh = S.claude.blockHistory.slice(-30);
    b.innerHTML = `<div class="chart" id="fh"></div><p class="note">Sessioni sopra l'80%: <b>${bh.filter((x) => x.pct >= 80).length}</b> su ${bh.length}. Limite di sessione stimato ≈ ${fUSD(S.planner.budget5 || 0)} di valore.</p>`;
    Ch.bars($('#fh', b), { height: 200, yMax: 100, yFmt: (v) => v + '%', yWidth: 38, labelWidth: 64, series: [{ key: 'p', color: col.claude() }],
      items: bh.map((x) => ({ label: fDate(x.start), values: { p: x.pct || 0 }, x })), refLines: [{ y: 100, cls: 'limit' }],
      tip: (it) => `<b>${fDT(it.x.start)}</b>${tipRow(col.claude(), 'limite sessione', fPct(it.x.pct))}${tipRow('', 'valore', fUSD(it.x.cost))}${tipRow('', 'risposte', it.x.n)}` });
  } };

  P.billing = { title: 'Fatturazione', span: 6, render(b) {
    const card = (name, brand, bi, extra) => {
      if (!bi) return `<div class="card"><h3><span class="dot ${brand}"></span>${name}</h3><p>Nessun dato: imposta il giorno di rinnovo nelle Impostazioni.</p></div>`;
      const prog = 1 - bi.daysLeft / bi.periodDays;
      return `<div class="card"><h3><span class="dot ${brand}"></span>${name} ${esc((bi.plan || '').replace(/^./, (c) => c.toUpperCase()))}</h3>
        <div class="big">${bi.daysLeft === 0 ? 'oggi' : bi.daysLeft + ' giorni'}</div>${dkey(bi.prev) === S.todayKey ? '<p><b>Rinnovato oggi</b>: inizia un nuovo periodo.</p>' : ''}
        <p>al rinnovo del <b>${fDate(bi.next, { weekday: 'short', day: 'numeric', month: 'long' })}</b> (ogni mese il ${bi.day}${bi.via ? ', tramite ' + (bi.via === 'apple_subscription' ? 'Apple' : bi.via) : ''})</p>
        <div class="progress"><div style="width:${prog * 100}%"></div></div>
        <p>${extra}</p></div>`;
    };
    const bc = S.billing.claude, bx = S.billing.chatgpt;
    b.innerHTML = `<div class="cards">${card('Claude', 'claude', bc, bc ? `In questo periodo: <b>${fUSD(bc.periodCost)}</b> di valore API (${bc.valueRatio ? nf1.format(bc.valueRatio) + '×' : '–'} l'abbonamento). Reset settimanali prima del rinnovo: <b>${bc.weeklyResetsLeft}</b>. Abbonato dal ${fDate(bc.since, { month: 'long', year: 'numeric' })}.` : '')}
      ${card('ChatGPT', 'chatgpt', bx, bx ? `In questo periodo: <b>${fTok(bx.periodTok)}</b> token con Codex. Abbonato dal ${fDate(bx.since, { day: 'numeric', month: 'long', year: 'numeric' })}.` : '')}</div>`;
  } };

  P.resets = { title: 'Reset disponibili', span: 6, render(b) {
    const offers = S.resets.offers || [];
    if (!offers.length) { b.innerHTML = '<div class="empty">Nessun reset registrato. Puoi aggiungerne uno nelle Impostazioni quando Anthropic ne regala.</div>'; return; }
    const adv = S.planner.advice.find((a) => a.icon === '↺');
    b.innerHTML = offers.map((o) => `<div class="card" style="margin-bottom:10px">
      <h3>↺ ${esc(o.name)}</h3>
      <div class="big">${o.expired ? 'scaduto' : `<span data-until="${o.expiresAt}">${fDur(o.expiresAt - Date.now())}</span>`}</div>
      <p>Scade ${fDay(o.expiresAt)} alle ${fTime(o.expiresAt)}. Reset settimanali naturali prima della scadenza: <b>${o.weeklyResetsBefore}</b>.</p>
      <p>Stato: ${S.resets.holds === true ? `<b>disponibile</b> (verificato da Claude Code ${rel(S.resets.checkedAt)})` : S.resets.holds === false ? 'Claude Code non lo vede più: forse è già stato usato' : 'non verificato'}.</p>
      ${adv ? `<p><b>Consiglio:</b> ${esc(adv.body)}</p>` : ''}
      ${o.note ? `<p class="note">${esc(o.note)}</p>` : ''}
      <div class="row-inline" style="margin-top:8px"><button class="mini-btn" data-used="${esc(o.name)}">L'ho usato</button></div>
    </div>`).join('');
    $$('[data-used]', b).forEach((btn) => btn.addEventListener('click', async () => {
      await saveConfig({ resetOffers: (S.config.resetOffers || []).filter((x) => x.name !== btn.dataset.used) });
      Sfx.chime(); toast('Reset segnato come usato');
    }));
  } };

  P.routines = { title: 'Routine automatiche', hint: 'messaggi programmati che aprono le sessioni', span: 12, render(b) {
    const R = S.routines;
    if (!R) { b.innerHTML = '<div class="empty">Nessuna routine registrata. Chiedi a Claude Code di "aggiornare le routine nella dashboard".</div>'; return; }
    b.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Routine</th><th>Orario (ora locale)</th><th>Modello</th><th>Scopo</th><th>Stato</th><th class="r">Prossima</th><th class="r">Ultima esecuzione</th></tr></thead><tbody>
      ${R.list.map((r) => `<tr><td><b>${esc(r.name)}</b></td><td>${r.today.length ? r.today.map(fTime).join(', ') : (r.next ? fTime(r.next) : '–')} <span class="pill">cron ${esc(r.cron)} UTC</span></td><td>${esc(r.model)}</td><td>${esc(r.purpose)}</td><td>${r.enabled ? '<span class="status good"><i>●</i>attiva</span>' : '<span class="status"><i>○</i>spenta</span>'}</td><td class="r">${r.next ? `<span data-until="${r.next}">${fDur(r.next - Date.now())}</span>` : '–'}</td><td class="r">${r.lastFiredAt ? rel(r.lastFiredAt) : '–'}</td></tr>`).join('')}
    </tbody></table></div><p class="note">Istantanea del ${R.updatedAt ? fDT(R.updatedAt) : '–'}. Le routine con Haiku e prompt brevissimo costano quasi nulla, ma aprono la finestra da 5 ore a orari prevedibili. Per aggiornare l'elenco: chiedi a Claude Code "aggiorna le routine nella dashboard".</p>`;
  } };

  P.tips = { title: 'Consigli per ottimizzare i consumi', span: 12, render(b) {
    b.innerHTML = S.tips.length ? `<div class="advice">${S.tips.map((x) => `<div class="adv ${x.level}"><div class="ic">${x.level === 'warning' ? '▲' : x.level === 'good' ? '✓' : 'i'}</div><div><b>${esc(x.title)}</b><span>${esc(x.body)}</span></div></div>`).join('')}</div>` : '<div class="empty">Nessun consiglio per ora.</div>';
  } };

  // ---------------- CLAUDE
  P.cKpis = { title: 'Claude Code in numeri', span: 12, render(b) {
    const L = S.claude.lifetime, T = S.claude.totals, e = S.claude.efficiency, sc = S.claude.statsCache;
    b.innerHTML = `<div class="kpis">
      ${kpi('Token da sempre', fTok(L.tok), `${L.days} giorni attivi dal ${fDate(dFromKey(L.first), { day: 'numeric', month: 'short', year: 'numeric' })}`, 'big')}
      ${kpi('Valore API da sempre', fUSD(L.cost), 'quanto costerebbe pagando a token', 'big')}
      ${kpi('Ultimi 30 giorni', fUSD(last30cost()), 'di valore API')}
      ${kpi('Sessioni', sc ? nf0.format(sc.totalSessions) : '–', sc ? nf0.format(sc.totalMessages) + ' messaggi in tutto' : '')}
      ${kpi('Cache hit (30g)', fPct(e.cacheHit30 * 100), 'del contesto letto dalla cache')}
      ${kpi('Contesto medio', fTok(e.avgCtx), 'token riletti per risposta')}
    </div><p class="note">Dettaglio esatto per richiesta dal ${fDate(dFromKey(S.cutoffDay))} (Claude Code tiene le trascrizioni per ~30 giorni; da ora la dashboard le archivia per sempre). I giorni precedenti sono ricostruiti dallo storico di Claude Code (fattore di correzione ${S.claude.ratio ? nf1.format(S.claude.ratio * 100) + '%' : '–'}).</p>`;
  } };

  P.cDaily = { title: 'Consumo giornaliero', span: 12,
    tools(t, rr) {
      t.appendChild(seg('cd.metric', [['usd', 'Valore per tipo'], ['tok', 'Token']], pref('cd.metric', 'usd'), rr));
      t.appendChild(seg('cd.range', [['30', '30g'], ['90', '90g'], ['all', 'Tutto']], pref('cd.range', '90'), rr));
    },
    render(b) {
      const metric = pref('cd.metric', 'usd'), range = pref('cd.range', '90');
      const lim = range === 'all' ? 0 : Date.now() - Number(range) * DAY;
      const map = Object.fromEntries(S.claude.days.map((d) => [d.d, d]));
      const items = [];
      const start = range === 'all' ? dFromKey(S.claude.days[0] ? S.claude.days[0].d : S.todayKey) : dFromKey(dkey(lim));
      for (let t = start; t <= dFromKey(S.todayKey); t += DAY) {
        const k = dkey(t + 2 * H), d = map[k];
        let values = {};
        if (d) {
          if (metric === 'usd') values = d.src === 'log' ? { ci: d.ci, ccw: d.ccw, cr: d.cr, co: d.co } : { rec: d.cost };
          else values = d.src === 'log' ? { tok: d.tok } : { rec: d.tok };
        }
        items.push({ label: fDate(t), values, d, k, pattern: d && d.src !== 'log', marker: k === S.todayKey });
      }
      const series = metric === 'usd'
        ? [{ key: 'ci', label: 'input', color: col.input() }, { key: 'ccw', label: 'scrittura cache', color: col.cw() }, { key: 'cr', label: 'lettura cache', color: col.cr() }, { key: 'co', label: 'output', color: col.out() }, { key: 'rec', label: 'ricostruito', color: col.claude() }]
        : [{ key: 'tok', label: 'token', color: col.claude() }, { key: 'rec', label: 'ricostruito', color: col.claude() }];
      b.innerHTML = `<div class="chart" id="cd"></div>${legend(series.map((s) => ({ color: s.color, label: s.label, hatch: s.key === 'rec' })))}`;
      Ch.bars($('#cd', b), { height: 240, series, items, maxBar: 22, yFmt: metric === 'usd' ? fUSD : fTok,
        tip: (it) => { const d = it.d; if (!d) return `<b>${fDate(dFromKey(it.k), { weekday: 'long', day: 'numeric', month: 'long' })}</b><br>nessuna attività`;
          return `<b>${fDate(dFromKey(it.k), { weekday: 'long', day: 'numeric', month: 'long' })}</b>${d.src === 'log' ? tipRow(col.input(), 'input', fUSD(d.ci)) + tipRow(col.cw(), 'scrittura cache', fUSD(d.ccw)) + tipRow(col.cr(), 'lettura cache', fUSD(d.cr)) + tipRow(col.out(), 'output', fUSD(d.co)) : ''}${tipRow('', 'totale', fUSD(d.cost))}${tipRow('', 'token', fTok(d.tok))}${d.n ? tipRow('', d.src === 'log' ? 'risposte' : 'messaggi', nf0.format(d.n)) : ''}${d.src !== 'log' ? '<div class="muted">ricostruito dallo storico di Claude Code</div>' : ''}`; } });
    } };

  P.cWeeks = { title: 'Settimane (da giovedì a giovedì)', span: 7, render(b) {
    const ws = S.claude.weeks.slice(0, 20).reverse(), bw = S.planner.budgetW;
    b.innerHTML = `<div class="chart" id="cw"></div>${legend([{ color: col.claude(), label: 'valore API della settimana' }, { color: col.claude(), label: 'ricostruita', hatch: true }])}`;
    Ch.bars($('#cw', b), { height: 230, series: [{ key: 'c', color: col.claude() }], yFmt: fUSD,
      items: ws.map((w) => ({ label: fDate(w.start), values: { c: w.cost }, w, pattern: w.src !== 'log', marker: !w.done })),
      refLines: bw ? [{ y: bw, label: `100% ≈ ${fUSD(bw)}`, cls: 'limit' }] : [],
      tip: (it) => { const w = it.w; return `<b>${fDT(w.start)} → ${fDT(w.end)}</b>${tipRow(col.claude(), 'valore', fUSD(w.cost))}${tipRow('', 'token', fTok(w.tok))}${tipRow('', 'limite usato', fPct(w.pct))}${tipRow('', 'giorni attivi', w.activeDays)}<div class="muted">${w.real != null ? 'ufficiale ' + w.real + '%' : 'stima'}</div>`; } });
  } };

  P.cOfficial = { title: 'Rilevazioni ufficiali', hint: 'da Claude Code e app desktop', span: 5, render(b) {
    const hist = S.claude.official.history.filter((s) => s.t > Date.now() - 30 * DAY);
    const lt = S.claude.official.latest;
    b.innerHTML = `<div class="chart" id="co"></div>${legend([{ color: col.claude(), label: 'settimana' }, { color: col.input(), label: 'sessione 5h' }])}
      ${lt && lt.breakdown ? `<h3 style="font-size:13px;margin:14px 0 8px">Chi ha consumato la settimana (al ${fDT(lt.t)})</h3>${hbars(lt.breakdown.map((r) => ({ label: r.name, value: r.pct, color: col.claude() })), (v, i) => `${v}% · ${i ? lt.breakdown.find((x) => x.name === i.label).ofLimit : 0}% del limite`)}` : ''}
      <p class="note">${S.claude.official.enabled ? (S.claude.official.error ? 'Lettura diretta: ' + esc(S.claude.official.error) : 'Lettura diretta attiva') : 'Fonti passive: si aggiornano quando usi /usage in Claude Code o apri le impostazioni dell\'app.'} Ultima: ${S.planner.lastOfficial ? fDT(S.planner.lastOfficial.t) : '–'}.</p>`;
    if (hist.length) Ch.line($('#co', b), { height: 180, yMax: 100, yFmt: (v) => v + '%', series: [{ key: 'sd', label: 'settimana', color: col.claude(), points: hist.filter((s) => s.sd != null).map((s) => [s.t, s.sd]) }, { key: 'fh', label: 'sessione', color: col.input(), points: hist.filter((s) => s.fh != null).map((s) => [s.t, s.fh]) }],
      xTicks: (a, z) => { const o = []; for (let t = new Date(new Date(a).setHours(0, 0, 0, 0)).getTime() + DAY; t < z; t += 4 * DAY) o.push({ v: t, label: fDate(t) }); return o; },
      tip: (xv, rows) => `<b>${fDT(xv)}</b>${rows.map((r) => tipRow(r.se.color, r.se.label, r.p[1] + '%')).join('')}` });
    else $('#co', b).innerHTML = '<div class="empty">Nessuna rilevazione negli ultimi 30 giorni</div>';
  } };

  P.cProjects = { title: 'Progetti', span: 7,
    tools(t, rr) { t.appendChild(seg('cp.sort', [['cost', 'Totale'], ['cost7', '7 giorni'], ['cost30', '30 giorni']], pref('cp.sort', 'cost'), rr)); },
    render(b) {
      const k = pref('cp.sort', 'cost');
      const ps = [...S.claude.projects].sort((a, c) => c[k] - a[k]);
      const max = Math.max(...ps.map((p) => p[k]), 1);
      b.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Progetto</th><th>Area</th><th class="r">Valore</th><th></th><th class="r">Sessioni</th><th class="r">Ultimo uso</th></tr></thead><tbody>${ps.map((p) => `<tr><td>${esc(p.p)}</td><td>${areaSelect(p.p, p.area)}</td><td class="r">${fUSD(p[k])}</td><td class="bar-cell"><div class="b" style="width:${(p[k] / max) * 100}%;background:${areaColor(p.area)}"></div></td><td class="r">${p.sessions}</td><td class="r">${rel(p.last)}</td></tr>`).join('')}</tbody></table></div>`;
      wireAreaSelects(b);
    } };

  P.cEff = { title: 'Efficienza (30 giorni)', span: 5, render(b) {
    const e = S.claude.efficiency, ct = e.costByType30, tot = ct.ci + ct.co + ct.cw + ct.cr || 1;
    const labels = ['< 50k', '50–100k', '100–200k', '200–400k', '> 400k'];
    b.innerHTML = `<div class="kpis" style="grid-template-columns:1fr 1fr">${kpi('Cache hit', fPct(e.cacheHit30 * 100))}${kpi('Ragionamento', fPct(e.thinkingShare30 * 100), 'dei token in uscita')}${kpi('Opus/Fable', fPct(e.topModelShare30 * 100), 'del valore')}${kpi('Subagenti', fPct(e.subagentShare30 * 100), 'del valore')}</div>
      <h3 style="font-size:13px;margin:16px 0 8px">Dove va il valore</h3>
      ${hbars([{ label: 'lettura cache', value: ct.cr, color: col.cr() }, { label: 'scrittura cache', value: ct.cw, color: col.cw() }, { label: 'output', value: ct.co, color: col.out() }, { label: 'input', value: ct.ci, color: col.input() }], (v) => `${fUSD(v)} · ${Math.round(v / tot * 100)}%`)}
      <h3 style="font-size:13px;margin:16px 0 8px">Valore per dimensione del contesto</h3>
      ${hbars(e.ctxBuckets.map((v, i) => ({ label: labels[i], value: v, color: col.claude() })), (v) => fUSD(v))}
      <p class="note">Più il contesto è lungo, più ogni risposta costa: /clear e /compact sono le leve principali.</p>`;
  } };

  P.cSessions = { title: 'Sessioni', span: 12,
    tools(t, rr) { t.appendChild(seg('cs.mode', [['recent', 'Recenti'], ['heavy', 'Più pesanti']], pref('cs.mode', 'recent'), rr)); },
    render(b) {
      const mode = pref('cs.mode', 'recent');
      const list = mode === 'heavy' ? S.claude.efficiency.heavySessions : S.claude.sessions.slice(0, 25);
      b.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Progetto</th>${mode === 'heavy' ? '<th>Area</th>' : '<th>Modello</th>'}<th class="r">Risposte</th><th class="r">Contesto medio</th><th class="r">Contesto max</th><th class="r">Valore</th><th class="r">Ultima attività</th></tr></thead><tbody>
        ${list.map((s) => `<tr><td>${esc(s.p)}</td><td>${mode === 'heavy' ? esc(areaName(s.area)) : esc(s.m || '')}</td><td class="r">${nf0.format(s.n)}</td><td class="r">${fTok(s.ctxAvg)}</td><td class="r">${fTok(s.ctxMax)}</td><td class="r">${fUSD(s.cost)}</td><td class="r">${rel(s.last)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">Nessuna sessione</td></tr>'}
      </tbody></table></div>`;
    } };

  P.cHours = { title: 'Ore del giorno', hint: 'valore API per ora (dati dettagliati)', span: 6, render(b) {
    const hc = S.claude.hourlyCost;
    b.innerHTML = '<div class="chart" id="ch"></div>';
    Ch.bars($('#ch', b), { height: 190, series: [{ key: 'v', color: col.claude() }], yFmt: fUSD, labelWidth: 30, items: hc.map((v, i) => ({ label: pad(i), values: { v } })), tip: (it, i) => `<b>${pad(i)}:00–${pad(i + 1)}:00</b><br>${fUSD(it.values.v)}` });
  } };

  P.cWeekday = { title: 'Giorni della settimana', span: 6, render(b) {
    const wd = S.claude.weekday; const order = [1, 2, 3, 4, 5, 6, 0]; const names = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
    b.innerHTML = `<div class="chart" id="cwd"></div><p class="note">Il limite settimanale si azzera ${new Date(S.claude.week.end).toLocaleDateString('it-IT', { weekday: 'long' })} alle ${fTime(S.claude.week.end)} (giorno evidenziato).</p>`;
    Ch.bars($('#cwd', b), { height: 170, series: [{ key: 'v', color: col.claude() }], yFmt: fUSD, maxBar: 40, items: order.map((d) => ({ label: names[d], values: { v: wd[d] }, marker: d === new Date(S.claude.week.end).getDay() })), tip: (it) => `<b>${it.label}</b><br>${fUSD(it.values.v)}` });
  } };

  P.cWeb = { title: 'Claude.ai (chat web e app)', hint: 'facoltativo, tramite export', span: 12, render(b) {
    b.innerHTML = importBox('claude') + `<p class="note">Le chat di claude.ai non lasciano log sul computer. Per questa settimana Anthropic attribuisce ${S.claude.official.latest && S.claude.official.latest.breakdown ? S.claude.official.latest.breakdown.map((r) => `${r.name} ${r.pct}%`).join(', ') : '–'} del consumo.</p>`;
    wireImports(b);
  } };

  // ---------------- CHATGPT
  P.xLimits = { title: 'Limiti ChatGPT (Codex)', span: 12, render(b) {
    const X = S.codex.limits, bx = S.billing.chatgpt;
    if (!X) { b.innerHTML = '<div class="empty">Nessun dato di Codex. Usa Codex (CLI o app) almeno una volta: i limiti vengono letti dai suoi log.</div>'; return; }
    renderGauges(b, [
      { brand: 'chatgpt', title: 'Settimana', sub: `piano ${esc(X.plan || '')}`, pct: X.week.used, until: X.week.nextReset || (X.week.stale ? null : X.week.resetsAt), when: X.week.nextReset ? fDT(X.week.nextReset) : '', noWin: 'riparte al primo uso', note: X.week.stale ? `ultimo dato ${fDT(X.at)}: ${X.week.observed}%, poi resettato` : 'dato ufficiale' },
      { brand: 'chatgpt', title: 'Sessione 5h', sub: 'Codex', pct: X.five.used, until: X.five.stale ? null : X.five.resetsAt, noWin: 'nessuna finestra attiva', note: X.five.stale ? `ultimo dato ${fDT(X.at)}: ${X.five.observed}%` : 'dato ufficiale' }
    ]);
    b.insertAdjacentHTML('beforeend', `<p class="note">I limiti di Codex sono separati dai messaggi su chatgpt.com, per i quali OpenAI non pubblica percentuali. Crediti extra: ${X.credits != null ? esc(String(X.credits)) : '–'}. ${bx ? `Rinnovo Plus tra ${bx.daysLeft} giorni (il ${bx.day}).` : ''}</p>`);
  } };

  P.xWeeks = { title: 'Settimane Codex: usato e inutilizzato', span: 6, render(b) {
    const ws = S.codex.weeks.slice(0, 12).reverse();
    if (!ws.length) { b.innerHTML = '<div class="empty">Ancora nessuna settimana registrata.</div>'; return; }
    const now = Date.now();
    b.innerHTML = `<div class="chart" id="xw"></div>${legend([{ color: col.chatgpt(), label: 'usato' }, { color: col.muted(), label: 'inutilizzato' }])}`;
    Ch.bars($('#xw', b), { height: 190, yMax: 100, yFmt: (v) => v + '%', yWidth: 38, maxBar: 40, series: [{ key: 'u', color: col.chatgpt() }, { key: 'n', color: col.muted() }],
      items: ws.map((w) => ({ label: fDate(w.start), values: { u: w.max, n: w.end < now ? 100 - w.max : 0 }, w })),
      tip: (it) => `<b>${fDate(it.w.start)} → ${fDate(it.w.end)}</b>${tipRow(col.chatgpt(), 'massimo usato', it.w.max + '%')}<div class="muted">${it.w.snaps} rilevazioni</div>` });
  } };

  P.xSeries = { title: 'Andamento dei limiti', span: 6, render(b) {
    const ls = S.codex.limitSeries;
    b.innerHTML = `<div class="chart" id="xs"></div>${legend([{ color: col.chatgpt(), label: 'settimana' }, { color: col.input(), label: 'sessione 5h' }])}`;
    if (!ls.length) { $('#xs', b).innerHTML = '<div class="empty">Nessun dato</div>'; return; }
    Ch.line($('#xs', b), { height: 190, yMax: 100, yFmt: (v) => v + '%', series: [{ key: 's', label: 'settimana', color: col.chatgpt(), points: ls.filter((x) => x[2] != null).map((x) => [x[0], x[2]]) }, { key: 'p', label: 'sessione', color: col.input(), points: ls.filter((x) => x[1] != null).map((x) => [x[0], x[1]]) }],
      xTicks: (a, z) => { const o = []; const step = Math.max(H, Math.round((z - a) / 6 / H) * H); for (let t = a + step; t < z; t += step) o.push({ v: t, label: (z - a) > 2 * DAY ? fDate(t) : fTime(t) }); return o; },
      tip: (xv, rows) => `<b>${fDT(xv)}</b>${rows.map((r) => tipRow(r.se.color, r.se.label, r.p[1] + '%')).join('')}` });
  } };

  P.xDaily = { title: 'Token Codex per giorno', span: 6, render(b) {
    const d = S.codex.daily;
    if (!d.length) { b.innerHTML = '<div class="empty">Nessuna attività Codex</div>'; return; }
    b.innerHTML = `<div class="kpis" style="margin-bottom:12px">${kpi('Token totali', fTok(S.codex.totals.tok))}${kpi('Dalla cache', fPct(S.codex.totals.r / Math.max(1, S.codex.totals.i + S.codex.totals.r) * 100), 'dell\'input')}${kpi('Richieste', nf0.format(S.codex.totals.n))}</div><div class="chart" id="xd"></div>`;
    Ch.bars($('#xd', b), { height: 170, maxBar: 40, series: [{ key: 'r', label: 'input da cache', color: col.cr() }, { key: 'i', label: 'input', color: col.input() }, { key: 'o', label: 'output', color: col.out() }], yFmt: fTok,
      items: d.map((x) => ({ label: fDate(dFromKey(x.d)), values: { r: x.r, i: x.i, o: x.o }, x })),
      tip: (it) => `<b>${fDate(dFromKey(it.x.d), { weekday: 'long', day: 'numeric', month: 'long' })}</b>${tipRow(col.cr(), 'input da cache', fTok(it.x.r))}${tipRow(col.input(), 'input', fTok(it.x.i))}${tipRow(col.out(), 'output', fTok(it.x.o))}` });
  } };

  P.xSessions = { title: 'Sessioni Codex', span: 6, render(b) {
    const ss = S.codex.sessions;
    b.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Progetto</th><th>Modello</th><th class="r">Richieste</th><th class="r">Token</th><th class="r">Contesto max</th><th class="r">Ultima</th></tr></thead><tbody>${ss.map((s) => `<tr><td>${esc(s.p)}</td><td>${esc(s.m || '')}</td><td class="r">${s.n}</td><td class="r">${fTok(s.tok)}</td><td class="r">${fTok(s.ctxMax)}${s.win ? ` <span class="pill">${Math.round(s.ctxMax / s.win * 100)}%</span>` : ''}</td><td class="r">${rel(s.last)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Nessuna sessione</td></tr>'}</tbody></table></div>`;
  } };

  P.xWeb = { title: 'ChatGPT.com (chat web e app)', hint: 'facoltativo, tramite export', span: 12, render(b) {
    const imp = S.imports.chatgpt;
    b.innerHTML = importBox('chatgpt') + (imp ? '<div class="chart" id="xwc" style="margin-top:14px"></div><div id="xwl"></div>' : '');
    wireImports(b);
    if (imp) {
      const values = Object.fromEntries(imp.daily.map((d) => [d.d, d.user + d.ai]));
      Ch.calendar($('#xwc', b), { start: imp.first, end: Date.now(), values, color: col.chatgpt(), today: S.todayKey, tip: (k, v) => `<b>${fDate(dFromKey(k), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</b><br>${v} messaggi` });
      $('#xwl', b).innerHTML = `<h3 style="font-size:13px;margin:14px 0 8px">Conversazioni più pesanti</h3><table class="t"><tbody>${imp.longest.slice(0, 8).map((c) => `<tr><td>${esc(c.title)}</td><td>${esc(areaName(c.area))}</td><td class="r">${c.msgs} msg</td><td class="r">${fTok(c.ctx)}</td></tr>`).join('')}</tbody></table>` +
        (imp.models.length ? `<h3 style="font-size:13px;margin:14px 0 8px">Modelli</h3>${hbars(imp.models.slice(0, 8).map((m, i) => ({ label: m.m, value: m.n, color: col.model(i) })), (v) => v + ' risposte')}` : '');
    }
  } };

  // ---------------- AREE
  P.aCards = { title: 'Macroaree', span: 12, render(b) {
    const tot30 = S.areas.reduce((a, x) => a + x.cost30, 0) || 1;
    b.innerHTML = `<div class="cards">${S.areas.map((a) => {
      const top = a.projects.slice(0, 3);
      return `<div class="card area-card" style="--c:${areaColor(a.id)}"><h3><i class="dot" style="background:${areaColor(a.id)}"></i>${esc(a.name)}</h3>
        <div class="big">${fUSD(a.cost30)}</div><p>ultimi 30 giorni · ${Math.round(a.cost30 / tot30 * 100)}% del totale · 7 giorni: <b>${fUSD(a.cost7)}</b></p>
        <p>Da sempre (dati dettagliati): ${fUSD(a.claudeCost)} · ${fTok(a.claudeTok)} token${a.codexTok ? ` · Codex ${fTok(a.codexTok)}` : ''}${a.webCtx ? ` · web ~${fTok(a.webCtx)}` : ''}</p>
        <p>${top.map((p) => `${esc(p.p)} <b>${p.cost ? fUSD(p.cost) : fTok(p.tok)}</b>`).join(' · ') || 'nessun progetto'}</p></div>`;
    }).join('')}</div>`;
  } };

  P.aWeekly = { title: 'Valore per area, settimana per settimana', span: 8, render(b) {
    const starts = new Set(); S.areas.forEach((a) => a.weekly.forEach((w) => starts.add(w.start)));
    const ws = [...starts].sort((a, c) => a - c).slice(-12);
    const series = S.areas.map((a) => ({ key: a.id, label: a.name, color: areaColor(a.id) }));
    b.innerHTML = `<div class="chart" id="aw"></div>${legend(series)}`;
    Ch.bars($('#aw', b), { height: 230, series, yFmt: fUSD, maxBar: 36,
      items: ws.map((s) => ({ label: fDate(s), values: Object.fromEntries(S.areas.map((a) => [a.id, (a.weekly.find((w) => w.start === s) || {}).cost || 0])), s })),
      tip: (it) => `<b>Settimana dal ${fDate(it.s)}</b>${series.map((se) => tipRow(se.color, se.label, fUSD(it.values[se.key]))).join('')}` });
  } };

  P.aDonut = { title: 'Ripartizione (30 giorni)', span: 4, render(b) {
    const items = S.areas.map((a) => ({ label: a.name, value: a.cost30, color: areaColor(a.id) }));
    b.innerHTML = `<div class="chart" id="ad" style="display:grid;place-items:center"></div>${legend(items)}`;
    Ch.donut($('#ad', b), { size: 200, items, center: { value: fUSD(items.reduce((a, i) => a + i.value, 0)), label: '30 giorni' }, tip: (it, f) => `<b>${esc(it.label)}</b><br>${fUSD(it.value)} · ${Math.round(f * 100)}%` });
  } };

  P.aProjects = { title: 'Assegna i progetti alle aree', hint: 'le modifiche valgono anche per lo storico', span: 12, render(b) {
    const rows = [];
    for (const a of S.areas) for (const p of a.projects) rows.push({ ...p, area: a.id });
    rows.sort((x, y) => (y.cost || 0) - (x.cost || 0) || y.tok - x.tok);
    b.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Progetto</th><th>Fonte</th><th>Area</th><th class="r">Valore</th><th class="r">Token</th><th class="r">Ultimo uso</th></tr></thead><tbody>${rows.map((p) => `<tr><td>${esc(p.p)}</td><td><span class="pill">${p.src}</span></td><td>${areaSelect(p.p, p.area)}</td><td class="r">${p.cost ? fUSD(p.cost) : '–'}</td><td class="r">${fTok(p.tok)}</td><td class="r">${rel(p.last)}</td></tr>`).join('')}</tbody></table></div><p class="note">Le regole automatiche (parole chiave) si modificano nelle Impostazioni; qui puoi forzare un progetto in un'area.</p>`;
    wireAreaSelects(b);
  } };

  // ---------------- MODELLI
  P.mDonut = { title: 'Quota dei modelli da sempre', span: 5,
    tools(t, rr) { t.appendChild(seg('md.metric', [['tok', 'Token'], ['cost', 'Valore']], pref('md.metric', 'tok'), rr)); },
    render(b) {
      const k = pref('md.metric', 'tok'), mc = modelColors();
      const ms = S.claude.modelsLifetime.filter((m) => m[k] > 0).sort((a, c) => c[k] - a[k]);
      const tot = ms.reduce((a, m) => a + m[k], 0);
      const f = k === 'tok' ? fTok : fUSD;
      b.innerHTML = `<div class="split"><div class="chart" id="mdn"></div><div>${hbars(ms.map((m) => ({ label: m.name, value: m[k], color: mc[m.m] })), (v) => `${f(v)} · ${Math.round(v / tot * 100)}%`)}</div></div><p class="note">Include i giorni ricostruiti. "Non specificato" sono i primi giorni, di cui Claude Code ha tenuto solo il numero di messaggi.</p>`;
      Ch.donut($('#mdn', b), { size: 190, items: ms.map((m) => ({ label: m.name, value: m[k], color: mc[m.m] })), center: { value: f(tot), label: k === 'tok' ? 'token' : 'valore' }, tip: (it, fr) => `<b>${esc(it.label)}</b><br>${f(it.value)} · ${Math.round(fr * 100)}%` });
    } };

  P.mWeekly = { title: 'Modelli settimana per settimana', span: 7, render(b) {
    const mc = modelColors();
    const weeks = S.claude.modelWeeks;
    const models = S.claude.modelsLifetime.map((m) => m.m);
    const series = models.map((m) => ({ key: m, label: (S.claude.modelsLifetime.find((x) => x.m === m) || {}).name || m, color: mc[m] }));
    b.innerHTML = `<div class="chart" id="mw"></div>${legend(series)}`;
    Ch.bars($('#mw', b), { height: 240, series, yFmt: fTok, maxBar: 30, items: weeks.map((w) => ({ label: fDate(w.start), values: w.models, w })),
      tip: (it) => `<b>Settimana dal ${fDate(it.w.start)}</b>${series.filter((s) => it.values[s.key]).map((s) => tipRow(s.color, s.label, fTok(it.values[s.key]))).join('')}` });
  } };

  P.mTable = { title: 'Confronto modelli (dati dettagliati)', span: 12, render(b) {
    const mc = modelColors();
    b.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Modello</th><th class="r">Risposte</th><th class="r">Token</th><th class="r">Valore</th><th class="r">Valore per risposta</th><th class="r">Output medio</th><th class="r">Ragionamento</th><th class="r">Cache hit</th></tr></thead><tbody>${S.claude.models.map((m) => `<tr><td><i class="dot" style="background:${mc[m.m] || col.muted()}"></i> ${esc(m.name)}</td><td class="r">${nf0.format(m.n)}</td><td class="r">${fTok(m.tok)}</td><td class="r">${fUSD(m.cost)}</td><td class="r">${fUSD(m.cost / Math.max(1, m.n))}</td><td class="r">${fTok(m.o / Math.max(1, m.n))}</td><td class="r">${fPct(m.th / Math.max(1, m.o) * 100)}</td><td class="r">${fPct(m.r / Math.max(1, m.i + m.cw + m.r) * 100)}</td></tr>`).join('')}</tbody></table></div>`;
  } };

  P.mGuide = { title: 'Quale modello per cosa', span: 6, render(b) {
    const e = S.claude.efficiency;
    b.innerHTML = `<div class="advice">
      <div class="adv info"><div class="ic">◆</div><div><b>Opus: ragionamento lungo e codice difficile</b><span>Architetture, bug ostici, analisi complesse. È il più pesante sui limiti.</span></div></div>
      <div class="adv good"><div class="ic">●</div><div><b>Sonnet: il lavoro di tutti i giorni</b><span>Modifiche, riassunti, documenti, esercizi: circa metà del peso di Opus sui limiti.</span></div></div>
      <div class="adv good"><div class="ic">○</div><div><b>Haiku: compiti meccanici</b><span>Rinomine, formattazioni, routine automatiche: quasi gratis.</span></div></div>
      <div class="adv ${e.topModelShare30 > 0.8 ? 'warning' : 'good'}"><div class="ic">%</div><div><b>Tu: ${fPct(e.topModelShare30 * 100)} del valore su Opus/Fable negli ultimi 30 giorni</b><span>${e.topModelShare30 > 0.8 ? 'Usare /model sonnet per i task semplici allungherebbe molto la tua settimana.' : 'Buon equilibrio tra i modelli.'}</span></div></div>
    </div>`;
  } };

  P.mCodex = { title: 'Modelli ChatGPT (Codex)', span: 6, render(b) {
    const ms = S.codex.models;
    b.innerHTML = ms.length ? hbars(ms.map((m, i) => ({ label: m.m, value: m.tok, color: col.chatgpt() })), (v, i) => `${fTok(v)} · ${ms.find((x) => x.m === i.label).n} richieste`) : '<div class="empty">Nessun dato</div>';
  } };

  // ============================================================ PAGINE
  const PAGES = {
    home: { title: 'Panoramica', sub: 'Le cose fondamentali a colpo d\'occhio', panels: ['limits', 'kpis', 'advice', 'live', 'heatmap', 'weeksUse', 'areasMini', 'modelsMini', 'ticker'] },
    plan: { title: 'Pianifica', sub: 'Quando conviene fare le richieste pesanti, reset, rinnovi e routine', panels: ['weekBurn', 'weekStats', 'windowsToday', 'bestTimes', 'fiveHist', 'billing', 'resets', 'routines', 'tips'] },
    claude: { title: 'Claude', sub: 'Claude Code nel dettaglio, dallo storico ai singoli progetti', panels: ['cKpis', 'cDaily', 'cWeeks', 'cOfficial', 'cProjects', 'cEff', 'cSessions', 'cHours', 'cWeekday', 'cWeb'] },
    chatgpt: { title: 'ChatGPT', sub: 'Codex e, se lo importi, l\'uso di chatgpt.com', panels: ['xLimits', 'xWeeks', 'xSeries', 'xDaily', 'xSessions', 'xWeb'] },
    areas: { title: 'Aree', sub: 'Dove va il tuo limite, per macroarea', panels: ['aCards', 'aWeekly', 'aDonut', 'aProjects'] },
    models: { title: 'Modelli', sub: 'Quali modelli usi e quanto pesano', panels: ['mDonut', 'mWeekly', 'mTable', 'mGuide', 'mCodex'] },
    settings: { title: 'Impostazioni', sub: 'Abbonamenti, reset, aree, import e aspetto' }
  };

  function panelOrder(pid) {
    const def = PAGES[pid].panels, L = getLayout(pid);
    const order = (L.order || []).filter((id) => def.includes(id));
    for (const id of def) if (!order.includes(id)) order.push(id);
    return { order, hidden: new Set(L.hidden || []), span: L.span || {} };
  }

  function buildPage() {
    const def = PAGES[page];
    main.dataset.page = page;
    main.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'page-enter';
    wrap.innerHTML = `<div class="page-head"><h1>${def.title}</h1></div>`;
    main.appendChild(wrap);
    if (page === 'settings') { const box = document.createElement('div'); wrap.appendChild(box); renderSettings(box); return; }
    const L = panelOrder(page);
    const bar = document.createElement('div');
    bar.className = 'edit-bar';
    const hiddenIds = L.order.filter((id) => L.hidden.has(id));
    bar.innerHTML = `<b>Personalizza</b><span style="color:var(--text-2)">Trascina i pannelli per spostarli · ⇔ cambia la larghezza · ✕ nasconde</span><span class="hidden-list">${hiddenIds.map((id) => `<button class="mini-btn" data-show="${id}">+ ${esc(P[id].title)}</button>`).join('')}</span><span class="spacer"></span><button class="mini-btn" data-reset-layout>Ripristina</button><button class="mini-btn on" data-done>Fatto</button>`;
    wrap.appendChild(bar);
    const grid = document.createElement('div');
    grid.className = 'grid';
    wrap.appendChild(grid);
    for (const id of L.order) {
      if (L.hidden.has(id)) continue;
      const p = P[id];
      const span = L.span[id] || p.span;
      const el = document.createElement('section');
      el.className = `panel s${span}`;
      el.dataset.id = id;
      el.innerHTML = `<div class="panel-h"><h2>${esc(p.title)}</h2><span class="itip p-info" hidden>i</span><div class="tools"><span class="ptools"></span><span class="panel-tools-edit"><button class="mini-btn" data-size title="Larghezza">⇔</button><button class="mini-btn" data-hide title="Nascondi">✕</button></span></div></div><div class="panel-b"></div>`;
      grid.appendChild(el);
      if (p.tools) p.tools($('.ptools', el), () => renderPanel(el));
    }
    wireEdit(wrap, grid);
    renderPanels();
  }
  function renderPanel(el) {
    const p = P[el.dataset.id];
    const body = $('.panel-b', el);
    try { p.render(body); } catch (e) { console.error(e); body.innerHTML = `<div class="empty">Errore nel pannello: ${esc(e.message)}</div>`; }
    const parts = p.hint ? [esc(p.hint)] : [];
    $$('.note', body).forEach((n) => { if (!n.querySelector('button, input, select, a')) { parts.push(n.innerHTML); n.remove(); } });
    const info = $('.p-info', el);
    if (info) { info._tip = parts.join('<br><br>'); info.hidden = !parts.length; }
    setTimeout(() => el.classList.add('calm'), 1600);
  }
  function renderPanels() { Ch.hideTip(); $$('.panel', main).forEach(renderPanel); const u = $('#upd'); if (u) u.textContent = rel(S.generatedAt); }

  function wireEdit(wrap, grid) {
    let dragId = null;
    $$('.panel', grid).forEach((el) => {
      el.draggable = editing;
      el.addEventListener('dragstart', (e) => { if (!editing) return e.preventDefault(); dragId = el.dataset.id; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
      el.addEventListener('dragend', () => { el.classList.remove('dragging'); $$('.drop-before', grid).forEach((x) => x.classList.remove('drop-before')); });
      el.addEventListener('dragover', (e) => { if (!editing || !dragId) return; e.preventDefault(); $$('.drop-before', grid).forEach((x) => x.classList.remove('drop-before')); if (el.dataset.id !== dragId) el.classList.add('drop-before'); });
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        if (!dragId || dragId === el.dataset.id) return;
        const L = getLayout(page), cur = panelOrder(page).order.filter((x) => x !== dragId);
        cur.splice(cur.indexOf(el.dataset.id), 0, dragId);
        L.order = cur; setLayout(page, L); Sfx.pop(); buildPage();
      });
      $('[data-size]', el).addEventListener('click', () => {
        const L = getLayout(page); L.span = L.span || {};
        const sizes = [4, 6, 8, 12], cur = L.span[el.dataset.id] || P[el.dataset.id].span;
        L.span[el.dataset.id] = sizes[(sizes.indexOf(cur) + 1) % sizes.length] || 6;
        setLayout(page, L); Sfx.pop(); buildPage();
      });
      $('[data-hide]', el).addEventListener('click', () => { const L = getLayout(page); L.hidden = [...new Set([...(L.hidden || []), el.dataset.id])]; setLayout(page, L); Sfx.pop(); buildPage(); });
    });
    $$('[data-show]', wrap).forEach((b) => b.addEventListener('click', () => { const L = getLayout(page); L.hidden = (L.hidden || []).filter((x) => x !== b.dataset.show); setLayout(page, L); Sfx.pop(); buildPage(); }));
    const rl = $('[data-reset-layout]', wrap); if (rl) rl.addEventListener('click', () => { localStorage.removeItem('aiud.layout.' + page); Sfx.whoosh(); buildPage(); });
    const dn = $('[data-done]', wrap); if (dn) dn.addEventListener('click', () => setEditing(false));
  }
  function setEditing(v) {
    editing = v;
    document.body.classList.toggle('editing', v);
    $('#btn-edit').classList.toggle('on', v);
    $$('.panel').forEach((p) => { p.draggable = v; });
    Sfx.pop();
  }

  // ============================================================ IMPOSTAZIONI
  function renderSettings(box) {
    const c = S.config;
    const lt = S.planner.lastOfficial;
    box.innerHTML = `<div class="settings-grid">
      <section class="panel"><div class="panel-h"><h2>Aspetto</h2></div>
        <div class="field"><label>Tema</label><div class="row-inline"><button class="btn" data-theme="dark">Scuro</button><button class="btn" data-theme="light">Chiaro</button></div></div>
        <div class="field"><label>Suoni</label><div class="row-inline"><label class="switch"><input type="checkbox" id="snd" ${Sfx.isEnabled() ? 'checked' : ''}><span></span></label>
          <button class="mini-btn" data-sfx="tick">tick</button><button class="mini-btn" data-sfx="chime">nuova finestra</button><button class="mini-btn" data-sfx="alert">soglia</button><button class="mini-btn" data-sfx="success">fatto</button></div>
          <div class="help">Suoni sintetizzati: un tick per ogni nuova attività, un accordo quando si apre una finestra o resetta la settimana, un avviso quando superi 50/75/90%.</div></div>
        <div class="field"><label>Disposizione dei pannelli</label><div class="row-inline"><button class="btn" id="edit-now">Personalizza questa vista</button><button class="btn" id="reset-all">Ripristina tutte le pagine</button></div>
          <div class="help">Scorciatoie: <kbd>1</kbd>–<kbd>7</kbd> sezioni · <kbd>E</kbd> personalizza · <kbd>T</kbd> tema · <kbd>R</kbd> aggiorna</div></div>
      </section>
      <section class="panel"><div class="panel-h"><h2>Limiti ufficiali di Claude</h2></div>
        <p class="note" style="margin-top:0">Fonti già attive, tutte locali: la cache di Claude Code e lo storico dell'app desktop. Ultima rilevazione: <b>${lt ? `${fDT(lt.t)} (settimana ${lt.sd}%, sessione ${lt.fh}%)` : 'nessuna'}</b>. Si aggiornano quando usi <kbd>/usage</kbd> o apri Impostazioni → Utilizzo.</p>
        <div class="field"><div class="row-inline"><label class="switch"><input type="checkbox" id="off-live" ${c.claudeOfficialLimits ? 'checked' : ''}><span></span></label><label for="off-live">Lettura diretta ogni 2 minuti</label></div>
          <div class="help">Legge dal Portachiavi il token che Claude Code ha già salvato e chiede le percentuali ad api.anthropic.com (solo dal tuo Mac). macOS potrebbe chiederti il permesso la prima volta. ${S.claude.official.error ? '<br>Ultimo errore: ' + esc(S.claude.official.error) : ''}</div></div>
        <p class="note">Calibrazione automatica: 1% della settimana ≈ <b>${fUSD(S.planner.perPctW || 0)}</b>, 1% della sessione ≈ <b>${fUSD(S.planner.perPct5 || 0)}</b> di valore API.</p>
        <div class="field"><label>Budget manuale settimanale (valore API $, usato solo senza rilevazioni)</label><input type="number" id="bw" value="${c.claudeWeeklyBudgetUSD ?? ''}" placeholder="automatico"></div>
      </section>
      <section class="panel"><div class="panel-h"><h2>Abbonamenti e fatturazione</h2></div>
        <div class="field"><label>Claude: costo mensile ($) e giorno di rinnovo</label><div class="row-inline"><input type="number" id="cm" value="${c.subscriptionClaudeMonthly}" style="width:90px"><input type="number" id="cday" min="1" max="31" value="${c.claudeBillingDay ?? ''}" placeholder="${S.billing.claude ? S.billing.claude.day + ' (auto)' : 'giorno'}" style="width:120px"></div><div class="help">Ricavato da Claude Code: abbonato dal ${S.billing.claude && S.billing.claude.since ? fDate(S.billing.claude.since, { day: 'numeric', month: 'long', year: 'numeric' }) : '–'}.</div></div>
        <div class="field"><label>ChatGPT: costo mensile ($) e giorno di rinnovo</label><div class="row-inline"><input type="number" id="xm" value="${c.subscriptionChatGPTMonthly}" style="width:90px"><input type="number" id="xday" min="1" max="31" value="${c.chatgptBillingDay ?? ''}" placeholder="${S.billing.chatgpt ? S.billing.chatgpt.day + ' (auto)' : 'giorno'}" style="width:120px"></div><div class="help">Ricavato da Codex: piano ${S.billing.chatgpt ? esc(S.billing.chatgpt.plan || '') : '–'} dal ${S.billing.chatgpt && S.billing.chatgpt.since ? fDate(S.billing.chatgpt.since, { day: 'numeric', month: 'long', year: 'numeric' }) : '–'}.</div></div>
        <div class="field"><label>Reset settimanale di Claude</label><div class="help">${c.weekAnchored ? `Rilevato dai dati ufficiali: ${fDay(S.claude.week.end)} alle ${fTime(S.claude.week.end)}, poi ogni 7 giorni.` : 'Non ancora rilevato: usato il giovedì alle 14:00.'}</div></div>
      </section>
      <section class="panel"><div class="panel-h"><h2>Reset regalati</h2></div>
        <div id="offers"></div><button class="mini-btn" id="add-offer">+ Aggiungi reset</button>
        <div class="help" style="margin-top:8px">Quando Anthropic regala un reset, aggiungilo con la scadenza: la dashboard ti dice quando conviene usarlo.</div>
      </section>
      <section class="panel" style="grid-column:1/-1"><div class="panel-h"><h2>Macroaree</h2><span class="hint">un progetto finisce nella prima area con una parola chiave contenuta nel nome</span></div>
        <div id="areas-edit"></div><div class="row-inline"><button class="mini-btn" id="add-area">+ Aggiungi area</button><label style="color:var(--text-2);font-size:12.5px">Area di default <select class="mini" id="def-area">${c.areas.map((a) => `<option value="${a.id}" ${a.id === c.defaultArea ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>
      </section>
      <section class="panel"><div class="panel-h"><h2>Import ChatGPT.com</h2></div>${importBox('chatgpt')}</section>
      <section class="panel"><div class="panel-h"><h2>Import Claude.ai</h2></div>${importBox('claude')}</section>
      <section class="panel"><div class="panel-h"><h2>Privacy</h2></div><p class="note" style="margin-top:0">Il server ascolta solo su questo computer (127.0.0.1) e legge i log di Claude Code e Codex. Nessun dato viene inviato altrove, tranne la lettura diretta dei limiti se la attivi. Configurazione, cache e import stanno nella cartella <b>dati-personali</b>, fuori dal codice.</p></section>
      <div style="grid-column:1/-1" class="row-inline"><button class="btn primary" id="save">Salva impostazioni</button></div>
    </div>`;
    let offers = JSON.parse(JSON.stringify(c.resetOffers || []));
    let areas = JSON.parse(JSON.stringify(c.areas));
    const toLocal = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const drawOffers = () => {
      $('#offers', box).innerHTML = offers.map((o, i) => `<div class="field"><div class="row-inline"><input type="text" data-o="${i}" data-k="name" value="${esc(o.name || '')}" placeholder="Nome" style="flex:1"><input type="datetime-local" data-o="${i}" data-k="expires" value="${toLocal(o.expires)}"><button class="mini-btn" data-del-o="${i}">✕</button></div></div>`).join('') || '<p class="note">Nessun reset registrato.</p>';
      $$('[data-o]', box).forEach((inp) => inp.addEventListener('input', () => { const o = offers[inp.dataset.o]; o[inp.dataset.k] = inp.dataset.k === 'expires' ? new Date(inp.value).toISOString() : inp.value; }));
      $$('[data-del-o]', box).forEach((bt) => bt.addEventListener('click', () => { offers.splice(Number(bt.dataset.delO), 1); drawOffers(); }));
    };
    const drawAreas = () => {
      $('#areas-edit', box).innerHTML = areas.map((a, i) => `<div class="field"><div class="row-inline"><i class="dot" style="background:${col.area(i)}"></i><input type="text" data-a="${i}" data-k="name" value="${esc(a.name)}" style="width:200px"><input type="text" data-a="${i}" data-k="keywords" value="${esc((a.keywords || []).join(', '))}" placeholder="parole chiave separate da virgola" style="flex:1;min-width:240px"><button class="mini-btn" data-del-a="${i}" ${areas.length <= 1 ? 'disabled' : ''}>✕</button></div></div>`).join('');
      $$('[data-a]', box).forEach((inp) => inp.addEventListener('input', () => { const a = areas[inp.dataset.a]; if (inp.dataset.k === 'name') a.name = inp.value; else a.keywords = inp.value.split(',').map((x) => x.trim()).filter(Boolean); }));
      $$('[data-del-a]', box).forEach((bt) => bt.addEventListener('click', () => { areas.splice(Number(bt.dataset.delA), 1); drawAreas(); }));
    };
    drawOffers(); drawAreas();
    $('#add-offer', box).addEventListener('click', () => { offers.push({ name: 'Reset gratuito', expires: new Date(Date.now() + 7 * DAY).toISOString() }); drawOffers(); });
    $('#add-area', box).addEventListener('click', () => { areas.push({ id: 'a' + Date.now().toString(36), name: 'Nuova area', keywords: [] }); drawAreas(); });
    $$('[data-theme]', box).forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.theme)));
    $('#snd', box).addEventListener('change', (e) => { Sfx.setEnabled(e.target.checked); syncSoundBtn(); });
    $$('[data-sfx]', box).forEach((b) => b.addEventListener('click', () => Sfx[b.dataset.sfx]()));
    $('#edit-now', box).addEventListener('click', () => { location.hash = '#home'; setTimeout(() => setEditing(true), 50); });
    $('#reset-all', box).addEventListener('click', () => { Object.keys(PAGES).forEach((p) => localStorage.removeItem('aiud.layout.' + p)); Sfx.whoosh(); toast('Disposizione ripristinata'); });
    $('#off-live', box).addEventListener('change', async (e) => { await saveConfig({ claudeOfficialLimits: e.target.checked }); toast(e.target.checked ? 'Lettura diretta attivata' : 'Lettura diretta disattivata'); });
    wireImports(box);
    const num = (id) => { const v = $(id, box).value; return v === '' ? null : Number(v); };
    $('#save', box).addEventListener('click', async () => {
      try {
        await saveConfig({
          subscriptionClaudeMonthly: num('#cm') || 0, subscriptionChatGPTMonthly: num('#xm') || 0,
          claudeBillingDay: num('#cday'), chatgptBillingDay: num('#xday'), claudeWeeklyBudgetUSD: num('#bw'),
          resetOffers: offers.filter((o) => o.name && o.expires), areas, defaultArea: $('#def-area', box).value
        });
        Sfx.success(); toast('Impostazioni salvate');
      } catch (e) { Sfx.alert(); toast('Errore: ' + esc(e.message)); }
    });
  }

  // ============================================================ navigazione, tema, suoni
  function go() {
    const p = (location.hash || '#home').slice(1);
    const next = PAGES[p] ? p : 'home';
    const changed = next !== page;
    page = next;
    $$('#tabs a').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
    if (S) { if (changed) { Sfx.whoosh(); window.scrollTo({ top: 0 }); } buildPage(); }
  }
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    localStorage.setItem('aiud.theme', t);
    Sfx.pop(); syncSoundBtn();
    if (S) buildPage();
  }
  function syncSoundBtn() {
    $('#btn-sound .sw').classList.toggle('on', Sfx.isEnabled());
    $('#btn-theme .sw').classList.toggle('on', document.documentElement.dataset.theme === 'light');
  }
  // menu a ingranaggio: raccoglie personalizzazione, tema, suoni e aggiornamento
  const menu = $('#menu'), menuBtn = $('#btn-menu');
  const closeMenu = () => { menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); menuBtn.classList.remove('on'); };
  menuBtn.addEventListener('click', (e) => { e.stopPropagation(); const open = menu.hidden; menu.hidden = !open; menuBtn.setAttribute('aria-expanded', String(open)); menuBtn.classList.toggle('on', open); if (open) Sfx.pop(); });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.menu-wrap')) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  $$('#btn-edit, #btn-refresh, #menu a', menu).forEach((x) => x.addEventListener('click', closeMenu));
  $('#btn-theme').addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'));
  $('#btn-sound').addEventListener('click', () => { Sfx.toggle(); syncSoundBtn(); Sfx.pop(); });
  $('#btn-edit').addEventListener('click', () => { if (page === 'settings') location.hash = '#home'; setEditing(!editing); });
  $('#btn-refresh').addEventListener('click', async () => { $('#btn-refresh').classList.add('on'); await post('/api/refresh').catch(() => {}); $('#btn-refresh').classList.remove('on'); Sfx.success(); });
  window.addEventListener('hashchange', go);
  window.addEventListener('keydown', (e) => {
    if ((e.target.matches && e.target.matches('input, textarea, select')) || e.metaKey || e.ctrlKey || e.altKey) return;
    const keys = Object.keys(PAGES);
    if (/^[1-7]$/.test(e.key)) location.hash = '#' + keys[Number(e.key) - 1];
    else if (e.key === 'e' || e.key === 'E') { if (page !== 'settings') setEditing(!editing); }
    else if (e.key === 't' || e.key === 'T') $('#btn-theme').click();
    else if (e.key === 'r' || e.key === 'R') $('#btn-refresh').click();
  });
  syncSoundBtn();
  document.addEventListener('mousemove', (e) => {
    const t = e.target.closest && e.target.closest('.itip');
    if (t) Ch.showTip(t._tip || esc(t.dataset.tip || ''), e);
  });
  document.addEventListener('mouseout', (e) => { if (e.target.closest && e.target.closest('.itip')) Ch.hideTip(); });

  // conto alla rovescia in tempo reale
  setInterval(() => {
    const now = Date.now();
    $$('[data-until]').forEach((el) => { el.textContent = fDur(Number(el.dataset.until) - now); });
    if (S) {
      const u = $('#upd'); if (u) u.textContent = rel(S.generatedAt);
      const recentAct = now - S.lastActivity < 3 * MIN;
      $('#live').classList.toggle('active', recentAct);
      $('#live-text').textContent = recentAct ? 'attività in corso' : 'live';
    }
  }, 1000);

  // ============================================================ dati in tempo reale (SSE)
  let uiVersion = null;
  function onSummary(data) {
    if (uiVersion && data.uiVersion && data.uiVersion !== uiVersion) { location.reload(); return; }
    uiVersion = uiVersion || data.uiVersion;
    prevS = S;
    S = data;
    if (prevS) {
      if (S.lastActivity > prevS.lastActivity) Sfx.tick();
      const a = prevS.planner.week.pct, b = S.planner.week.pct;
      for (const th of [50, 75, 90]) if (a != null && b != null && a < th && b >= th) { Sfx.alert(); toast(`Limite settimanale di Claude oltre il ${th}%`); }
      if (prevS.claude.week.end !== S.claude.week.end) { Sfx.chime(); toast('Nuova settimana: limite di Claude azzerato'); }
      const pb = prevS.claude.block, nb = S.claude.block;
      if (nb && (!pb || pb.start !== nb.start)) { Sfx.chime(); toast(`Nuova finestra da 5 ore fino alle ${fTime(nb.end)}`); }
    }
    if (!prevS || main.dataset.page !== page || !$('.grid', main) && page !== 'settings') buildPage();
    else if (page !== 'settings') renderPanels();
  }
  function connect() {
    const es = new EventSource('/api/stream');
    es.addEventListener('summary', (e) => { $('#live').classList.add('on'); onSummary(JSON.parse(e.data)); });
    es.onerror = () => { $('#live').classList.remove('on'); $('#live-text').textContent = 'riconnessione…'; };
  }
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  go();
  fetch('/api/summary').then((r) => r.json()).then((d) => { if (!S) onSummary(d); }).catch(() => {});
  connect();
})();
