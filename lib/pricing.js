// Prezzi per modello. Le regole dell'utente (config.priceRules) vincono sul listino incluso.
'use strict';
const norm = (m) => String(m || '').toLowerCase().replace(/-\d{8}$/, '').replace(/\[.*\]$/, '');
// solo il modello esatto: una variante sconosciuta resta senza prezzo, invece di ereditarne uno sbagliato.
// Nelle regole dell'utente un asterisco finale vale per tutti i nomi che iniziano così.
const matches = (model, key) => (key.endsWith('*') ? model.startsWith(key.slice(0, -1)) : model === key);

function make(book, rules = []) {
  const cache = new Map();
  function entry(provider, model, t) {
    const m = norm(model);
    const dayRules = rules.filter((r) => r.provider === provider && matches(m, norm(r.match)) && (!r.from || t == null || t >= Date.parse(r.from + 'T00:00:00')));
    if (dayRules.length) {
      dayRules.sort((a, b) => norm(b.match).length - norm(a.match).length || String(b.from || '').localeCompare(String(a.from || '')));
      const r = dayRules[0];
      return { in: r.in, out: r.out, r: r.r, w5: r.w5 != null ? r.w5 : r.in * 1.25, w1: r.w1 != null ? r.w1 : r.in * 2, custom: true, key: norm(r.match) };
    }
    const ck = provider + ':' + m;
    if (cache.has(ck)) return cache.get(ck);
    let best = null;
    for (const k of Object.keys(book[provider] || {})) if (matches(m, k) && (!best || k.length > best.length)) best = k;
    const e = best ? { ...book[provider][best], key: best } : null;
    cache.set(ck, e);
    return e;
  }
  // costo scomposto per tipo di token; null se il modello non ha un prezzo
  function cost(provider, x, t) {
    const p = entry(provider, x.m, t);
    if (!p) return null;
    const ctx = x.i + (x.c5 || 0) + (x.c1 || 0) + x.r;
    const q = p.long && ctx > p.long.threshold ? p.long : p;
    let mult = 1;
    if (x.sp === 'fast' && p.fast) mult *= p.fast;
    if (x.geo === 'us') mult *= book.usGeoMultiplier || 1.1;
    const ci = x.i * q.in / 1e6 * mult, co = x.o * q.out / 1e6 * mult, cr = x.r * q.r / 1e6 * mult;
    const cw = ((x.c5 || 0) * (q.w5 || 0) + (x.c1 || 0) * (q.w1 || 0)) / 1e6 * mult;
    const cs = (x.ws || 0) * (book.webSearchPer1000 == null ? 10 : book.webSearchPer1000) / 1000;
    return { total: ci + co + cr + cw + cs, ci, co, cr, cw, cs };
  }
  return { entry, cost, norm };
}
module.exports = { make, norm, matches };
