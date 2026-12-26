import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { databaseUrl } from './lib';

/** pg_dump must be at least as new as the server, so an installed server's own tools are preferred. */
function tool(name: string) {
  for (const base of ['/usr/lib/postgresql', '/opt/homebrew/opt', '/usr/local/opt', '/Applications/Postgres.app/Contents/Versions']) {
    if (!existsSync(base)) continue;
    for (const d of readdirSync(base).filter((x) => /^(postgresql@)?\d+$/.test(x)).sort().reverse()) if (existsSync(join(base, d, 'bin', name))) return join(base, d, 'bin', name);
  }
  return name;
}
function run(name: string, args: string[], input?: string) {
  const r = spawnSync(tool(name), args, { encoding: 'utf8', input, maxBuffer: 2 ** 30 });
  if (r.error || r.status !== 0) throw new Error(`${name} failed: ${r.error?.message ?? r.stderr}`);
  return r.stdout;
}
async function query<T>(url: string, fn: (c: pg.Client) => Promise<T>) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}
const fingerprint = (url: string) => query(url, async (c) => (await c.query(`
  SELECT (SELECT coalesce(json_agg(x ORDER BY account), '[]') FROM (SELECT account, sum(debit)::text AS debit, sum(credit)::text AS credit FROM ledger_entries GROUP BY account) x) AS ledger,
         (SELECT coalesce(sum(amount_tzs), 0)::text FROM payments WHERE status = 'PAID') AS paid,
         (SELECT coalesce(json_agg(x ORDER BY state), '[]') FROM (SELECT state, count(*)::text AS n, coalesce(sum(final_fare_tzs), 0)::text AS fares FROM rides GROUP BY state) x) AS rides,
         (SELECT count(*)::text FROM ride_events) AS events, (SELECT count(*)::text FROM audit_log) AS audit`)).rows[0]);

/** Takes a real backup, restores it into a throwaway database and compares the money, rides and logs. */
export async function backupCheck(url: string, dir = 'backups') {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `ride-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
  const before = await fingerprint(url);
  run('pg_dump', ['--format=custom', '--no-owner', `--file=${file}`, url]);
  const name = `ride_restore_${Date.now()}`;
  const target = new URL(url);
  target.pathname = `/${name}`;
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  await query(adminUrl.href, (c) => c.query(`CREATE DATABASE ${name}`));
  try {
    // Tools newer than the server write one setting that an older server does not know. It is the only line left out.
    const sql = run('pg_restore', ['--no-owner', '--file=-', file]).replace(/^SET transaction_timeout = 0;$/m, '');
    run('psql', ['--quiet', '--no-psqlrc', '--set=ON_ERROR_STOP=1', `--dbname=${target.href}`], sql);
    const after = await fingerprint(target.href);
    return { file, before, after, matches: JSON.stringify(before) === JSON.stringify(after) };
  } finally {
    await query(adminUrl.href, (c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
  }
}

if (process.argv[1]?.endsWith('backup-check.ts')) {
  const r = await backupCheck(databaseUrl());
  console.log(JSON.stringify(r, null, 2));
  if (!r.matches) { console.error('The restored database does not match.'); process.exit(1); }
  console.log('Restore verified: ledger, payments, rides and logs match.');
}
