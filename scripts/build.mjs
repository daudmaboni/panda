// Type check, then the API as one file and the three web apps, all under dist/.
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { build as bundle } from 'esbuild';
import { build as buildWeb } from 'vite';

const root = resolve(import.meta.dirname, '..');
const demo = process.argv.includes('--demo');
// An inherited VITE_DEMO must not leak demo tools into a normal build.
if (demo) process.env.VITE_DEMO = 'true'; else delete process.env.VITE_DEMO;

if (spawnSync('npx', ['tsc', '-p', 'tsconfig.json', '--noEmit'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }).status) process.exit(1);
rmSync(resolve(root, 'dist'), { recursive: true, force: true });

const common = { bundle: true, platform: 'node', format: 'esm', target: 'node22', packages: 'external', sourcemap: true, alias: Object.fromEntries(['domain', 'contracts', 'providers'].map((p) => [`@ride/${p}`, resolve(root, `packages/${p}/src/index.ts`)])) };
await bundle({ ...common, entryPoints: [resolve(root, 'apps/api/src/server.ts')], outfile: resolve(root, 'dist/api/server.mjs') });
for (const app of ['rider', 'driver', 'admin']) await buildWeb({ root: resolve(root, 'apps', app), configFile: resolve(root, 'apps', app, 'vite.config.ts'), logLevel: 'warn' });

if (!demo) {
  const found = globSync('dist/web/**/*.{js,html}', { cwd: root }).filter((f) => /\/demo\/|\+25560000|Sogea hadi/.test(readFileSync(resolve(root, f), 'utf8')));
  if (found.length) { console.error(`Demo tools were found in a production build: ${found.join(', ')}`); process.exit(1); }
}
console.log(`\nBuilt dist/ (${demo ? 'DEMO: includes the demo switcher' : 'production: no demo tools'}).`);
