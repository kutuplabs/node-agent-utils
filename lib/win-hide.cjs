'use strict';
// On Windows, make EVERY child process start without opening a console window.
// Gives the child_process functions a windowsHide:true default and carries itself to grandchildren
// through NODE_OPTIONS (they run a patched node too). An explicit windowsHide:false is left alone.
// Use: `node --require ./lib/win-hide.cjs app.js`, or `require('./lib/win-hide.cjs')` first thing.
const cp = require('child_process');
const util = require('util');
const path = require('path');

const SELF = path.join(__dirname, 'win-hide.cjs');
// NODE_OPTIONS splits on spaces and treats a backslash inside quotes as an escape character.
const FLAG = `--require="${SELF.replace(/\\/g, '/')}"`;
const isOpts = (x) => x && typeof x === 'object' && !Array.isArray(x);

function inject(args) {
  const a = [...args];
  let i = a.findIndex((x, k) => k > 0 && isOpts(x));
  if (i < 0) {
    const cb = a.findIndex((x) => typeof x === 'function');
    const end = cb < 0 ? a.length : cb;
    i = end;
    while (i > 1 && a[i - 1] == null) i--; // exec(cmd, undefined, cb): fill the empty options slot
    a.splice(i, end - i, {});
  }
  const o = { ...a[i] };
  if (o.windowsHide === undefined) o.windowsHide = true;
  const env = o.env || process.env;
  if (!String(env.NODE_OPTIONS || '').includes(FLAG)) o.env = { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS || ''} ${FLAG}`.trim() };
  a[i] = o;
  return a;
}

if (!cp.__winHide) {
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    const orig = cp[name];
    const w = function (...args) { return orig.apply(this, inject(args)); };
    if (orig[util.promisify.custom]) Object.defineProperty(w, util.promisify.custom, { value: (...args) => orig[util.promisify.custom](...inject(args)) });
    cp[name] = w;
  }
  cp.__winHide = true;
  try { require('module').syncBuiltinESMExports(); } catch { /* old node */ }
}
module.exports = { inject };
