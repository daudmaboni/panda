import { TRIAL_DRIVER_DOCUMENTS, TRIAL_VEHICLE_DOCUMENTS, maskPhone } from '@ride/domain';
import type { Ctx } from '../core/app-context';
import { randomDigits } from '../core/crypto';
import { all, isUniqueViolation, one } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { audit } from '../core/records';
import { personalCodeHash } from '../modules/auth';
import { goOffline } from '../modules/driver';

const CODE_DIGITS = 8;

const pilotOnly = (c: Ctx) => { if (c.app.config.mode !== 'pilot') throw new AppError('NOT_FOUND'); };

/** The code itself is never stored or logged, so it can only be read in this one answer. */
async function giveCode(c: Ctx, userId: string) {
  const code = randomDigits(CODE_DIGITS);
  await c.db.query(`
    INSERT INTO personal_codes (user_id, code_hash, created_by) VALUES ($1, $2, $3)
    ON CONFLICT (user_id) DO UPDATE SET code_hash = excluded.code_hash, created_by = excluded.created_by, created_at = now(), failed = 0, locked_until = NULL`,
  [userId, personalCodeHash(c.app.config.secret, userId, code), c.session.userId]);
  return code;
}

async function endSessions(c: Ctx, userId: string) {
  const open = await all(c.db, 'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id', [userId]);
  c.after(() => { for (const s of open) c.app.realtime.endSession(s.id); });
}

/** The owner's own access is set on the server, never from here. */
const participant = async (c: Ctx, id: string) => must(await one(c.db, `
  SELECT u.id, u.name, u.phone_e164, EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = 'DRIVER') AS drives
    FROM users u WHERE u.id = $1 AND NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = 'OWNER') FOR UPDATE`, [id]));

export const trialHandlers = {
  async adminPeople(c) {
    pilotOnly(c);
    const rows = await all(c.db, `
      SELECT u.id, u.name, u.phone_e164, u.status, coalesce(p.locked_until > now(), false) AS locked, d.user_id IS NOT NULL AS drives,
             (SELECT v.plate FROM driver_vehicles dv JOIN vehicles v ON v.id = dv.vehicle_id WHERE dv.driver_id = u.id LIMIT 1) AS plate,
             (SELECT max(created_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
             (SELECT count(*)::int FROM rides r WHERE (r.rider_id = u.id OR r.driver_id = u.id) AND r.state = 'COMPLETED') AS trips
        FROM personal_codes p JOIN users u ON u.id = p.user_id LEFT JOIN drivers d ON d.user_id = u.id
       WHERE NOT EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = 'OWNER')
       ORDER BY (u.status = 'ACTIVE') DESC, drives DESC, u.name`);
    return {
      items: rows.map((u) => ({
        id: u.id, name: u.name, phoneMasked: maskPhone(u.phone_e164), kind: u.drives ? 'DRIVER' as const : 'RIDER' as const, plate: u.plate,
        active: u.status === 'ACTIVE', locked: u.locked, lastSeenAt: u.last_seen?.toISOString() ?? null, trips: u.trips,
      })),
    };
  },

  async adminInvite(c) {
    pilotOnly(c);
    const { name, phone, driver } = c.body;
    if (driver) {
      const late = (['licenceExpires', 'insuranceExpires'] as const).filter((k) => endOfDay(driver[k]) <= new Date());
      if (late.length) throw new AppError('VALIDATION', { details: { fields: Object.fromEntries(late.map((k) => [`driver.${k}`, 'Imeisha muda. Hawezi kujaribu hadi aihuishe.'])) } });
    }
    try {
      const user = (await one(c.db, 'INSERT INTO users (name, phone_e164, verified_at) VALUES ($1, $2, now()) RETURNING id', [name, phone]))!;
      await c.db.query('INSERT INTO user_roles VALUES ($1, $2)', [user.id, driver ? 'DRIVER' : 'RIDER']);
      if (driver) {
        const zone = must(await one(c.db, 'SELECT id FROM zones WHERE is_active AND free_trial LIMIT 1'));
        await c.db.query(`INSERT INTO drivers (user_id, zone_id, status, licence_no, approved_at) VALUES ($1, $2, 'APPROVED', $3, now())`, [user.id, zone.id, driver.licenceNo]);
        const v = (await one(c.db, `INSERT INTO vehicles (plate, class, seats, colour, model, helmets, status) VALUES ($1, $2, $3, $4, $5, $6, 'APPROVED') RETURNING id`,
          [driver.plate, driver.vehicleClass, driver.vehicleClass === 'BODA' ? 1 : 3, driver.colour, driver.vehicleClass === 'BODA' ? 'Pikipiki' : 'Bajaji', driver.vehicleClass === 'BODA' ? 2 : 0]))!;
        await c.db.query('INSERT INTO driver_vehicles VALUES ($1, $2, true)', [user.id, v.id]);
        const expiry: Record<string, Date> = { DRIVING_LICENCE: endOfDay(driver.licenceExpires), INSURANCE: endOfDay(driver.insuranceExpires) };
        for (const [subject, id, types] of [['DRIVER', user.id, TRIAL_DRIVER_DOCUMENTS], ['VEHICLE', v.id, TRIAL_VEHICLE_DOCUMENTS]] as const) {
          for (const type of types) {
            // A registration card has no end date, so it is looked at again after a year.
            await c.db.query(`INSERT INTO documents (subject_type, subject_id, type, private_object_key, expires_at, status, submitted_by) VALUES ($1, $2, $3, $4, coalesce($5, now() + interval '1 year'), 'APPROVED', $6)`,
              [subject, id, type, `sighted/${type}`, expiry[type] ?? null, c.session.userId]);
          }
        }
      }
      await audit(c, { action: 'trial.invited', subjectType: 'user', subjectId: user.id, after: { kind: driver ? 'DRIVER' : 'RIDER', ...(driver ? { plate: driver.plate, papersSeenInPerson: true } : {}) } });
      return { id: user.id, name, kind: driver ? 'DRIVER' as const : 'RIDER' as const, code: await giveCode(c, user.id) };
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError('DUPLICATE', { message: 'Namba hii ya simu au ya chombo tayari ipo kwenye jaribio.' });
      throw err;
    }
  },

  async adminNewCode(c) {
    pilotOnly(c);
    const u = await participant(c, c.params.id);
    await endSessions(c, u.id);
    await c.db.query(`UPDATE users SET status = 'ACTIVE' WHERE id = $1`, [u.id]);
    await audit(c, { action: 'trial.new_code', subjectType: 'user', subjectId: u.id });
    return { id: u.id, name: u.name ?? '', kind: u.drives ? 'DRIVER' as const : 'RIDER' as const, code: await giveCode(c, u.id) };
  },

  async adminRemovePerson(c) {
    pilotOnly(c);
    const u = await participant(c, c.params.id);
    if (await one(c.db, `SELECT 1 AS live FROM rides WHERE (rider_id = $1 OR driver_id = $1) AND state IN ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS')`, [u.id])) {
      throw new AppError('RIDE_ACTIVE', { message: 'Ana safari inayoendelea. Subiri iishe kwanza.' });
    }
    if (u.drives) await goOffline(c.db, u.id);
    await c.db.query(`UPDATE users SET status = 'SUSPENDED' WHERE id = $1`, [u.id]);
    await endSessions(c, u.id);
    await audit(c, { action: 'trial.removed', subjectType: 'user', subjectId: u.id });
    return { ok: true as const };
  },
} satisfies Partial<Handlers>;

const endOfDay = (day: string) => new Date(`${day}T23:59:59+03:00`);
