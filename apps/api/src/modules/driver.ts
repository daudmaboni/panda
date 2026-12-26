import { randomUUID } from 'node:crypto';
import { DRIVER_DOCUMENTS, VEHICLE_DOCUMENTS, splitFare } from '@ride/domain';
import type { DriverState } from '@ride/contracts';
import type { AppContext } from '../core/app-context';
import { all, isUniqueViolation, one, type Db, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { ADMIN_ROOM, audit, driverRoom, emit, riderRoom } from '../core/records';
import { dayRange } from './day';
import { driverBlockers } from './eligibility';
import { balances } from './payments';
import { MAKE_POINT, POINT } from './places';
import { isoOrNull, rideView } from './ride-core';

const FUTURE_TOLERANCE_MS = 60_000;

const DOCS = (subject: string) => `coalesce((
  SELECT json_agg(json_build_object('id', x.id, 'type', x.type, 'status', x.status, 'expiresAt', x.expires_at,
           'reason', (SELECT reason FROM reviews rv WHERE rv.subject_id = x.id ORDER BY reviewed_at DESC LIMIT 1)) ORDER BY x.type, x.created_at)
    FROM documents x WHERE x.subject_id = ${subject} AND x.status <> 'REPLACED'), '[]')`;

export const vehiclesOf = (db: Db, driverId: string) => all(db, `
  SELECT v.*, dv.owner_consent, ${DOCS('v.id')} AS documents FROM driver_vehicles dv JOIN vehicles v ON v.id = dv.vehicle_id WHERE dv.driver_id = $1 ORDER BY v.plate`, [driverId]);
export const driverDocuments = async (db: Db, driverId: string) => (await one(db, `SELECT ${DOCS('$1::uuid')} AS documents`, [driverId]))!.documents;
export const vehicleViewOf = (v: Row) => ({
  id: v.id, plate: v.plate, vehicleClass: v.class, seats: v.seats, colour: v.colour, model: v.model, status: v.status, statusReason: v.status_reason, documents: v.documents,
});

export async function goOffline(db: Db, driverId: string) {
  await db.query('UPDATE shifts SET offline_at = now() WHERE driver_id = $1 AND offline_at IS NULL', [driverId]);
  await db.query(`UPDATE offers SET status = 'CLOSED', responded_at = now() WHERE driver_id = $1 AND status = 'PENDING'`, [driverId]);
  await emit(db, 'driver.updated', [driverRoom(driverId), ADMIN_ROOM]);
}

export async function loadDriverState(app: AppContext, db: Db, driverId: string): Promise<DriverState> {
  const d = must(await one(db, `SELECT d.*, z.slug, z.name AS zone_name, z.gps_stale_s, z.support_phone FROM drivers d LEFT JOIN zones z ON z.id = d.zone_id WHERE d.user_id = $1`, [driverId]));
  const shift = await one(db, 'SELECT vehicle_id, online_at FROM shifts WHERE driver_id = $1 AND offline_at IS NULL', [driverId]);
  const vehicles = await vehiclesOf(db, driverId);
  const vehicleId = shift?.vehicle_id ?? vehicles.find((v) => v.status === 'APPROVED')?.id ?? vehicles[0]?.id ?? null;
  const pos = await one(db, `SELECT ${POINT('point', 'at')}, recorded_at, seq FROM driver_positions WHERE driver_id = $1`, [driverId]);
  const offers = await all(db, `
    SELECT o.*, q.class, q.seats, q.from_area, q.to_area, q.metres, q.seconds, q.amount_tzs, q.rule_snapshot, r.payment_method
      FROM offers o JOIN rides r ON r.id = o.ride_id JOIN quotes q ON q.id = r.quote_id
     WHERE o.driver_id = $1 AND o.status = 'PENDING' AND o.expires_at > clock_timestamp() AND r.state = 'SEARCHING' ORDER BY o.created_at`, [driverId]);
  // The last finished ride stays on screen until its cash has been confirmed.
  const ride = await one(db, `
    SELECT r.id FROM rides r LEFT JOIN payments p ON p.ride_id = r.id
     WHERE r.driver_id = $1 AND (r.state IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS')
        OR (r.state = 'COMPLETED' AND r.payment_method = 'CASH' AND r.fare_status = 'FINAL' AND p.status = 'PENDING'))
     ORDER BY (r.state <> 'COMPLETED') DESC, r.completed_at DESC LIMIT 1`, [driverId]);
  const { from, to } = dayRange(undefined);
  const today = (await one(db, `
    SELECT count(*)::int AS trips, coalesce(sum(r.final_fare_tzs), 0)::int AS gross,
           coalesce(sum(r.final_fare_tzs - round(r.final_fare_tzs * (q.rule_snapshot->>'commission_bps')::numeric / 10000)), 0)::int AS share
      FROM rides r JOIN quotes q ON q.id = r.quote_id WHERE r.driver_id = $1 AND r.state = 'COMPLETED' AND r.completed_at >= $2 AND r.completed_at < $3`, [driverId, from, to]))!;
  return {
    status: d.status, statusReason: d.status_reason, applied: vehicles.length > 0, zone: d.slug ? { slug: d.slug, name: d.zone_name } : null,
    documents: await driverDocuments(db, driverId), vehicles: vehicles.map(vehicleViewOf),
    online: !!shift, onlineVehicleId: shift?.vehicle_id ?? null, onlineSince: isoOrNull(shift?.online_at ?? null),
    blockers: vehicles.length ? await driverBlockers(db, driverId, vehicleId) : ['Kamilisha maombi ya udereva.'],
    gps: pos ? { ...pos.at, recordedAt: pos.recorded_at.toISOString(), stale: Date.now() - pos.recorded_at.getTime() > (d.gps_stale_s ?? 45) * 1000 } : null,
    lastPositionSeq: pos?.seq ?? 0,
    offers: offers.map((o) => {
      const s = splitFare(o.amount_tzs, o.rule_snapshot.commission_bps);
      return {
        id: o.id, rideId: o.ride_id, vehicleClass: o.class, seats: o.seats, fromArea: o.from_area, toArea: o.to_area, pickupMetres: o.pickup_metres, pickupSeconds: o.pickup_seconds,
        metres: o.metres, seconds: o.seconds, fareTzs: o.amount_tzs, commissionTzs: s.commissionTzs, driverShareTzs: s.driverTzs, paymentMethod: o.payment_method, expiresAt: o.expires_at.toISOString(),
      };
    }),
    ride: ride ? await rideView(app, db, ride.id, 'DRIVER', driverId) : null,
    today: { trips: today.trips, grossTzs: today.gross, driverShareTzs: today.share, commissionDebtTzs: (await balances(db, driverId)).debt },
    supportPhone: d.support_phone, serverTime: new Date().toISOString(),
  };
}

export const driverHandlers = {
  async driverState(c) { return loadDriverState(c.app, c.db, c.session.userId); },

  async driverApply(c) {
    const me = c.session.userId;
    const b = c.body;
    const d = must(await one(c.db, 'SELECT * FROM drivers WHERE user_id = $1 FOR UPDATE', [me]));
    if (d.status !== 'PENDING' && d.status !== 'REJECTED') throw new AppError('FORBIDDEN');
    const zone = must(await one(c.db, 'SELECT id FROM zones WHERE slug = $1 AND is_active', [b.zone]), 'OUTSIDE_ZONE');
    await c.db.query('UPDATE users SET name = $2 WHERE id = $1', [me, b.name]);
    await c.db.query(`UPDATE drivers SET zone_id = $2, licence_no = $3, status = 'PENDING', status_reason = NULL WHERE user_id = $1`, [me, zone.id, b.licenceNo]);
    // A correction replaces the vehicle that has not been approved yet.
    const old = await one(c.db, `SELECT v.id FROM driver_vehicles dv JOIN vehicles v ON v.id = dv.vehicle_id WHERE dv.driver_id = $1 AND v.status IN ('PENDING', 'REJECTED') LIMIT 1`, [me]);
    const v = b.vehicle;
    const values = [v.plate, v.vehicleClass, v.seats, v.colour, v.model, v.helmets];
    try {
      if (old) {
        await c.db.query(`UPDATE vehicles SET plate = $2, class = $3, seats = $4, colour = $5, model = $6, helmets = $7, status = 'PENDING', status_reason = NULL, check_status = NULL WHERE id = $1`, [old.id, ...values]);
        await c.db.query('UPDATE driver_vehicles SET owner_consent = $3 WHERE driver_id = $1 AND vehicle_id = $2', [me, old.id, v.ownerConsent]);
      } else {
        const created = (await one(c.db, 'INSERT INTO vehicles (plate, class, seats, colour, model, helmets) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', values))!;
        await c.db.query('INSERT INTO driver_vehicles VALUES ($1, $2, $3)', [me, created.id, v.ownerConsent]);
      }
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError('DUPLICATE', { message: 'Namba hii ya chombo tayari imesajiliwa. Wasiliana na msaada.' });
      throw err;
    }
    await audit(c, { action: 'driver.applied', subjectType: 'driver', subjectId: me, after: { zone: b.zone, plate: v.plate } });
    await emit(c.db, 'driver.updated', [driverRoom(me), ADMIN_ROOM]);
    return loadDriverState(c.app, c.db, me);
  },

  async submitDocument(c) {
    // Only placeholders exist until a private document store and data-protection registration are in place.
    if (c.app.config.mode !== 'demo') throw new AppError('FORBIDDEN');
    const me = c.session.userId;
    const forVehicle = (VEHICLE_DOCUMENTS as readonly string[]).includes(c.body.type);
    if (!forVehicle && !(DRIVER_DOCUMENTS as readonly string[]).includes(c.body.type)) throw new AppError('VALIDATION');
    if (forVehicle) must(await one(c.db, 'SELECT 1 AS ok FROM driver_vehicles WHERE driver_id = $1 AND vehicle_id = $2', [me, c.body.vehicleId ?? null]));
    const expires = new Date(`${c.body.expiresAt}T23:59:59+03:00`);
    if (expires <= new Date()) throw new AppError('VALIDATION', { details: { fields: { expiresAt: 'Hati tayari imeisha muda.' } } });
    const subject = forVehicle ? c.body.vehicleId! : me;
    await c.db.query(`UPDATE documents SET status = 'REPLACED' WHERE subject_id = $1 AND type = $2 AND status IN ('PENDING', 'REJECTED')`, [subject, c.body.type]);
    await c.db.query(`INSERT INTO documents (subject_type, subject_id, type, private_object_key, expires_at, submitted_by) VALUES ($1, $2, $3, $4, $5, $6)`,
      [forVehicle ? 'VEHICLE' : 'DRIVER', subject, c.body.type, `synthetic/${c.body.type}/${randomUUID()}`, expires, me]);
    await emit(c.db, 'driver.updated', [driverRoom(me), ADMIN_ROOM]);
    return loadDriverState(c.app, c.db, me);
  },

  async setAvailability(c) {
    const me = c.session.userId;
    await c.db.query('SELECT 1 FROM drivers WHERE user_id = $1 FOR UPDATE', [me]);
    if (!c.body.online) {
      await goOffline(c.db, me);
      return loadDriverState(c.app, c.db, me);
    }
    const { vehicleId } = c.body;
    const current = await one(c.db, 'SELECT vehicle_id FROM shifts WHERE driver_id = $1 AND offline_at IS NULL', [me]);
    if (current?.vehicle_id === vehicleId) return loadDriverState(c.app, c.db, me);
    if (current) throw new AppError('DRIVER_BUSY', { message: 'Toka hewani kwanza ndipo ubadili chombo.' });
    const blockers = await driverBlockers(c.db, me, vehicleId);
    if (blockers.length) throw new AppError('DRIVER_NOT_ELIGIBLE', { details: { blockers } });
    const d = must(await one(c.db, 'SELECT z.id AS zone_id, z.gps_stale_s FROM drivers d JOIN zones z ON z.id = d.zone_id WHERE d.user_id = $1', [me]));
    const pos = await one(c.db, 'SELECT recorded_at, accuracy_m FROM driver_positions WHERE driver_id = $1', [me]);
    if (!pos || Date.now() - pos.recorded_at.getTime() > d.gps_stale_s * 1000 || pos.accuracy_m > c.app.config.gps.maxAccuracyM) throw new AppError('GPS_UNRELIABLE');
    try {
      await c.db.query('INSERT INTO shifts (driver_id, vehicle_id, zone_id) VALUES ($1, $2, $3)', [me, vehicleId, d.zone_id]);
    } catch (err) {
      if (isUniqueViolation(err, 'one_open_shift_per_vehicle')) throw new AppError('VEHICLE_IN_USE');
      throw err;
    }
    await c.db.query('UPDATE drivers SET idle_since = now() WHERE user_id = $1', [me]);
    await emit(c.db, 'driver.updated', [driverRoom(me), ADMIN_ROOM]);
    return loadDriverState(c.app, c.db, me);
  },

  async sendPositions(c) {
    const me = c.session.userId;
    must(await one(c.db, 'SELECT 1 AS ok FROM drivers WHERE user_id = $1 FOR UPDATE', [me]));
    // Location history is kept only for a ride; a waiting driver has a single current position.
    const ride = await one(c.db, `SELECT id, rider_id FROM rides WHERE driver_id = $1 AND state IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS')`, [me]);
    const points = c.body.points
      .map((p) => ({ ...p, at: new Date(p.recordedAt) }))
      .filter((p) => p.at.getTime() <= Date.now() + FUTURE_TOLERANCE_MS)
      .sort((a, b) => a.seq - b.seq);
    let accepted = 0;
    let moved = false;
    for (const p of points) {
      const args = [me, p.lng, p.lat, Math.round(p.accuracyM), p.at, p.seq];
      if (ride) {
        const r = await c.db.query(`INSERT INTO position_history (driver_id, point, accuracy_m, recorded_at, seq, ride_id) VALUES ($1, ${MAKE_POINT('$2', '$3')}, $4, $5, $6, $7) ON CONFLICT DO NOTHING`, [...args, ride.id]);
        accepted += r.rowCount ?? 0;
      }
      const cur = await c.db.query(`
        INSERT INTO driver_positions (driver_id, point, accuracy_m, recorded_at, seq) VALUES ($1, ${MAKE_POINT('$2', '$3')}, $4, $5, $6)
        ON CONFLICT (driver_id) DO UPDATE SET point = excluded.point, accuracy_m = excluded.accuracy_m, recorded_at = excluded.recorded_at, seq = excluded.seq, received_at = now()
          WHERE driver_positions.seq < excluded.seq AND driver_positions.recorded_at <= excluded.recorded_at`, args);
      if (cur.rowCount) { moved = true; if (!ride) accepted++; }
    }
    if (moved && ride) {
      c.after(() => c.app.realtime.publish([riderRoom(ride.rider_id)], { eventId: randomUUID(), type: 'position.updated', rideId: ride.id, occurredAt: new Date().toISOString() }));
    }
    const last = await one(c.db, 'SELECT seq FROM driver_positions WHERE driver_id = $1', [me]);
    return { accepted, lastSeq: last?.seq ?? 0 };
  },

  async driverReport(c) {
    const me = c.session.userId;
    const { day, from, to } = dayRange(c.query.date);
    const trips = await all(c.db, `
      SELECT r.id, r.code, r.completed_at, r.final_fare_tzs, r.payment_method, p.status, (q.rule_snapshot->>'commission_bps')::int AS bps
        FROM rides r JOIN quotes q ON q.id = r.quote_id JOIN payments p ON p.ride_id = r.id
       WHERE r.driver_id = $1 AND r.state = 'COMPLETED' AND r.completed_at >= $2 AND r.completed_at < $3 ORDER BY r.completed_at DESC`, [me, from, to]);
    const debt = (await one(c.db, `
      SELECT coalesce(sum(debit - credit) FILTER (WHERE t.created_at < $2), 0)::bigint AS opening,
             coalesce(sum(debit) FILTER (WHERE t.created_at >= $2 AND kind = 'RIDE_SETTLEMENT'), 0)::bigint AS added,
             coalesce(sum(credit) FILTER (WHERE t.created_at >= $2 AND kind = 'REFUND'), 0)::bigint AS reversed,
             coalesce(sum(credit) FILTER (WHERE t.created_at >= $2 AND kind = 'COMMISSION_PAID'), 0)::bigint AS paid,
             coalesce(sum(debit - credit), 0)::bigint AS closing
        FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id
       WHERE e.driver_id = $1 AND e.account = 'DRIVER_COMMISSION_RECEIVABLE' AND t.created_at < $3`, [me, from, to]))!;
    const mobile = (await one(c.db, `
      SELECT coalesce(sum(credit - debit), 0)::bigint AS payable, coalesce(sum(debit) FILTER (WHERE kind = 'DRIVER_PAYOUT' AND t.created_at >= $2), 0)::bigint AS paid_out
        FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id WHERE e.driver_id = $1 AND e.account = 'DRIVER_PAYABLE' AND t.created_at < $3`, [me, from, to]))!;
    const sum = (rows: Row[]) => rows.reduce((s, r) => s + (r.final_fare_tzs ?? 0), 0);
    return {
      date: day,
      trips: trips.map((t) => {
        const s = t.final_fare_tzs === null ? null : splitFare(t.final_fare_tzs, t.bps);
        return { rideId: t.id, code: t.code, completedAt: t.completed_at.toISOString(), fareTzs: t.final_fare_tzs, commissionTzs: s?.commissionTzs ?? null, driverShareTzs: s?.driverTzs ?? null, method: t.payment_method, paymentStatus: t.status };
      }),
      grossTzs: sum(trips), cashReceivedTzs: sum(trips.filter((t) => t.payment_method === 'CASH' && t.status === 'PAID')),
      openingDebtTzs: debt.opening, newCommissionTzs: debt.added, commissionReversedTzs: debt.reversed, commissionPaidTzs: debt.paid, closingDebtTzs: debt.closing,
      mobilePendingTzs: sum(trips.filter((t) => t.payment_method === 'MOBILE' && t.status !== 'PAID')), payableTzs: mobile.payable, paidOutTzs: mobile.paid_out,
    };
  },
} satisfies Partial<Handlers>;
