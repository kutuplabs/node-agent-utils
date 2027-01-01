// Size-based log rotation for files appended by something you do not control (e.g. `>> app.log`
// from a scheduled task). Call it BEFORE the writer opens the file.
// Rotates file -> file.1.gz -> file.2.gz ... (oldest dropped). The rotated copy is gzipped at once,
// no plain-text copy is left. After rotation the main file does NOT exist; the writer recreates it.
// Fail-soft: never throws, returns { rotated:false, reason } instead. Older copies are touched only after the
// log itself has been moved aside and compressed, so a log that is still open costs no history.
import { statSync, renameSync, unlinkSync, existsSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB budget
export const DEFAULT_KEEP = 1; // rotated copies kept (app.log.1.gz)

export function rotateLog(file, maxBytes = DEFAULT_MAX_BYTES, keep = DEFAULT_KEEP) {
  if (!(Number.isFinite(maxBytes) && maxBytes >= 0)) return { rotated: false, reason: 'maxBytes must be a number of bytes' };
  if (!(Number.isInteger(keep) && keep >= 1)) return { rotated: false, reason: 'keep must be a whole number, 1 or more' };
  const aside = `${file}.rotating`;
  let bytes;
  try {
    // A copy left by a run that died half way is older than the current log: store it first.
    if (existsSync(aside)) store(file, aside, keep);
    if (!existsSync(file)) return { rotated: false, reason: 'no file' };
    bytes = statSync(file).size;
    if (bytes <= maxBytes) return { rotated: false, bytes, reason: 'within budget' };
    renameSync(file, aside); // On Windows this fails while a writer has the log open; nothing has changed yet.
  } catch (err) {
    return { rotated: false, bytes, reason: `rotation failed: ${err.message}` };
  }
  try {
    store(file, aside, keep);
    return { rotated: true, bytes };
  } catch (err) {
    try { if (existsSync(aside) && !existsSync(file)) renameSync(aside, file); } catch { /* the next run stores it */ }
    return { rotated: false, bytes, reason: `rotation failed: ${err.message}` };
  }
}

function store(file, aside, keep) {
  const packed = `${aside}.gz`;
  writeFileSync(packed, gzipSync(readFileSync(aside)));
  for (let n = keep; n >= 1; n -= 1) {
    // Plain-text leftovers from an uncompressed rotation scheme have no owner: sweep them.
    try { unlinkSync(`${file}.${n}`); } catch { /* may not exist */ }
    const src = `${file}.${n - 1}.gz`;
    if (n > 1 && existsSync(src)) renameSync(src, `${file}.${n}.gz`);
  }
  renameSync(packed, `${file}.1.gz`);
  unlinkSync(aside);
}

// For logs whose history is read as evidence: rotated `.1.gz` + current file as one text,
// in chronological order. null if neither exists.
export function readLogWithRotated(file) {
  const parts = [];
  try { parts.push(gunzipSync(readFileSync(`${file}.1.gz`)).toString('utf8')); } catch { /* no rotated copy */ }
  try { parts.push(readFileSync(file, 'utf8')); } catch { /* no current file */ }
  return parts.length ? parts.join('') : null;
}

function parseCli(argv) {
  const opts = { '--file': null, '--max-bytes': String(DEFAULT_MAX_BYTES), '--keep': String(DEFAULT_KEEP) };
  for (let i = 0; i < argv.length; i += 1) {
    const [, name, inline] = /^(--[^=]+)(?:=(.*))?$/.exec(argv[i]) ?? [];
    if (!name || !(name in opts)) return { error: `unknown option: ${argv[i]}` };
    const value = inline ?? argv[i += 1];
    if (!value) return { error: `${name} needs a value` };
    opts[name] = value;
  }
  if (!opts['--file']) return { error: '--file is missing' };
  if (!/^\d+$/.test(opts['--max-bytes'])) return { error: `--max-bytes takes a number of bytes, not "${opts['--max-bytes']}" (10 MB is 10485760)` };
  if (!/^[1-9]\d*$/.test(opts['--keep'])) return { error: `--keep takes a whole number, 1 or more, not "${opts['--keep']}"` };
  return { file: opts['--file'], maxBytes: Number(opts['--max-bytes']), keep: Number(opts['--keep']) };
}

// CLI only when run directly; importing has no side effects.
// realpath: npm installs a local folder as a link, so argv[1] and import.meta.url can name the same file differently.
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const USAGE = 'usage: node lib/log-rotate.mjs --file <log> [--max-bytes N] [--keep N]';
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    process.exit(0);
  }
  const { error, file, maxBytes, keep } = parseCli(argv);
  if (error) {
    console.error(`[log-rotate] ${error}\n${USAGE}`);
    process.exit(2);
  }

  const result = rotateLog(file, maxBytes, keep);
  const size = result.bytes === undefined ? '' : `, ${result.bytes} bytes`;
  if (result.rotated) {
    console.log(`[log-rotate] ${path.basename(file)} rotated and compressed (${result.bytes} bytes > ${maxBytes} budget)`);
  } else if (result.reason.startsWith('rotation failed')) {
    console.error(`[log-rotate] NOT rotated, older copies kept (${result.reason}${size})`);
  } else {
    console.log(`[log-rotate] no rotation needed (${result.reason}${size})`);
  }
}
