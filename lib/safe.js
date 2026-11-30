// Lettura e scrittura sicure: scrittura atomica, copie di riserva, recupero automatico dei file rovinati.
'use strict';
const fs = require('fs');
const path = require('path');

const notices = []; // problemi di recupero da mostrare nell'interfaccia
function notice(level, text) { notices.push({ t: Date.now(), level, text }); if (notices.length > 20) notices.shift(); }

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  try { fs.chmodSync(dir, 0o700); } catch { /* filesystem senza permessi */ }
}
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
function listBackups(file) {
  const dir = path.join(path.dirname(file), 'backup'), base = path.basename(file) + '.';
  try { return fs.readdirSync(dir).filter((f) => f.startsWith(base)).sort().reverse().map((f) => path.join(dir, f)); } catch { return []; }
}
// copia la versione attuale in backup/ (una per "timbro") e tiene le ultime `keep`
function backup(file, stamp, keep) {
  if (!fs.existsSync(file)) return;
  const dir = path.join(path.dirname(file), 'backup');
  ensureDir(dir);
  const dest = path.join(dir, `${path.basename(file)}.${stamp}`);
  if (!fs.existsSync(dest)) { fs.copyFileSync(file, dest); try { fs.chmodSync(dest, 0o600); } catch { /* */ } }
  for (const old of listBackups(file).slice(keep)) fs.unlinkSync(old);
}
// Legge un JSON. Se è rovinato lo mette da parte (.rovinato-…) e prova le copie, dalla più recente.
function readJSON(file, { fallback = null, label = path.basename(file), recover = false, valid = () => true } = {}) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (!recover || e.code !== 'ENOENT') return fallback;
    text = null;
  }
  if (text != null) {
    try { const v = JSON.parse(text); if (valid(v)) return v; } catch { /* rovinato */ }
    if (!recover) return fallback;
    const aside = `${file}.rovinato-${Date.now()}`;
    try { fs.renameSync(file, aside); } catch { /* */ }
  } else if (!listBackups(file).length) return fallback;
  for (const b of listBackups(file)) {
    try {
      const v = JSON.parse(fs.readFileSync(b, 'utf8'));
      if (valid(v)) { notice('warning', `${label}: file illeggibile, recuperata la copia ${path.basename(b).split('.').pop()}`); return v; }
    } catch { /* prova la successiva */ }
  }
  notice('critical', `${label}: file illeggibile e nessuna copia valida, ripartito dai valori iniziali (l'originale è conservato)`);
  return fallback;
}
module.exports = { ensureDir, writeAtomic, backup, listBackups, readJSON, notices, notice };
