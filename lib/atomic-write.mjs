// Atomic write (tmp -> rename), synchronous, safe on Windows.
//
// Three details, each learned from a real failure:
//  - The tmp name is unique per CALL (pid + counter). pid alone is not enough: two writes in one
//    process could land on the same tmp file and interleave bytes, leaving "valid JSON + stale tail".
//  - EPERM/EBUSY/EACCES: on Windows, rename fails while a reader holds the target open. Retried.
//  - ENOENT: a tmp sweeper may delete the tmp file before the rename; the retry rewrites it.
//
// Errors are NOT swallowed: after the last attempt it throws. Whether to ignore is the caller's call.
import { mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';

const RETRYABLE = ['EPERM', 'EBUSY', 'EACCES', 'ENOENT'];
const ATTEMPTS = 5;

let tmpSeq = 0;

// Exported so the one real invariant ("two calls never get the same tmp name") can be tested without mocks.
export function tmpNameFor(file) {
  tmpSeq += 1;
  return `${file}.${process.pid}.${tmpSeq}.tmp`;
}

export function writeStringAtomicSync(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpNameFor(file);
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      writeFileSync(tmp, body, 'utf8');
      renameSync(tmp, file);
      return;
    } catch (err) {
      if (attempt === ATTEMPTS || !RETRYABLE.includes(err?.code)) {
        try { rmSync(tmp, { force: true }); } catch { /* tmp may stay behind */ }
        throw err;
      }
      const until = Date.now() + attempt * 25;
      while (Date.now() < until) { /* short busy wait: callers are synchronous anyway */ }
    }
  }
}

export function writeJsonAtomicSync(file, data) {
  writeStringAtomicSync(file, JSON.stringify(data, null, 2));
}
