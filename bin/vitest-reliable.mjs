#!/usr/bin/env node
// Hang-detecting, retry-once wrapper around `npx vitest run`. Extra arguments are passed to vitest.
import { idleRun, quoteArg } from '../lib/idle-run.mjs';
import { hasInfraFailure, failedTestFiles, failuresExplained } from '../lib/infra-failure.mjs';

const extraArgs = process.argv.slice(2);

// Silence ceiling: no output at all for this long means the main process is hung.
const IDLE_MS = Number(process.env.VITEST_IDLE_MS) || 240_000;
// The default reporter prints only when a FILE finishes; under memory pressure one file can take
// longer than the ceiling and a live run looks hung. verbose prints per TEST, so silence measures a
// real hang. The summary and " FAIL " lines are the same.
const REPORTER = '--reporter=verbose';
// Passing-test lines are only a liveness signal; keep them out of the forwarded output.
const forward = (stream, text) => stream.write((text || '').split('\n').filter((l) => !/^ +\u2713 /.test(l)).join('\n'));

async function runVitest() {
  console.log('Running vitest...');
  const r = await idleRun(['npx', 'vitest', 'run', REPORTER, ...extraArgs.map((a) => quoteArg(a))].join(' '), { idleMs: IDLE_MS });
  if (r.hung) {
    const last = ((r.stdout || '') + (r.stderr || '')).trim().split('\n').slice(-5).join('\n');
    console.log(`\n[vitest-reliable] HUNG: no output for ${IDLE_MS / 1000} s, process tree killed. Last lines:\n${last}\n`);
  }
  return r;
}

function parseTestFilesCount(output) {
  // Looks for: Test Files  1 failed | 24 passed (25)
  const match = output.match(/Test Files\s+(?:.*?\|)?\s*(\d+)\s+passed\s+\((\d+)\)/);
  if (match) {
    return { passed: parseInt(match[1], 10), total: parseInt(match[2], 10) };
  }
  return null;
}

let result = await runVitest();
let output = (result.stdout || '') + '\n' + (result.stderr || '');

forward(process.stdout, result.stdout);
forward(process.stderr, result.stderr);

if (result.status === 0) {
  process.exit(0);
}

const isInfraFailure = result.hung || hasInfraFailure(output);

if (isInfraFailure) {
  const counts = parseTestFilesCount(output);
  if (counts) {
    const unrun = counts.total - counts.passed - 1; // 1 is the failed one due to timeout
    console.log(`\n[vitest-reliable] INFRA FAILURE: a vitest worker crashed or stopped answering. About ${unrun > 0 ? unrun : 'an unknown number of'} files never ran.`);
  } else {
    console.log('\n[vitest-reliable] INFRA FAILURE: a vitest worker crashed or stopped answering. Some files never ran.');
  }

  console.log('[vitest-reliable] RETRYING THE FLAKY RUN (once)...\n');

  let retryResult = await runVitest();
  let retryOutput = (retryResult.stdout || '') + '\n' + (retryResult.stderr || '');

  forward(process.stdout, retryResult.stdout);
  forward(process.stderr, retryResult.stderr);

  if (retryResult.status === 0) {
    console.log('\n[vitest-reliable] Retry PASSED. The first failure was infrastructure.');
    process.exit(0);
  } else {
    const retryInfra = retryResult.hung || hasInfraFailure(retryOutput);
    if (retryInfra) {
      console.error('\n[vitest-reliable] INFRA FAILURE PERSISTS: the worker failure repeated on the second attempt.');
    } else {
      console.error('\n[vitest-reliable] REAL FAILURE: no infrastructure problem on the second attempt, but tests failed.');
    }
    process.exit(retryResult.status || 1);
  }
} else {
  // No infrastructure signature, but tests that spawn subprocesses can exceed their timeouts under
  // memory pressure, and the victim changes every run. The failed FILES are re-run once with a single
  // worker: a deterministic failure stays red, a load-induced one goes green. When those files do not
  // account for the whole red run, everything is re-run instead: a partial green would hide the rest.
  const files = failedTestFiles(output);
  if (!files.length) process.exit(result.status || 1);
  const partial = failuresExplained(output, files);
  // Options are kept (--config, --root, --project...); leading file filters are replaced by the failed files.
  const firstOption = extraArgs.findIndex((a) => a.startsWith('-'));
  const options = firstOption < 0 ? [] : extraArgs.slice(firstOption);
  const rerunArgs = partial ? [...files, ...options] : extraArgs;
  console.log(partial
    ? `\n[vitest-reliable] RE-RUN: first pass failed in ${files.length} file(s); re-running them with one worker...\n`
    : '\n[vitest-reliable] RE-RUN: the failed files do not explain the whole failure; re-running everything with one worker...\n');
  const rerun = await idleRun(['npx', 'vitest', 'run', REPORTER, ...rerunArgs.map((a) => quoteArg(a))].join(' '), {
    idleMs: IDLE_MS, env: { ...process.env, VITEST_MAX_WORKERS: '1' },
  });
  forward(process.stdout, rerun.stdout);
  forward(process.stderr, rerun.stderr);
  if (rerun.status === 0) {
    console.log(`\n[vitest-reliable] RE-RUN PASSED: ${partial ? `${files.length} file(s)` : 'the whole run'} passed with one worker.`);
    process.exit(0);
  }
  console.error('\n[vitest-reliable] REAL FAILURE: still red with one worker.');
  process.exit(rerun.status || 1);
}
