import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  logLevel: 'info',
  // Some bundled CJS deps call require(); give ESM output a real one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
};

await Promise.all([
  // Plugin outputs are self-contained so installing the plugin needs no npm install.
  build({ ...common, entryPoints: ['packages/hooks/src/hook.ts'], outfile: 'plugin/dist/hook.js' }),
  build({ ...common, entryPoints: ['packages/mcp/src/server.ts'], outfile: 'plugin/dist/mcp.js' }),
  // The server keeps its native dependency external; it runs from a checkout with node_modules.
  build({ ...common, entryPoints: ['packages/server/src/main.ts'], outfile: 'packages/server/dist/main.js', external: ['better-sqlite3'] }),
]);

// Zip the plugin so the server can offer it as an archive-source marketplace.
mkdirSync('packages/server/dist', { recursive: true });
rmSync('packages/server/dist/spine-plugin.zip', { force: true });
execFileSync('zip', ['-qrX', '../packages/server/dist/spine-plugin.zip', '.', '-x', '*.DS_Store', '-x', '*.test.tsx', '-x', '*.test.ts'], { cwd: 'plugin' });
console.log('  packages/server/dist/spine-plugin.zip');
