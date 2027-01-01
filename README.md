# node-agent-utils

<img src="https://github.com/kutuplabs.png?size=96" width="48" alt="Kutup Labs"> **By Kutup Labs** · free and open source

Four small, dependency-free Node utilities that came out of running unattended automation (agents, scheduled jobs) on Windows. Each one is a single file you can copy. Node 18+.

| File | What it does |
| --- | --- |
| `lib/atomic-write.mjs` | Synchronous tmp -> rename write that survives Windows file locks |
| `lib/win-hide.cjs` / `.mjs` | Makes every child process (and their children) start without a console window |
| `lib/log-rotate.mjs` | Size-based rotate + gzip for logs appended by a writer you do not control |
| `bin/vitest-reliable.mjs` | Runs vitest, kills it when it hangs silently, retries infrastructure failures once |

## Sample output

`log-rotate` on a 40 KB log with a 1 KB budget (real run):

```text
[log-rotate] big.log rotated and compressed (40000 bytes > 1024 budget)
```

## Install

Copy the files you need, or install the folder: `npm install /path/to/node-agent-utils`.

## Usage

### atomic-write

```js
import { writeJsonAtomicSync, writeStringAtomicSync } from 'node-agent-utils/atomic-write';
writeJsonAtomicSync('state/data.json', { ok: true });
```

The tmp name is unique per call (`<file>.<pid>.<n>.tmp`), `EPERM`/`EBUSY`/`EACCES`/`ENOENT` on rename are retried 5 times with a short backoff, and the last error is thrown.

### win-hide

```
node --require ./lib/win-hide.cjs app.js
```

or `import 'node-agent-utils/win-hide'` as the first import. It patches `spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync` and `fork` to default `windowsHide: true`, and adds itself to `NODE_OPTIONS` so Node grandchildren are patched too. An explicit `windowsHide: false` is respected.

### log-rotate

```
node lib/log-rotate.mjs --file app.log [--max-bytes 10485760] [--keep 1]
```

```js
import { rotateLog, readLogWithRotated } from 'node-agent-utils/log-rotate';
rotateLog('app.log', 10 * 1024 * 1024, 1); // -> { rotated, bytes, reason? }
```

Run it before the writer opens the file (for example at the top of the `.bat` that does `>> app.log`). The main file is removed after rotation; the writer recreates it. It never throws. If the log cannot be moved (on Windows, a writer still has it open), nothing is rotated and the older copies stay as they are. `--max-bytes` is a plain number of bytes; the command refuses a value or option it does not know.

### vitest-reliable

```
node bin/vitest-reliable.mjs [vitest args]
```

Needs `vitest` in the project it runs in. `VITEST_IDLE_MS` (default `240000`) is the silence ceiling. Behaviour:

1. No output for `VITEST_IDLE_MS` -> the process tree is killed and the run counts as an infrastructure failure.
2. Infrastructure failure (hang, crashed worker, out of memory) -> the whole run is retried once.
3. Ordinary failures -> only the failed files are re-run once with `VITEST_MAX_WORKERS=1` and your options; green there means green.
4. If those files do not explain the whole red run (an error outside a test, coverage on, `--bail` stopped it early) -> everything is re-run once with one worker instead. This takes longer.

## Test

```
node --test
```

## Limits

- `atomic-write` is synchronous and busy-waits up to ~250 ms in total while retrying; do not use it on a hot async path. It does not fsync.
- `win-hide` monkey-patches `child_process` globally and only reaches grandchildren that are Node processes. It has no effect outside Windows.
- `log-rotate` reads the whole file into memory to gzip it; keep the budget reasonable.
- `vitest-reliable` kills the process tree with `taskkill` on Windows and by process group on Linux and macOS. Re-running failed files can hide a genuinely order-dependent test. Output parsing follows vitest's current text format.

## Price

| Edition | Price |
|---|---|
| This repository (MIT) | Free |
| [Windows Unattended Kit](https://buy.polar.sh/polar_cl_im3MoG1KqeJrASbHcwp3CtucsLPaklqOmQkt04Aumav): scheduled tasks that survive a reboot without a logged-on user, no console windows, a port watchdog. Its `win-hide` module is the same one you get here for free | $15, one time |

## More from Kutup Labs

Other tools: [github.com/kutuplabs](https://github.com/kutuplabs). Turkish finance and regulation data APIs: [apify.com/kutuplabs](https://apify.com/kutuplabs).

## License

MIT
