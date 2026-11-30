/* Mini libreria di grafici SVG, zero dipendenze.
   Ogni grafico si ridisegna da solo quando cambia la larghezza del contenitore. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const ro = new ResizeObserver((entries) => {
    for (const e of entries) {
      const el = e.target;
      const w = Math.round(e.contentRect.width);
      if (el._render && w && w !== el._w) { el._w = w; el._render(); }
    }
  });
  function mount(el, render) {
    el._render = render;
    el._w = el.clientWidth;
    if (!el._observed) { ro.observe(el); el._observed = true; }
    render();
  }
  function s(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function svgRoot(el, w, h) {
    el.innerHTML = '';
    const svg = s('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, class: 'chart-svg', role: 'img' }, el);
    return svg;
  }
  // ---------- tooltip condiviso
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(tip));
  function showTip(html, ev) {
    tip.innerHTML = html;
    tip.style.opacity = '1';
    const pad = 14, r = tip.getBoundingClientRect();
    let x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - pad;
    if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - pad;
    tip.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, y)}px)`;
  }
  function hideTip() { tip.style.opacity = '0'; }
  function niceMax(v) {
    if (!(v > 0)) return 1;
    const e = Math.pow(10, Math.floor(Math.log10(v)));
    const f = v / e;
    return (f <= 1 ? 1 : f <= 1.2 ? 1.2 : f <= 2 ? 2 : f <= 4 ? 4 : f <= 6 ? 6 : f <= 8 ? 8 : 10) * e; // divisibili per 4 linee di griglia
  }
  // barra con angoli superiori arrotondati ancorata alla base
  function barPath(x, y, w, h, r) {
    if (h <= 0) return '';
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // un segno cliccabile si raggiunge anche da tastiera
  function act(node, label, fn, tipHtml) {
    if (tipHtml) {
      node.addEventListener('mousemove', (ev) => showTip(tipHtml(), ev));
      node.addEventListener('mouseleave', hideTip);
    }
    if (!fn) return;
    node.classList.add('clickable');
    node.setAttribute('tabindex', '0'); node.setAttribute('role', 'button');
    if (label) node.setAttribute('aria-label', label);
    node.addEventListener('click', (ev) => { hideTip(); fn(ev); });
    node.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); const r = node.getBoundingClientRect(); fn({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, currentTarget: node }); } });
    if (tipHtml) { node.addEventListener('focus', () => { const r = node.getBoundingClientRect(); showTip(tipHtml(), { clientX: r.left + r.width / 2, clientY: r.top }); }); node.addEventListener('blur', hideTip); }
  }

  // ---------- barre (impilate o singole)
  function bars(el, o) {
    mount(el, () => {
      const W = el.clientWidth || 600, Hh = o.height || 220;
      const m = { t: 10, r: 8, b: 26, l: o.yWidth || 46 };
      const svg = svgRoot(el, W, Hh);
      const items = o.items || [];
      const keys = o.series.map((x) => x.key);
      const totals = items.map((it) => keys.reduce((a, k) => a + (it.values[k] || 0), 0));
      const yMax = o.yMax || niceMax(Math.max(...totals, ...(o.refLines || []).map((r) => r.y), ...items.map((it) => it.prev || 0), 0) * 1.05);
      const iw = W - m.l - m.r, ih = Hh - m.t - m.b;
      const y = (v) => m.t + ih - (v / yMax) * ih;
      // griglia
      for (let g = 0; g <= 4; g++) {
        const v = (yMax / 4) * g, yy = y(v);
        s('line', { x1: m.l, x2: W - m.r, y1: yy, y2: yy, class: g === 0 ? 'axis' : 'grid' }, svg);
        const t = s('text', { x: m.l - 6, y: yy + 3.5, class: 'tick', 'text-anchor': 'end' }, svg);
        t.textContent = o.yFmt ? o.yFmt(v) : v;
      }
      const n = Math.max(items.length, 1);
      const step = iw / n;
      const bw = Math.max(2, Math.min(o.maxBar || 28, step * 0.72));
      const labelEvery = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(iw / (o.labelWidth || 54)))));
      items.forEach((it, i) => {
        const x = m.l + i * step + (step - bw) / 2;
        let acc = 0;
        const g = s('g', { class: 'bar-g' + (it.dim ? ' dim' : '') }, svg);
        const segs = o.series.filter((se) => (it.values[se.key] || 0) > 0);
        segs.forEach((se, si) => {
          const v = it.values[se.key] || 0;
          const y0 = y(acc), y1 = y(acc + v);
          const top = si === segs.length - 1;
          let h = y0 - y1;
          const gap = si > 0 && h > 3 ? 2 : 0; // spaziatore di 2px tra segmenti
          h -= gap;
          if (h > 0.3) {
            if (top) s('path', { d: barPath(x, y1, bw, h, 4), fill: se.color, class: 'bar' + (it.pattern ? ' hatched' : '') }, g);
            else s('rect', { x, y: y1, width: bw, height: h, fill: se.color, class: 'bar' + (it.pattern ? ' hatched' : '') }, g);
          }
          acc += v;
        });
        if (it.marker) s('circle', { cx: x + bw / 2, cy: y(totals[i]) - 7, r: 2.5, class: 'bar-marker' }, g);
        const hit = s('rect', { x: m.l + i * step, y: m.t, width: step, height: ih, class: 'hit' }, g);
        if (it.prev > 0) s('line', { x1: x - 2, x2: x + bw + 2, y1: y(it.prev), y2: y(it.prev), class: 'prev-mark' }, svg);
        hit.addEventListener('mouseenter', () => g.classList.add('hover'));
        hit.addEventListener('mouseleave', () => g.classList.remove('hover'));
        act(hit, it.label, o.onClick && !it.noClick ? (ev) => o.onClick(it, i, ev) : null, () => (o.tip ? o.tip(it, i) : `<b>${esc(it.label)}</b>`));
        svg.appendChild(hit);
        if (i % labelEvery === 0 || i === n - 1 && n < 14) {
          const t = s('text', { x: m.l + i * step + step / 2, y: Hh - 8, class: 'tick', 'text-anchor': 'middle' }, svg);
          t.textContent = it.label;
        }
      });
      for (const r of o.refLines || []) {
        const yy = y(r.y);
        s('line', { x1: m.l, x2: W - m.r, y1: yy, y2: yy, class: 'ref' + (r.cls ? ' ' + r.cls : '') }, svg);
        if (r.label) { const t = s('text', { x: W - m.r - 2, y: yy - 5, class: 'ref-label', 'text-anchor': 'end' }, svg); t.textContent = r.label; }
      }
    });
  }

  // ---------- linee / aree su asse temporale, con mirino
  function line(el, o) {
    mount(el, () => {
      const W = el.clientWidth || 600, Hh = o.height || 220;
      const m = { t: 12, r: 12, b: 26, l: o.yWidth || 42 };
      const svg = svgRoot(el, W, Hh);
      const all = o.series.flatMap((se) => se.points);
      if (!all.length) { el.innerHTML = '<div class="empty">Nessun dato</div>'; return; }
      const xMin = o.xMin ?? Math.min(...all.map((p) => p[0])), xMax = o.xMax ?? Math.max(...all.map((p) => p[0]));
      const yMax = o.yMax || niceMax(Math.max(...all.map((p) => p[1]), ...(o.refLines || []).map((r) => r.y)) * 1.08);
      const iw = W - m.l - m.r, ih = Hh - m.t - m.b;
      const x = (v) => m.l + ((v - xMin) / Math.max(1, xMax - xMin)) * iw;
      const y = (v) => m.t + ih - (Math.min(v, yMax) / yMax) * ih;
      for (let g = 0; g <= 4; g++) {
        const v = (yMax / 4) * g, yy = y(v);
        s('line', { x1: m.l, x2: W - m.r, y1: yy, y2: yy, class: g === 0 ? 'axis' : 'grid' }, svg);
        const t = s('text', { x: m.l - 6, y: yy + 3.5, class: 'tick', 'text-anchor': 'end' }, svg);
        t.textContent = o.yFmt ? o.yFmt(v) : Math.round(v);
      }
      for (const b of o.bands || []) {
        const x0 = x(Math.max(b.from, xMin)), x1 = x(Math.min(b.to, xMax));
        if (x1 > x0) s('rect', { x: x0, y: m.t, width: x1 - x0, height: ih, class: 'band ' + (b.cls || '') }, svg);
      }
      const ticks = o.xTicks ? o.xTicks(xMin, xMax) : [];
      for (const tk of ticks) {
        const xx = x(tk.v);
        if (xx < m.l - 1 || xx > W - m.r + 1) continue;
        s('line', { x1: xx, x2: xx, y1: m.t + ih, y2: m.t + ih + 4, class: 'axis' }, svg);
        const t = s('text', { x: xx, y: Hh - 8, class: 'tick', 'text-anchor': 'middle' }, svg);
        t.textContent = tk.label;
      }
      for (const r of o.refLines || []) {
        const yy = y(r.y);
        s('line', { x1: m.l, x2: W - m.r, y1: yy, y2: yy, class: 'ref' + (r.cls ? ' ' + r.cls : '') }, svg);
        if (r.label) { const t = s('text', { x: W - m.r - 2, y: yy - 5, class: 'ref-label', 'text-anchor': 'end' }, svg); t.textContent = r.label; }
      }
      for (const vl of o.vLines || []) {
        const xx = x(vl.x);
        if (xx < m.l || xx > W - m.r) continue;
        s('line', { x1: xx, x2: xx, y1: m.t, y2: m.t + ih, class: 'vline ' + (vl.cls || '') }, svg);
        if (vl.label) { const t = s('text', { x: xx + 4, y: m.t + 10, class: 'ref-label' }, svg); t.textContent = vl.label; }
      }
      for (const z of o.zones || []) {
        const up = z.points.map((p) => `${x(p[0]).toFixed(1)},${y(p[2]).toFixed(1)}`), dn = [...z.points].reverse().map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`);
        s('polygon', { points: up.concat(dn).join(' '), fill: z.color, class: 'zone' }, svg);
      }
      for (const se of o.series) {
        if (!se.points.length) continue;
        const d = se.points.map((p, i) => (i ? (se.step ? 'H' + x(p[0]).toFixed(1) + 'V' + y(p[1]).toFixed(1) : 'L' + x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)) : 'M' + x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1))).join('');
        if (se.area) {
          const a = d + `L${x(se.points[se.points.length - 1][0]).toFixed(1)},${y(0)}L${x(se.points[0][0]).toFixed(1)},${y(0)}Z`;
          s('path', { d: a, fill: se.color, class: 'area' }, svg);
        }
        s('path', { d, stroke: se.color, class: 'line' + (se.dashed ? ' dashed' : '') + (se.step ? ' step' : '') }, svg);
        if (se.lastDot) { const p = se.points[se.points.length - 1]; s('circle', { cx: x(p[0]), cy: y(p[1]), r: 4.5, fill: se.color, class: 'dot pulse-dot' }, svg); }
      }
      // mirino
      const cross = s('line', { y1: m.t, y2: m.t + ih, class: 'crosshair', opacity: 0 }, svg);
      const dots = o.series.map((se) => s('circle', { r: 4, fill: se.color, class: 'dot', opacity: 0 }, svg));
      const hit = s('rect', { x: m.l, y: m.t, width: iw, height: ih, class: 'hit' }, svg);
      hit.addEventListener('mousemove', (ev) => {
        const rect = svg.getBoundingClientRect();
        const xv = xMin + ((ev.clientX - rect.left - m.l) / iw) * (xMax - xMin);
        const rows = [];
        o.series.forEach((se, i) => {
          if (!se.points.length || se.noTip) { dots[i].setAttribute('opacity', 0); return; }
          let best = se.points[0];
          for (const p of se.points) if (Math.abs(p[0] - xv) < Math.abs(best[0] - xv)) best = p;
          dots[i].setAttribute('cx', x(best[0])); dots[i].setAttribute('cy', y(best[1])); dots[i].setAttribute('opacity', 1);
          rows.push({ se, p: best });
        });
        cross.setAttribute('x1', ev.clientX - rect.left); cross.setAttribute('x2', ev.clientX - rect.left); cross.setAttribute('opacity', 1);
        showTip(o.tip ? o.tip(xv, rows) : rows.map((r) => `${esc(r.se.label)}: ${r.p[1]}`).join('<br>'), ev);
      });
      if (o.onClick) { hit.classList.add('clickable'); hit.addEventListener('click', (ev) => { const rect = svg.getBoundingClientRect(); hideTip(); o.onClick(xMin + ((ev.clientX - rect.left - m.l) / iw) * (xMax - xMin), ev); }); }
      hit.addEventListener('mouseleave', () => { cross.setAttribute('opacity', 0); dots.forEach((d) => d.setAttribute('opacity', 0)); hideTip(); });
    });
  }

  // ---------- calendario stile GitHub
  function calendar(el, o) {
    mount(el, () => {
      const W = el.clientWidth || 700;
      const start = new Date(o.start); start.setHours(0, 0, 0, 0);
      const end = new Date(o.end); end.setHours(0, 0, 0, 0);
      const wd = (d) => (d.getDay() + 6) % 7; // lunedì = 0
      const first = new Date(start); first.setDate(first.getDate() - wd(first));
      const weeks = Math.ceil(((end - first) / 864e5 + 1) / 7);
      const left = 26, top = 18;
      const gap = 3;
      // i quadretti si allargano per riempire tutta la larghezza disponibile
      const cell = Math.max(6, Math.min(o.maxCell || 15, (W - left - 2) / weeks - gap));
      const Hh = top + 7 * (cell + gap) + 26;
      const svg = svgRoot(el, Math.max(W, left + weeks * (cell + gap)), Hh);
      const vals = Object.values(o.values).filter((v) => v > 0).sort((a, b) => a - b);
      const q = (p) => vals.length ? vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] : 0;
      const th = [q(0.25), q(0.5), q(0.75), q(0.93)];
      const level = (v) => !v ? 0 : v <= th[0] ? 1 : v <= th[1] ? 2 : v <= th[2] ? 3 : 4;
      ['Lun', '', 'Mer', '', 'Ven', '', ''].forEach((t, i) => { if (t) { const tx = s('text', { x: 0, y: top + i * (cell + gap) + cell - 2, class: 'tick' }, svg); tx.textContent = t; } });
      let lastMonth = -1;
      const d = new Date(first);
      const pad = (n) => String(n).padStart(2, '0');
      for (let w = 0; w < weeks; w++) {
        for (let r = 0; r < 7; r++) {
          const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
          if (d >= start && d <= end) {
            const v = o.values[key] || 0;
            const lv = level(v);
            const rect = s('rect', { x: left + w * (cell + gap), y: top + r * (cell + gap), width: cell, height: cell, rx: 3, class: `cal l${lv}` + (o.flags && o.flags[key] ? ' flag-' + o.flags[key] : '') + (key === o.today ? ' today' : '') + (o.today && key > o.today ? ' future' : '') }, svg);
            rect.style.setProperty('--c', o.color);
            rect.style.animationDelay = (w * 12) + 'ms';
            const kk = key, vv = v;
            act(rect, kk, o.onClick && vv ? (ev) => o.onClick(kk, vv, ev) : null, () => o.tip(kk, vv));
            if (r === 0 && d.getMonth() !== lastMonth) {
              lastMonth = d.getMonth();
              const t = s('text', { x: left + w * (cell + gap), y: 11, class: 'tick' }, svg);
              t.textContent = d.toLocaleDateString('it-IT', { month: 'short' });
            }
          }
          d.setDate(d.getDate() + 1);
        }
      }
      // legenda
      const ly = Hh - 14, lc = 11;
      const lt = s('text', { x: left, y: ly + 9, class: 'tick' }, svg); lt.textContent = 'meno';
      for (let i = 0; i < 5; i++) { const r = s('rect', { x: left + 34 + i * (lc + 3), y: ly, width: lc, height: lc, rx: 2.5, class: `cal l${i}` }, svg); r.style.setProperty('--c', o.color); r.style.animation = 'none'; }
      const lt2 = s('text', { x: left + 40 + 5 * (lc + 3), y: ly + 9, class: 'tick' }, svg); lt2.textContent = 'più';
    });
  }

  // ---------- matrice giorno × ora
  function matrix(el, o) {
    mount(el, () => {
      const W = el.clientWidth || 600;
      const left = o.left || 34, top = 4, cols = o.cols.length, rows = o.rows.length;
      const cw = Math.max(8, (W - left - 4) / cols - 2), ch = Math.min(o.left ? 26 : 22, Math.max(o.left ? 22 : 12, cw * 0.8));
      const Hh = top + rows * (ch + 2) + 20;
      const svg = svgRoot(el, W, Hh);
      const max = Math.max(...o.values.flat(), 0) || 1;
      o.rows.forEach((rl, r) => {
        const t = s('text', { x: 0, y: top + r * (ch + 2) + ch / 2 + 4, class: 'tick' }, svg); const mx = Math.floor((left - 6) / 5.6); t.textContent = rl.length > mx ? rl.slice(0, mx - 1) + '…' : rl;
        o.cols.forEach((cl, c) => {
          const v = o.values[r][c] || 0;
          const a = v ? 0.12 + 0.88 * Math.sqrt(v / max) : 0;
          const rect = s('rect', { x: left + c * (cw + 2), y: top + r * (ch + 2), width: cw, height: ch, rx: 3, class: 'mx' + (v ? '' : ' zero') + (o.mark && o.mark(r, c) ? ' marked' : '') }, svg);
          if (v) { rect.style.fill = o.color; rect.style.fillOpacity = a; }
          act(rect, `${rl} ${cl}`, o.onClick && v ? (ev) => o.onClick(r, c, v, ev) : null, () => o.tip(r, c, v));
        });
      });
      o.cols.forEach((cl, c) => { if (c % (!o.left && cols > 12 ? 3 : 1) === 0) { const t = s('text', { x: left + c * (cw + 2) + cw / 2, y: Hh - 4, class: 'tick', 'text-anchor': 'middle' }, svg); const mc = o.left ? Math.max(3, Math.floor(cw / 5.8)) : 9; t.textContent = cl.length > mc ? cl.slice(0, mc - 1) + '…' : cl; } });
    });
  }

  // ---------- ciambella
  function donut(el, o) {
    mount(el, () => {
      const size = Math.min(o.size || 180, el.clientWidth || 180);
      const svg = svgRoot(el, size, size);
      const total = o.items.reduce((a, b) => a + b.value, 0) || 1;
      const R = size / 2 - 4, r = R - (o.thickness || 22), cx = size / 2, cy = size / 2;
      let a0 = -Math.PI / 2;
      const gapA = o.items.length > 1 ? 0.025 : 0;
      o.items.forEach((it) => {
        const frac = it.value / total;
        if (frac <= 0) return;
        const a1 = a0 + frac * Math.PI * 2;
        const s0 = a0 + gapA / 2, s1 = Math.max(s0 + 0.001, a1 - gapA / 2);
        const large = s1 - s0 > Math.PI ? 1 : 0;
        const p = (rad, a) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
        const d = frac >= 0.999 ? `M${cx - R},${cy}A${R},${R} 0 1 1 ${cx + R},${cy}A${R},${R} 0 1 1 ${cx - R},${cy}M${cx - r},${cy}A${r},${r} 0 1 0 ${cx + r},${cy}A${r},${r} 0 1 0 ${cx - r},${cy}Z`
          : `M${p(R, s0)}A${R},${R} 0 ${large} 1 ${p(R, s1)}L${p(r, s1)}A${r},${r} 0 ${large} 0 ${p(r, s0)}Z`;
        const path = s('path', { d, fill: it.color, class: 'slice', 'fill-rule': 'evenodd' }, svg);
        act(path, it.label, o.onClick && !it.noClick ? (ev) => o.onClick(it, ev) : null, () => (o.tip ? o.tip(it, frac) : `<b>${esc(it.label)}</b> ${Math.round(frac * 100)}%`));
        a0 = a1;
      });
      if (o.center) {
        const t1 = s('text', { x: cx, y: cy + 2, class: 'donut-v', 'text-anchor': 'middle' }, svg); t1.textContent = o.center.value;
        const t2 = s('text', { x: cx, y: cy + 20, class: 'donut-l', 'text-anchor': 'middle' }, svg); t2.textContent = o.center.label;
      }
    });
  }

  // ---------- indicatore ad anello (270°)
  function gauge(el, o) {
    const size = o.size || 150;
    el.innerHTML = '';
    const svg = s('svg', { width: size, height: size, viewBox: '0 0 100 100', class: 'gauge-svg' }, el);
    const R = 42, C = 2 * Math.PI * R, arc = 0.75 * C;
    s('circle', { cx: 50, cy: 50, r: R, class: 'g-track', 'stroke-dasharray': `${arc} ${C}`, transform: 'rotate(135 50 50)' }, svg);
    if (o.ghost != null) s('circle', { cx: 50, cy: 50, r: R, class: 'g-ghost', 'stroke-dasharray': `${arc * Math.min(1, o.ghost / 100)} ${C}`, transform: 'rotate(135 50 50)' }, svg);
    if (o.low != null && o.high != null && o.high - o.low >= 1.5) { const a = o.low / 100 * arc, b = (o.high - o.low) / 100 * arc; s('circle', { cx: 50, cy: 50, r: R, class: 'g-range', 'stroke-dasharray': `${b} ${C}`, 'stroke-dashoffset': -a, transform: 'rotate(135 50 50)' }, svg); }
    const val = s('circle', { cx: 50, cy: 50, r: R, class: 'g-val', stroke: o.color, 'stroke-dasharray': `0 ${C}`, transform: 'rotate(135 50 50)' }, svg);
    if (o.pct != null) requestAnimationFrame(() => requestAnimationFrame(() => val.setAttribute('stroke-dasharray', `${arc * Math.max(0, Math.min(1, o.pct / 100))} ${C}`)));
    const t = s('text', { x: 50, y: 52, class: 'g-num', 'text-anchor': 'middle' }, svg);
    t.textContent = o.pct == null ? '–' : (o.approx ? '≈' : '') + Math.round(o.pct) + '%';
    if (o.sub) { const t2 = s('text', { x: 50, y: 66, class: 'g-sub', 'text-anchor': 'middle' }, svg); t2.textContent = o.sub; }
  }

  // ---------- mappa ad albero (un livello, con gruppi colorati)
  function treemap(el, o) {
    mount(el, () => {
      const W = el.clientWidth || 600, Hh = o.height || 280;
      const items = o.items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
      if (!items.length) { el.innerHTML = '<div class="empty">Nessun dato</div>'; return; }
      const svg = svgRoot(el, W, Hh);
      const total = items.reduce((a, b) => a + b.value, 0);
      const nodes = items.map((it) => ({ it, a: it.value / total * W * Hh }));
      let x = 0, y = 0, w = W, h = Hh;
      const worst = (row, side) => { const sm = row.reduce((p, n) => p + n.a, 0); return Math.max(...row.map((n) => Math.max(side * side * n.a / (sm * sm), sm * sm / (side * side * n.a)))); };
      const place = (row) => {
        const sm = row.reduce((p, n) => p + n.a, 0);
        if (w >= h) { const cw = sm / h; let yy = y; for (const n of row) { const nh = n.a / cw; draw(n, x, yy, cw, nh); yy += nh; } x += cw; w -= cw; }
        else { const rh = sm / w; let xx = x; for (const n of row) { const nw = n.a / rh; draw(n, xx, y, nw, rh); xx += nw; } y += rh; h -= rh; }
      };
      function draw(n, X, Y, ww, hh) {
        const it = n.it, g = s('g', { class: 'tm' }, svg);
        const bw = Math.max(0, ww - 2), bh = Math.max(0, hh - 2);
        const r = s('rect', { x: X + 1, y: Y + 1, width: bw, height: bh, rx: 4, fill: it.color, class: 'tm-r' }, g);
        if (bw > 56 && bh > 34) {
          const mx = Math.floor((bw - 16) / 6.6), t = s('text', { x: X + 9, y: Y + 19, class: 'tm-l' }, g); t.textContent = it.label.length > mx ? it.label.slice(0, mx - 1) + '…' : it.label;
          const t2 = s('text', { x: X + 9, y: Y + 34, class: 'tm-v' }, g); t2.textContent = it.text || '';
        }
        act(r, it.label, o.onClick && !it.noClick ? (ev) => o.onClick(it, ev) : null, () => o.tip(it, it.value / total));
      }
      let row = [];
      for (let i = 0; i < nodes.length; ) {
        const side = Math.max(1, Math.min(w, h)), n = nodes[i];
        if (!row.length || worst(row.concat(n), side) <= worst(row, side)) { row.push(n); i++; } else { place(row); row = []; }
      }
      if (row.length) place(row);
    });
  }

  // ---------- dispersione (assi logaritmici facoltativi)
  function scatter(el, o) {
    mount(el, () => {
      const W = el.clientWidth || 600, Hh = o.height || 260, m = { t: 10, r: 14, b: 38, l: 54 };
      const pts = o.points.filter((p) => p.x > 0 && p.y > 0);
      if (!pts.length) { el.innerHTML = '<div class="empty">Nessun dato</div>'; return; }
      const svg = svgRoot(el, W, Hh), iw = W - m.l - m.r, ih = Hh - m.t - m.b;
      const scale = (vals, log, from, len) => {
        let a = log ? Math.min(...vals) / 1.2 : 0, b = Math.max(...vals) * (log ? 1.2 : 1.05);
        if (o.max && !log) b = o.max;
        const f = log ? (v) => from + (Math.log(v / a) / Math.log(b / a)) * len : (v) => from + (v / b) * len;
        const ticks = [];
        if (log) { for (let e = Math.floor(Math.log10(a)); e <= Math.log10(b); e++) for (const k of (Math.log10(b / a) > 2.5 ? [1] : [1, 3])) { const v = k * 10 ** e; if (v >= a && v <= b) ticks.push(v); } if (!ticks.length) ticks.push(b / 1.2); } else for (let i = 0; i <= 4; i++) ticks.push(niceMax(b) / 4 * i);
        return { f, ticks: ticks.filter((t) => log || t <= b * 1.001) };
      };
      const X = scale(pts.map((p) => p.x), o.logX, m.l, iw), Y = scale(pts.map((p) => p.y), o.logY, m.t + ih, -ih);
      for (const t of Y.ticks) { const yy = Y.f(t); s('line', { x1: m.l, x2: W - m.r, y1: yy, y2: yy, class: 'grid' }, svg); const tx = s('text', { x: m.l - 6, y: yy + 3.5, class: 'tick', 'text-anchor': 'end' }, svg); tx.textContent = o.yFmt(t); }
      for (const t of X.ticks) { const tx = s('text', { x: X.f(t), y: m.t + ih + 16, class: 'tick', 'text-anchor': 'middle' }, svg); tx.textContent = o.xFmt(t); }
      s('line', { x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih, class: 'axis' }, svg);
      if (o.xLabel) { const tx = s('text', { x: W - m.r, y: Hh - 4, class: 'ref-label', 'text-anchor': 'end' }, svg); tx.textContent = o.xLabel; }
      if (o.diagonal) s('line', { x1: X.f(0), y1: Y.f(0), x2: X.f(o.max || 100), y2: Y.f(o.max || 100), class: 'ref' }, svg);
      for (const p of pts) {
        s('circle', { cx: X.f(p.x), cy: Y.f(p.y), r: 4.5, fill: p.color, class: 'sc-dot' }, svg);
        const h = s('circle', { cx: X.f(p.x), cy: Y.f(p.y), r: 12, class: 'hit' }, svg);
        act(h, p.label, o.onClick ? (ev) => o.onClick(p, ev) : null, () => o.tip(p));
      }
    });
  }

  // ---------- sparkline
  function spark(el, o) {
    mount(el, () => {
      const W = el.clientWidth || 200, Hh = o.height || 44;
      const svg = svgRoot(el, W, Hh);
      const v = o.values, n = v.length;
      const max = Math.max(...v, 1);
      const bw = W / n;
      v.forEach((x, i) => {
        const h = x ? Math.max(2, (x / max) * (Hh - 4)) : 1;
        const r = s('rect', { x: i * bw + 0.5, y: Hh - h, width: Math.max(1, bw - 1.5), height: h, rx: 1.5, fill: x ? o.color : 'var(--grid)', class: 'spark-bar' }, svg);
        if (o.tip) {
          r.addEventListener('mousemove', (ev) => showTip(o.tip(i, x), ev));
          r.addEventListener('mouseleave', hideTip);
        }
      });
    });
  }

  window.Charts = { bars, line, calendar, matrix, donut, gauge, spark, treemap, scatter, showTip, hideTip, niceMax, esc };
})();
