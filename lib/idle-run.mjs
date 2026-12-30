import { spawn, spawnSync } from 'node:child_process';

// Kill the whole tree. POSIX: idleRun starts the command as its own process group, so the group is the tree.
// Windows: the timeout matters, a hung taskkill would freeze the caller forever.
export function killTree(pid) {
  if (!pid) return;
  if (process.platform !== 'win32') {
    try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ }
    return;
  }
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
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
    // A killed shell is not enough on POSIX: its children keep the output pipe open and 'close' never comes.
    const posix = process.platform !== 'win32';
    const child = spawn(cmd, { shell: true, env, windowsHide: true, detached: posix });
    // Being in its own group, the command no longer gets the terminal's Ctrl+C: pass it on.
    const signals = posix ? ['SIGINT', 'SIGTERM', 'SIGHUP'] : [];
    const onSignal = (sig) => { kill(child.pid); release(); process.kill(process.pid, sig); };
    const release = () => signals.forEach((sig) => process.removeListener(sig, onSignal));
    signals.forEach((sig) => process.on(sig, onSignal));
    let stdout = '';
    let stderr = '';
    let hung = false;
    let timer;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        hung = true;
        kill(child.pid);
      }, idleMs);
    };
    child.stdout.on('data', (d) => { stdout += d; arm(); });
    child.stderr.on('data', (d) => { stderr += d; arm(); });
    child.on('close', (status) => {
      clearTimeout(timer);
      release();
      resolve({ status: hung ? 1 : status, stdout, stderr, hung });
    });
    arm();
  });
}
