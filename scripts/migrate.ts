import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { withClient } from './lib';

const dir = new URL('../db/migrations/', import.meta.url);

export async function migrate(url?: string, reset = false) {
  await withClient(async (db) => {
    await db.query('SELECT pg_advisory_lock(727274)');
    if (reset) {
      if (process.env.APP_MODE !== 'demo') throw new Error('--reset only works with APP_MODE=demo');
      await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    }
    await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Map((await db.query('SELECT name, checksum FROM schema_migrations')).rows.map((r) => [r.name, r.checksum]));
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = readFileSync(new URL(name, dir), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      if (done.has(name)) {
        if (done.get(name) !== checksum) throw new Error(`${name} was changed after it was applied. Add a new migration instead.`);
        continue;
      }
      await db.query('BEGIN');
      try {
        await db.query(sql);
        await db.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [name, checksum]);
        await db.query('COMMIT');
      } catch (err) { await db.query('ROLLBACK'); throw err; }
      if (!process.env.VITEST) console.log(`applied ${name}`);
    }
  }, url);
}

if (process.argv[1]?.endsWith('migrate.ts')) await migrate(undefined, process.argv.includes('--reset'));
