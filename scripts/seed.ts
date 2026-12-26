import { DRIVER_DOCUMENTS, VEHICLE_DOCUMENTS } from '@ride/domain';
import { encrypt } from '../apps/api/src/core/crypto';
import type { Db } from '../apps/api/src/core/db';
import { DEMO_ACCOUNTS, DEMO_ID } from '../db/seeds/demo-accounts';
import { importZone, readZone, withClient } from './lib';

interface Car { n: number; driver: number; plate: string; cls: 'BODA' | 'BAJAJI'; colour: string; model: string; status: string; docs: 'OK' | 'PENDING' | 'EXPIRED' }
const CARS: Car[] = [
  { n: 1, driver: 11, plate: 'DEMO 001', cls: 'BODA', colour: 'Zambarau', model: 'Boda ya mfano', status: 'APPROVED', docs: 'OK' },
  { n: 2, driver: 12, plate: 'DEMO 002', cls: 'BODA', colour: 'Nyekundu', model: 'Boda ya mfano', status: 'APPROVED', docs: 'OK' },
  { n: 3, driver: 13, plate: 'DEMO 003', cls: 'BAJAJI', colour: 'Njano', model: 'Bajaji ya mfano', status: 'APPROVED', docs: 'OK' },
  { n: 4, driver: 14, plate: 'DEMO 004', cls: 'BAJAJI', colour: 'Kijani', model: 'Bajaji ya mfano', status: 'APPROVED', docs: 'OK' },
  { n: 5, driver: 15, plate: 'DEMO 005', cls: 'BODA', colour: 'Nyeusi', model: 'Boda ya mfano', status: 'PENDING', docs: 'PENDING' },
  { n: 6, driver: 16, plate: 'DEMO 006', cls: 'BODA', colour: 'Bluu', model: 'Boda ya mfano', status: 'APPROVED', docs: 'EXPIRED' },
];
const uid = (kind: number, n: number) => `00000000-0000-4000-8${kind}00-${String(n).padStart(12, '0')}`;

/** Same ids, people and prices every time. Running it twice changes nothing. */
export async function seed(url?: string) {
  if (process.env.APP_MODE !== 'demo') throw new Error('Seeds hold invented people and only load with APP_MODE=demo');
  await withClient(async (db: Db) => {
    await db.query('BEGIN');
    for (const a of DEMO_ACCOUNTS) {
      await db.query('INSERT INTO users (id, phone_e164, name, verified_at) VALUES ($1, $2, $3, now()) ON CONFLICT DO NOTHING', [a.id, a.phone, a.name]);
      for (const r of a.roles) await db.query('INSERT INTO user_roles VALUES ($1, $2) ON CONFLICT DO NOTHING', [a.id, r]);
      if (a.totpSecret) await db.query('INSERT INTO admin_credentials (user_id, totp_secret_enc) VALUES ($1, $2) ON CONFLICT DO NOTHING', [a.id, encrypt(process.env.APP_SECRET!, a.totpSecret)]);
    }
    let home = '';
    for (const [file, active] of [['sumbawanga', true], ['mpanda', false]] as const) {
      const z = readZone(new URL(`../db/seeds/zones/${file}.json`, import.meta.url));
      const { id } = await importZone(db, z);
      if (active) { home = id; await db.query('UPDATE zones SET is_active = true WHERE id = $1', [id]); }
      for (const [cls, r] of Object.entries(z.fareRules)) {
        await db.query(`
          INSERT INTO fare_rules (zone_id, class, version, min_fare_tzs, base_tzs, per_km_tzs, per_min_tzs, commission_bps, levy_bps, valid_from, reason, status, proposed_by, decided_by, decided_at)
          VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, '2026-01-01T00:00:00+03:00', 'Kanuni ya kujaribu ya demo', 'APPROVED', $9, $10, now()) ON CONFLICT DO NOTHING`,
        [id, cls, r.minFareTzs, r.baseTzs, r.perKmTzs, r.perMinTzs, r.commissionBps, r.levyBps, DEMO_ID.owner, DEMO_ID.reviewer]);
      }
    }
    for (const c of CARS) {
      const driver = DEMO_ACCOUNTS.find((a) => a.id.endsWith(String(c.driver).padStart(12, '0')))!.id;
      const vehicle = uid(1, c.n);
      const approved = c.docs !== 'PENDING';
      await db.query(`INSERT INTO drivers (user_id, zone_id, status, licence_no, approved_at) VALUES ($1, $2, $3, $4, CASE WHEN $3 = 'APPROVED' THEN now() END) ON CONFLICT DO NOTHING`, [driver, home, approved ? 'APPROVED' : 'PENDING', `DEMO-L-${c.driver}`]);
      await db.query(`INSERT INTO vehicles (id, plate, class, seats, colour, model, helmets, status, check_status, checked_at) VALUES ($1, $2, $3, $4, $5, $6, 2, $7, $8, now()) ON CONFLICT DO NOTHING`,
        [vehicle, c.plate, c.cls, c.cls === 'BODA' ? 1 : 3, c.colour, c.model, c.status, approved ? 'VALID' : null]);
      await db.query('INSERT INTO driver_vehicles VALUES ($1, $2, true) ON CONFLICT DO NOTHING', [driver, vehicle]);
      let k = 0;
      for (const [subject, sid, types] of [['DRIVER', driver, DRIVER_DOCUMENTS], ['VEHICLE', vehicle, VEHICLE_DOCUMENTS]] as const) {
        for (const type of types) {
          const days = c.docs === 'EXPIRED' && type === 'INSURANCE' ? -2 : 200 + k;
          await db.query(`INSERT INTO documents (id, subject_type, subject_id, type, private_object_key, expires_at, status, submitted_by) VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6), $7, $8) ON CONFLICT DO NOTHING`,
            [uid(2, c.n * 10 + k++), subject, sid, type, `synthetic/${type}/${c.plate.replace(' ', '-')}`, days, approved ? 'APPROVED' : 'PENDING', driver]);
        }
      }
    }
    await db.query('COMMIT');
    if (!process.env.VITEST) console.log(`seeded ${DEMO_ACCOUNTS.length} accounts, ${CARS.length} vehicles and 2 zones`);
  }, url);
}

if (process.argv[1]?.endsWith('seed.ts')) await seed();
