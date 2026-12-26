// Starts PostgreSQL with PostGIS: Docker Compose when Docker runs, otherwise a private local cluster in .data/pg.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, chownSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const down = process.argv[2] === 'down';
const PORT = process.env.DB_PORT ?? '5433';
const ok = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const compose = ['compose', '-f', join(root, 'infra/docker-compose.yml')];

if (!process.env.DB_LOCAL && ok('docker', ['info'])) {
  execFileSync('docker', [...compose, ...(down ? ['down'] : ['up', '-d', '--wait'])], { stdio: 'inherit' });
  process.exit(0);
}

const candidates = ['/usr/lib/postgresql', '/opt/homebrew/opt', '/usr/local/opt', '/Applications/Postgres.app/Contents/Versions'].flatMap((base) =>
  existsSync(base) ? readdirSync(base).filter((d) => /^(postgresql@)?\d+$/.test(d)).sort((a, b) => parseInt(b.replace(/\D/g, '')) - parseInt(a.replace(/\D/g, ''))).map((d) => join(base, d, 'bin')) : []);
const hasPostgis = (d) => {
  const share = spawnSync(join(d, 'pg_config'), ['--sharedir'], { encoding: 'utf8' }).stdout?.trim();
  return !!share && existsSync(join(share, 'extension/postgis.control'));
};
const bin = candidates.find((d) => existsSync(join(d, 'initdb')) && hasPostgis(d));
if (!bin) { console.error('Docker is not running and no local PostgreSQL with PostGIS was found. Start Docker Desktop, or install PostgreSQL 16+ with PostGIS.'); process.exit(1); }

// On macOS the server refuses to start without a valid locale ("postmaster became multithreaded during startup").
if (process.platform === 'darwin') process.env.LC_ALL ||= 'en_US.UTF-8';

const data = join(root, '.data/pg');
const asRoot = process.getuid?.() === 0;
const run = (cmd, args) => (asRoot ? spawnSync('runuser', ['-u', 'postgres', '--', join(bin, cmd), ...args], { stdio: 'inherit' }) : spawnSync(join(bin, cmd), args, { stdio: 'inherit' })).status;

if (down) process.exit(existsSync(data) ? run('pg_ctl', ['-D', data, '-m', 'fast', 'stop']) : 0);
if (!existsSync(join(data, 'PG_VERSION'))) {
  mkdirSync(data, { recursive: true });
  if (asRoot) chownSync(data, Number(execFileSync('id', ['-u', 'postgres'])), Number(execFileSync('id', ['-g', 'postgres'])));
  // Older macOS versions have no C.UTF-8 locale.
  if (run('initdb', ['-D', data, '-U', 'ride', '--auth=trust', '-E', 'UTF8', `--locale=${process.platform === 'darwin' ? 'C' : 'C.UTF-8'}`])) process.exit(1);
}
if (run('pg_isready', ['-q', '-h', '127.0.0.1', '-p', PORT]) !== 0) {
  if (run('pg_ctl', ['-D', data, '-w', '-l', join(data, 'server.log'), '-o', `-p ${PORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp`, 'start'])) process.exit(1);
}
const exists = execFileSync(join(bin, 'psql'), ['-h', '127.0.0.1', '-p', PORT, '-U', 'ride', '-d', 'postgres', '-tAc', "SELECT 1 FROM pg_database WHERE datname = 'ride'"]).toString().trim();
if (!exists) run('createdb', ['-h', '127.0.0.1', '-p', PORT, '-U', 'ride', 'ride']);
console.log(`PostgreSQL is ready on port ${PORT}`);
