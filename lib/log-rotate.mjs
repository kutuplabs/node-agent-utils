// Size-based log rotation for files appended by something you do not control (e.g. `>> app.log`
// from a scheduled task). Call it BEFORE the writer opens the file.
// Rotates file -> file.1.gz -> file.2.gz ... (oldest dropped). The rotated copy is gzipped at once,
// no plain-text copy is left. After rotation the main file does NOT exist; the writer recreates it.
// Fail-soft: never throws, returns { rotated:false, reason } instead.
import { statSync, renameSync, unlinkSync, existsSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB budget
export const DEFAULT_KEEP = 1; // rotated copies kept (app.log.1.gz)

export function rotateLog(file, maxBytes = DEFAULT_MAX_BYTES, keep = DEFAULT_KEEP) {
  if (!existsSync(file)) return { rotated: false, reason: 'no file' };
  let bytes;
  try {
    bytes = statSync(file).size;
  } catch (err) {
    return { rotated: false, reason: `stat failed: ${err.message}` };
  }
  if (bytes <= maxBytes) return { rotated: false, bytes, reason: 'within budget' };

  try {
    for (let n = keep; n >= 1; n -= 1) {
      const dst = `${file}.${n}.gz`;
      if (n === keep) {
        try { unlinkSync(dst); } catch { /* may not exist */ }
      }
      // Plain-text leftovers from an uncompressed rotation scheme have no owner: sweep them.
      try { unlinkSync(`${file}.${n}`); } catch { /* may not exist */ }
      if (n === 1) {
        writeFileSync(dst, gzipSync(readFileSync(file)));
        unlinkSync(file);
      } else {
        const src = `${file}.${n - 1}.gz`;
        if (existsSync(src)) {
          try { renameSync(src, dst); } catch { /* EPERM/EBUSY: the next run retries */ }
        }
      }
    }
    return { rotated: !existsSync(file), bytes };
  } catch (err) {
    return { rotated: false, bytes, reason: `rotation failed: ${err.message}` };
  }
}

// For logs whose history is read as evidence: rotated `.1.gz` + current file as one text,
// in chronological order. null if neither exists.
export function readLogWithRotated(file) {
  const parts = [];
  try { parts.push(gunzipSync(readFileSync(`${file}.1.gz`)).toString('utf8')); } catch { /* no rotated copy */ }
  try { parts.push(readFileSync(file, 'utf8')); } catch { /* no current file */ }
  return parts.length ? parts.join('') : null;
}

function argValue(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

// CLI only when run directly; importing has no side effects.
// realpath: npm installs a local folder as a link, so argv[1] and import.meta.url can name the same file differently.
if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const FILE = argValue('--file', null);
  if (!FILE) {
    console.error('usage: node lib/log-rotate.mjs --file <log> [--max-bytes N] [--keep N]');
    process.exit(2);
  }
  const MAX_BYTES = Number(argValue('--max-bytes', String(DEFAULT_MAX_BYTES)));
  const KEEP = Number(argValue('--keep', String(DEFAULT_KEEP)));

  const result = rotateLog(FILE, MAX_BYTES, KEEP);
  if (result.rotated) {
    console.log(`[log-rotate] ${path.basename(FILE)} rotated and compressed (${result.bytes} bytes > ${MAX_BYTES} budget)`);
  } else {
    console.log(`[log-rotate] no rotation needed (${result.reason}${result.bytes ? `, ${result.bytes} bytes` : ''})`);
  }
}
