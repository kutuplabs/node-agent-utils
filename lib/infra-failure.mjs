// Is a red test run caused by the CODE or by the INFRASTRUCTURE? One list of signatures.
export const INFRA_FAILURE_SIGNATURES = [
  // the vitest worker crashed or stopped answering
  'Timeout waiting for worker to respond',
  'Failed to start forks worker',
  'Worker exited unexpectedly',
  // commit (page file) exhaustion: new processes cannot start at all, so the step fails within seconds
  'paging file is too small', // Windows, English
  'disk belle', // Windows, Turkish locale (ASCII prefix of the same message)
  'ENOMEM',
];

/** Returns the first matching infrastructure signature, or null. */
export function infraFailureSignature(text) {
  if (!text) return null;
  return INFRA_FAILURE_SIGNATURES.find((sig) => text.includes(sig)) ?? null;
}

export function hasInfraFailure(text) {
  return infraFailureSignature(text) !== null;
}

const stripAnsi = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');

/**
 * Unique test file paths from ` FAIL  <file> > test` and ` FAIL  <file> [ <file> ]` lines of vitest output;
 * passed back to vitest as filters. A project label before the path (`|unit|`, or padded when coloured) is dropped.
 */
export function failedTestFiles(text) {
  if (!text) return [];
  const paths = [...stripAnsi(text).matchAll(/^ FAIL (?:  \S.*?  | \|[^|\n]+\| | )(\S.*?)(?: > | \[ |$)/gm)].map((m) => m[1].trim());
  return [...new Set(paths)];
}

/**
 * Do the failed files account for the whole red run? Only then does re-running just those files prove anything.
 * False when the run also had errors outside a test, did not reach every file (--bail), measured coverage
 * (skipped on a red run), or when the FAIL lines do not add up to vitest's own count.
 */
export function failuresExplained(text, files) {
  const clean = stripAnsi(text || '');
  const line = /^ *Test Files +(.*) \((\d+)\)/m.exec(clean);
  if (!line || !files.length) return false;
  if (/^ *Errors +\d+ error/m.test(clean) || /^ *Coverage enabled with /m.test(clean)) return false;
  const count = (word) => Number(new RegExp(`(\\d+) ${word}`).exec(line[1])?.[1] ?? 0);
  const seen = ['failed', 'passed', 'skipped', 'todo'].reduce((sum, word) => sum + count(word), 0);
  return seen === Number(line[2]) && count('failed') === files.length;
}
