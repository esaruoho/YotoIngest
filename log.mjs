// REPORT-CARD >> features/yoto-sync.feature
// Everything shown in the Terminal is also written to logs/yoto.log, with timestamps.
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';

const MAX = 1024 * 1024; // then it becomes yoto.previous.log
let file;

export function record(level, text) {
  if (!file) return;
  const d = new Date();
  const at = new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', ' ');
  // One-time login values are of no use in a log.
  const clean = text.replace(/\b(code|state|code_challenge)=[^&\s]+/g, '$1=<hidden>');
  try {
    appendFileSync(file, clean.split('\n').map((l) => `${at} [${process.pid}] ${level} ${l}\n`).join(''), { mode: 0o600 });
  } catch { /* a full disk or similar must not stop the sync */ }
}

export function startLog(root, command) {
  try {
    const dir = path.join(root, 'logs');
    mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'yoto.log');
    if (existsSync(file) && statSync(file).size > MAX) renameSync(file, path.join(dir, 'yoto.previous.log'));
  } catch (e) { file = undefined; console.error(`No log file: ${e.message}`); }
  for (const [name, level] of [['log', 'INFO '], ['error', 'ERROR']]) {
    const show = console[name].bind(console);
    console[name] = (...a) => { show(...a); record(level, format(...a)); };
  }
  record('START', command);
  process.on('exit', (code) => record('STOP ', `exit code ${code}`));
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]])
    process.on(sig, () => { record('STOP ', `${sig} (window closed or stopped by hand)`); process.exit(code); });
  for (const ev of ['uncaughtException', 'unhandledRejection'])
    process.on(ev, (e) => { console.error(e?.stack || String(e)); process.exit(1); });
}
