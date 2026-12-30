import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, symlinkSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpNameFor, writeJsonAtomicSync } from '../lib/atomic-write.mjs';
import { rotateLog, readLogWithRotated } from '../lib/log-rotate.mjs';
import { idleRun, quoteArg } from '../lib/idle-run.mjs';
import { hasInfraFailure, failedTestFiles } from '../lib/infra-failure.mjs';

const dir = mkdtempSync(join(tmpdir(), 'agent-utils-'));

test('atomic write: unique tmp names, creates parent dirs, leaves no tmp file', () => {
  assert.notEqual(tmpNameFor('a.json'), tmpNameFor('a.json'));
  const file = join(dir, 'nested', 'data.json');
  writeJsonAtomicSync(file, { a: 1 });
  writeJsonAtomicSync(file, { a: 2 });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { a: 2 });
  assert.deepEqual(readdirSync(join(dir, 'nested')), ['data.json']);
});

test('log rotate: within budget is untouched; over budget is gzipped and the main file removed', () => {
  const log = join(dir, 'app.log');
  writeFileSync(log, 'old\n');
  assert.equal(rotateLog(log, 100).rotated, false);
  writeFileSync(log, 'x'.repeat(200));
  assert.equal(rotateLog(log, 100).rotated, true);
  assert.equal(existsSync(log), false);
  assert.equal(gunzipSync(readFileSync(`${log}.1.gz`)).length, 200);
  writeFileSync(log, 'new');
  assert.equal(readLogWithRotated(log), `${'x'.repeat(200)}new`);
  assert.equal(rotateLog(join(dir, 'missing.log')).rotated, false);
});

test('win-hide: injects windowsHide:true, respects an explicit false, propagates via NODE_OPTIONS', () => {
  const { inject } = createRequire(import.meta.url)('../lib/win-hide.cjs');
  const [, , opts] = inject(['node', ['-v']]);
  assert.equal(opts.windowsHide, true);
  assert.match(opts.env.NODE_OPTIONS, /--require=.*win-hide\.cjs/);
  assert.equal(inject(['node', ['-v'], { windowsHide: false }])[2].windowsHide, false);
  const cb = () => {};
  assert.equal(inject(['echo hi', cb])[2], cb);
});

test('idleRun: a normal command returns its output; a silent one is killed and flagged hung', async () => {
  const ok = await idleRun('node -e "console.log(42)"', { idleMs: 10_000 });
  assert.deepEqual([ok.status, ok.stdout.trim(), ok.hung], [0, '42', false]);
  const hung = await idleRun('node -e "setTimeout(()=>{},60000)"', { idleMs: 500 });
  assert.deepEqual([hung.status, hung.hung], [1, true]);
});

// npx starts vitest as a grandchild that inherits the output pipe; killing only the shell left the run hanging.
test('idleRun: a silent grandchild is killed too, and the run ends', { timeout: 20_000 }, async () => {
  const pidFile = join(dir, 'grandchild.pid');
  const app = join(dir, 'parent.mjs');
  writeFileSync(app, `import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';
const c = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { stdio: 'inherit' });
writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); setTimeout(()=>{},60000);`);
  const r = await idleRun(`node ${quoteArg(app)}`, { idleMs: 2_000 });
  assert.deepEqual([r.status, r.hung], [1, true]);
  await new Promise((ok) => setTimeout(ok, 500));
  assert.throws(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0));
});

test('infra-failure: signatures and failed-file extraction', () => {
  assert.equal(hasInfraFailure('Error: Worker exited unexpectedly'), true);
  assert.equal(hasInfraFailure('AssertionError: expected 1 to be 2'), false);
  assert.deepEqual(failedTestFiles(' FAIL  src/a.test.ts > x\n FAIL  src/a.test.ts > y\n FAIL  lib/b.spec.mjs > z\n'), ['src/a.test.ts', 'lib/b.spec.mjs']);
});

test('win-hide: works from a folder with a space, and accepts undefined or null options before a callback', () => {
  const at = mkdtempSync(join(tmpdir(), 'win hide '));
  const hide = join(at, 'win-hide.cjs');
  copyFileSync(new URL('../lib/win-hide.cjs', import.meta.url), hide);
  const app = join(at, 'app.cjs');
  writeFileSync(app, `const cp = require('child_process'); const cb = (e, out) => console.log(e || out.trim());
    cp.exec('echo a', undefined, cb); cp.exec('echo b', null, cb);
    console.log(cp.spawnSync(process.execPath, ['-p', "'c' + !!require('child_process').__winHide"], { encoding: 'utf8' }).stdout.trim());`);
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, ['--require', hide, app], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split(/\s+/).sort(), ['a', 'b', 'ctrue']);
});

test('log-rotate CLI works through a linked folder, which is how npm installs a local path', () => {
  const at = mkdtempSync(join(tmpdir(), 'linked '));
  symlinkSync(fileURLToPath(new URL('..', import.meta.url)), join(at, 'pkg'), 'junction');
  const log = join(at, 'b.log');
  writeFileSync(log, 'x'.repeat(200));
  const r = spawnSync(process.execPath, [join(at, 'pkg', 'lib', 'log-rotate.mjs'), '--file', log, '--max-bytes', '100'], { encoding: 'utf8' });
  assert.match(r.stdout, /rotated and compressed/);
  assert.equal(existsSync(`${log}.1.gz`), true);
});

test('arguments and failed files with spaces stay in one piece', async () => {
  assert.equal(quoteArg('src/a.test.ts'), 'src/a.test.ts');
  const r = await idleRun(['node', '-p', 'process.argv.length', '--', 'a b & c'].map((a) => quoteArg(a)).join(' '), { idleMs: 10_000 });
  assert.equal(r.stdout.trim(), '2');
  assert.deepEqual(failedTestFiles(' FAIL  my dir/a.test.ts > x\n FAIL  |unit| src/b.test.ts > y\n'), ['my dir/a.test.ts']);
});
