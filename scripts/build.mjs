// Type check, then the API as one file and the three web apps, all under dist/ (or BUILD_OUT).
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { build as bundle } from 'esbuild';
import { build as buildWeb } from 'vite';

const root = resolve(import.meta.dirname, '..');
const demo = process.argv.includes('--demo');
// The browser tests keep a trial build next to the demo build.
const out = process.env.BUILD_OUT || 'dist';
const pilot = process.argv.includes('--pilot');
// An inherited VITE_DEMO must not leak demo tools into a normal build.
if (pilot) process.env.VITE_PILOT = 'true'; else delete process.env.VITE_PILOT;
if (demo) process.env.VITE_DEMO = 'true'; else delete process.env.VITE_DEMO;

if (spawnSync('npx', ['tsc', '-p', 'tsconfig.json', '--noEmit'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }).status) process.exit(1);
rmSync(resolve(root, out), { recursive: true, force: true });

const common = { bundle: true, platform: 'node', format: 'esm', target: 'node22', packages: 'external', sourcemap: true, alias: Object.fromEntries(['domain', 'contracts', 'providers'].map((p) => [`@ride/${p}`, resolve(root, `packages/${p}/src/index.ts`)])) };
await bundle({ ...common, entryPoints: [resolve(root, 'apps/api/src/server.ts')], outfile: resolve(root, out, 'api/server.mjs') });
for (const app of ['rider', 'driver', 'admin']) await buildWeb({ root: resolve(root, 'apps', app), configFile: resolve(root, 'apps', app, 'vite.config.ts'), logLevel: 'warn' });

if (!demo) {
  const found = globSync(`${out}/web/**/*.{js,html}`, { cwd: root }).filter((f) => /\/demo\/|\+25560000|Sogea hadi/.test(readFileSync(resolve(root, f), 'utf8')));
  if (found.length) { console.error(`Demo tools were found in a production build: ${found.join(', ')}`); process.exit(1); }
}
console.log(`\nBuilt ${out}/ (${demo ? 'DEMO: includes the demo switcher' : pilot ? 'PRIVATE TRIAL: personal codes, no demo tools' : 'production: no demo tools'}).`);
