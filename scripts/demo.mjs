// One command for a repeatable demo: database, migrations, seed, demo build, server.
// `npm run demo -- --reset` starts again from the same seed.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const reset = process.argv.includes('--reset');
const run = (script) => {
  const r = spawnSync('npm', ['run', '--silent', script], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status) process.exit(r.status ?? 1);
};
if (!existsSync(resolve(root, '.env'))) copyFileSync(resolve(root, '.env.example'), resolve(root, '.env'));
process.loadEnvFile(resolve(root, '.env'));
if (process.env.APP_MODE !== 'demo') { console.error('The demo only runs with APP_MODE=demo.'); process.exit(1); }

// Checked first, so that a demo that is already running keeps its data.
const port = Number(process.env.PORT ?? 4000);
const free = await new Promise((done) => { const s = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => s.close(() => done(true))); });
if (!free) { console.error(`Mlango ${port} unatumika. Simamisha demo au "npm run dev" iliyo wazi, au badilisha PORT kwenye .env.`); process.exit(1); }

run('db:up');
if (reset) run('db:reset'); else { run('db:migrate'); run('db:seed'); }
if (!process.argv.includes('--no-build')) run('build:demo');

const url = `http://localhost:${port}`;
const server = spawn(process.execPath, ['--enable-source-maps', resolve(root, 'dist/api/server.mjs')], { cwd: root, stdio: 'inherit', env: { ...process.env, WEB_DIST: resolve(root, 'dist/web') } });
server.on('exit', (code) => process.exit(code ?? 0));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => server.kill(s));
console.log(`\n  Abiria  ${url}/abiria/\n  Dereva  ${url}/dereva/\n  Admin   ${url}/admin/\n  Data ni za kubuni. Hakuna ujumbe wala malipo halisi. Ctrl+C kusimamisha.\n`);
