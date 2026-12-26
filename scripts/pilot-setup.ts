import { personalCodeHash } from '../apps/api/src/modules/auth';
import { importZone, readZone, withClient } from './lib';

/** The owner signs in by code alone, so this number is only a placeholder the table needs. */
const OWNER_PHONE = '+255700000000';
const MIN_OWNER_CODE = 16;

/** Prepares the private trial. Safe to run at every start; a changed OWNER_CODE replaces the old one. */
export async function setUpPilot(env: NodeJS.ProcessEnv, url?: string) {
  if (env.APP_MODE !== 'pilot') throw new Error('The private trial only starts with APP_MODE=pilot');
  const code = (env.OWNER_CODE ?? '').replace(/[\s-]/g, '');
  if (code.length < MIN_OWNER_CODE) throw new Error(`OWNER_CODE must have at least ${MIN_OWNER_CODE} characters`);
  if ((env.APP_SECRET ?? '').length < 32) throw new Error('APP_SECRET must have at least 32 characters');
  const z = readZone(new URL('../db/pilot/sumbawanga.json', import.meta.url));
  await withClient(async (db) => {
    await db.query('BEGIN');
    if ((await db.query(`SELECT 1 FROM users WHERE phone_e164 LIKE '+25560000%' LIMIT 1`)).rowCount) throw new Error('This database holds demo people. The trial needs a database of its own.');
    const owner = (await db.query(`
      INSERT INTO users (phone_e164, name, verified_at) VALUES ($1, 'Mmiliki', now()) ON CONFLICT (phone_e164) DO UPDATE SET phone_e164 = excluded.phone_e164 RETURNING id`, [OWNER_PHONE])).rows[0]!.id as string;
    for (const role of ['OWNER', 'OPS', 'REVIEWER', 'DISPATCHER', 'ACCOUNTANT']) await db.query('INSERT INTO user_roles VALUES ($1, $2) ON CONFLICT DO NOTHING', [owner, role]);
    const hash = personalCodeHash(env.APP_SECRET!, owner, code);
    const changed = await db.query(`
      INSERT INTO personal_codes (user_id, code_hash) VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET code_hash = excluded.code_hash, created_at = now() WHERE personal_codes.code_hash <> excluded.code_hash`, [owner, hash]);
    if (changed.rowCount) await db.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [owner]);
    const { id } = await importZone(db, z);
    await db.query('UPDATE zones SET is_active = true, free_trial = true WHERE id = $1', [id]);
    for (const [cls, r] of Object.entries(z.fareRules)) {
      await db.query(`
        INSERT INTO fare_rules (zone_id, class, version, min_fare_tzs, base_tzs, per_km_tzs, per_min_tzs, commission_bps, levy_bps, valid_from, reason, status, decided_by, decided_at)
        VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, now(), 'Bei ya kulinganisha kwenye jaribio. Haitozwi.', 'APPROVED', $9, now()) ON CONFLICT DO NOTHING`,
      [id, cls, r.minFareTzs, r.baseTzs, r.perKmTzs, r.perMinTzs, r.commissionBps, r.levyBps, owner]);
    }
    await db.query('COMMIT');
    if (!process.env.VITEST) console.log(`private trial ready: ${z.name}, ${z.places.length} places`);
  }, url);
}

if (process.argv[1]?.endsWith('pilot-setup.ts')) await setUpPilot(process.env);
