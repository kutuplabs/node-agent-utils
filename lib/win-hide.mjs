// Side-effect import for ES modules: `import './lib/win-hide.mjs'`. Details in win-hide.cjs.
import { createRequire } from 'node:module';
createRequire(import.meta.url)('./win-hide.cjs');
