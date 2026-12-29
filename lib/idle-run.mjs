import { spawn, spawnSync } from 'node:child_process';

// Windows: kill the whole tree. The timeout matters: a hung taskkill would freeze the caller forever.
export function killTree(pid) {
  if (pid) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
}

// idleRun goes through the shell, so an argument with a space or a shell character needs quotes.
export function quoteArg(arg, platform = process.platform) {
  if (/^[\w@%+=:,./\\-]+$/.test(arg)) return arg;
  return platform === 'win32' ? `"${arg.replace(/"/g, '\\"')}"` : `'${arg.replace(/'/g, "'\\''")}'`;
}

/**
 * Runs a shell command; if not a single byte arrives on stdout/stderr for `idleMs`, kills the
 * process tree and resolves with { hung: true, status: 1 }. Turns a silent hang into a bounded failure.
 */
export function idleRun(cmd, { idleMs = 240_000, env = process.env, kill = killTree } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, { shell: true, env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    let hung = false;
    let timer;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        hung = true;
        if (process.platform === 'win32') kill(child.pid);
        // ponytail: on POSIX this kills the shell only; spawn detached + kill(-pid) if grandchildren survive.
        else child.kill('SIGKILL');
      }, idleMs);
    };
    child.stdout.on('data', (d) => { stdout += d; arm(); });
    child.stderr.on('data', (d) => { stderr += d; arm(); });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status: hung ? 1 : status, stdout, stderr, hung });
    });
    arm();
  });
}
