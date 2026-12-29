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

/** Unique test file paths from ` FAIL  <file> ...` lines of vitest output; passed back to vitest as filters. */
export function failedTestFiles(text) {
  if (!text) return [];
  const clean = text.replace(/\u001b\[[0-9;]*m/g, '');
  const paths = [...clean.matchAll(/^ FAIL +([^|\s][^|\n]*?\.(?:test|spec)\.[cm]?[jt]sx?)\b/gm)].map((m) => m[1]);
  return [...new Set(paths)];
}
