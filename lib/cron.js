// Cron a 5 campi (UTC) con validazione.
'use strict';
const MIN = 60e3, DAY = 864e5;
function field(spec, min, max, name) {
  const out = new Set();
  const bad = (why) => { throw new Error(`Cron: ${name} "${spec}" ${why}`); };
  for (const part of String(spec).split(',')) {
    const m = part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);
    if (!m) bad('non valido');
    const step = m[2] == null ? 1 : Number(m[2]);
    if (step < 1) bad('ha un passo nullo');
    let a = min, b = max;
    if (m[1] !== '*') { const [x, y] = m[1].split('-').map(Number); a = x; b = y != null ? y : (m[2] != null ? max : x); }
    if (a < min || b > max || a > b) bad(`fuori intervallo ${min}-${max}`);
    for (let v = a; v <= b; v += step) out.add(v);
  }
  return out;
}
function parse(expr) {
  const p = String(expr || '').trim().split(/\s+/);
  if (p.length !== 5) throw new Error('Cron: servono 5 campi');
  const dow = new Set([...field(p[4], 0, 7, 'giorno della settimana')].map((v) => v % 7));
  return { min: field(p[0], 0, 59, 'minuti'), hour: field(p[1], 0, 23, 'ore'), dom: field(p[2], 1, 31, 'giorno'), mon: field(p[3], 1, 12, 'mese'), dow, domAny: p[2] === '*', dowAny: p[4] === '*' };
}
// prossime `count` esecuzioni da `from` (compreso), cercando fino a un anno
function next(expr, from, count = 1, until = from + 366 * DAY) {
  const c = parse(expr), out = [];
  const d0 = new Date(from);
  for (let day = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate()); day < until && out.length < count; day += DAY) {
    const d = new Date(day);
    if (!c.mon.has(d.getUTCMonth() + 1)) continue;
    const okDom = c.dom.has(d.getUTCDate()), okDow = c.dow.has(d.getUTCDay());
    // regola standard: se giorno del mese e della settimana sono entrambi limitati, basta uno dei due
    const ok = c.domAny && c.dowAny ? true : c.domAny ? okDow : c.dowAny ? okDom : okDom || okDow;
    if (!ok) continue;
    for (const h of [...c.hour].sort((a, b) => a - b)) for (const m of [...c.min].sort((a, b) => a - b)) {
      const t = day + h * 60 * MIN + m * MIN;
      if (t >= from && t < until && out.length < count) out.push(t);
    }
  }
  return out;
}
// orario locale ricorrente: { time: "06:00", days: [0..6] }
function nextLocal(local, from, count = 1, until = from + 366 * DAY) {
  const [h, m] = local.time.split(':').map(Number), out = [];
  const d = new Date(from); d.setHours(h, m, 0, 0);
  if (d.getTime() < from) d.setDate(d.getDate() + 1);
  for (; d.getTime() < until && out.length < count; d.setDate(d.getDate() + 1)) if (local.days.includes(d.getDay())) out.push(d.getTime());
  return out;
}
module.exports = { parse, next, nextLocal };
