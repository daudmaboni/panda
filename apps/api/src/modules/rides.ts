import { randomInt, randomUUID } from 'node:crypto';
import { calculateFare, decideFinalFare, measureTrack } from '@ride/domain';
import { CANCEL_REASON_SW, DRIVER_CANCEL_REASONS, RIDER_CANCEL_REASONS } from '@ride/contracts';
import type { AppContext } from '../core/app-context';
import { derivePin, equal, pinHash, randomToken, sha256 } from '../core/crypto';
import { all, one, type Db, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { emit, notify, riderRoom } from '../core/records';
import { holdVehicle, openCase } from './cases';
import { closeOffers } from './dispatch';
import { openPayment } from './payments';
import { POINT } from './places';
import { ratesOf } from './quotes';
import {
  addEvent, checkVersion, distanceToStop, invalidTransition, isoOrNull, lockRide, rideRooms, rideView, transition, type Actor,
} from './ride-core';

const DESTINATION_RADIUS_M = 300;
const SHARE_HOURS = 2;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const newCode = (slug: string) => `${slug.slice(0, 3).toUpperCase()}-${Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')}`;

export const encodeCursor = (at: Date, id: string) => Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
export function decodeCursor(cursor: string | undefined): [string | null, string | null] {
  if (!cursor) return [null, null];
  const [at, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[\w-]{1,40}$/.test(id)) throw new AppError('VALIDATION');
  return [at, id];
}

export async function latestPosition(db: Db, driverId: string, staleS: number, maxAccuracyM: number) {
  const p = await one(db, `SELECT ${POINT('point', 'at')}, accuracy_m, recorded_at FROM driver_positions WHERE driver_id = $1`, [driverId]);
  return p && Date.now() - p.recorded_at.getTime() <= staleS * 1000 && p.accuracy_m <= maxAccuracyM ? p : null;
}

const quoteOf = async (db: Db, ride: Row) => must(await one(db, `
  SELECT *, ${POINT('from_point', 'from_at')}, ${POINT('to_point', 'to_at')} FROM quotes WHERE id = $1`, [ride.quote_id]));

/** Shared by the driver's own action and an operator's override. `ride` must already be locked. */
export async function completeRide(app: AppContext, db: Db, ride: Row, actor: Actor, endReason: 'DESTINATION' | 'RIDER_REQUEST' | 'SAFETY', note?: string) {
  const q = await quoteOf(db, ride);
  const endedAt = new Date();
  const track = (await all(db, `
    SELECT ${POINT('point', 'at')}, accuracy_m, recorded_at FROM position_history
     WHERE ride_id = $1 AND recorded_at >= $2 ORDER BY recorded_at`, [ride.id, ride.started_at]))
    .map((p) => ({ ...p.at, accuracyM: p.accuracy_m, recordedAt: p.recorded_at }));
  const m = measureTrack(track, q.path[0] ?? q.from_at, ride.started_at, endedAt, app.config.gps);
  const near = m.last !== null && distanceToStop(m.last, q.to_at, q.path.at(-1)) <= DESTINATION_RADIUS_M;
  const fare = decideFinalFare(q.amount_tzs, ratesOf(q.rule_snapshot), { metres: m.metres, seconds: m.seconds, reliable: m.reliable, endedNearDestination: near }, endReason);
  const done = await transition(db, ride, 'COMPLETED', actor, {
    completed_at: endedAt, closed_at: endedAt, closed_by: actor.role, end_reason: endReason, measured_metres: m.metres, measured_seconds: m.seconds,
    measurement: JSON.stringify({ reliable: m.reliable, usedPoints: m.usedPoints, droppedPoints: m.droppedPoints, endedNearDestination: near, measuredTzs: fare.measuredTzs }),
    final_fare_tzs: fare.amountTzs, fare_status: fare.status, fare_basis: fare.basis,
    ...(m.last ? { end_point: `SRID=4326;POINT(${m.last.lng} ${m.last.lat})` } : {}),
  }, { endReason, fareTzs: fare.amountTzs, fareStatus: fare.status, basis: fare.basis, ...(note ? { note } : {}) });
  await openPayment(db, done);
  await db.query('UPDATE drivers SET idle_since = now() WHERE user_id = $1', [ride.driver_id]);
  await db.query(`
    INSERT INTO receipts (ride_id, number) VALUES ($1, to_char(now() AT TIME ZONE 'Africa/Dar_es_Salaam', 'YYYYMMDD') || '-' || lpad(nextval('receipt_number_seq')::text, 6, '0'))`, [ride.id]);
  await emit(db, 'receipt.ready', [riderRoom(ride.rider_id)], { rideId: ride.id });
  if (fare.status === 'REVIEW') {
    await openCase(db, {
      rideId: ride.id, reporterId: actor.id, category: endReason === 'SAFETY' ? 'SAFETY' : 'FARE',
      description: endReason === 'SAFETY' ? 'Safari imemalizwa mapema kwa sababu ya usalama. Nauli inahitaji uamuzi.' : 'Vipimo vya GPS havitoshi kuhesabu nauli. Uamuzi wa mhasibu unahitajika.',
    });
  }
  await notify(db, ride.rider_id, 'Safari imekamilika', fare.status === 'FINAL' ? 'Risiti yako iko tayari.' : 'Nauli inahakikiwa. Usilipe hadi ithibitishwe.');
}

const viewer = (app: string) => (app === 'rider' ? 'RIDER' as const : 'DRIVER' as const);

export const rideHandlers = {
  async createRide(c) {
    const me = c.session.userId;
    const q = must(await one(c.db, 'SELECT *, expires_at <= now() AS expired FROM quotes WHERE id = $1 AND rider_id = $2 FOR UPDATE', [c.body.quoteId, me]));
    if (await one(c.db, 'SELECT 1 FROM rides WHERE quote_id = $1', [q.id])) throw new AppError('QUOTE_USED');
    if (q.expired) throw new AppError('QUOTE_EXPIRED');
    await c.db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [me]);
    const active = await one(c.db, `SELECT id FROM rides WHERE rider_id = $1 AND state IN ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS')`, [me]);
    if (active) throw new AppError('RIDE_ACTIVE', { details: { rideId: active.id } });
    const zone = must(await one(c.db, 'SELECT * FROM zones WHERE id = $1 AND is_active', [q.zone_id]), 'OUTSIDE_ZONE');
    const id = randomUUID();
    const { secret } = c.app.config;
    const ride = (await one(c.db, `
      INSERT INTO rides (id, code, quote_id, zone_id, rider_id, pin_hash, payment_method, pickup_note, search_expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(secs => $9)) RETURNING *`,
    [id, newCode(zone.slug), q.id, zone.id, me, pinHash(secret, id, derivePin(secret, id)), c.body.paymentMethod, c.body.pickupNote || null, zone.search_ttl_s]))!;
    await addEvent(c.db, ride, 'ride.requested', { role: 'RIDER', id: me }, { amountTzs: q.amount_tzs, vehicleClass: q.class, seats: q.seats }, { from: null, to: 'SEARCHING' });
    return rideView(c.app, c.db, id, 'RIDER', me);
  },

  async activeRide(c) {
    const r = await one(c.db, `SELECT id FROM rides WHERE rider_id = $1 AND state IN ('SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS')`, [c.session.userId]);
    return { ride: r ? await rideView(c.app, c.db, r.id, 'RIDER', c.session.userId) : null };
  },

  async listRides(c) {
    const [at, id] = decodeCursor(c.query.cursor);
    const rows = await all(c.db, `
      SELECT r.id, r.code, r.state, r.requested_at, r.final_fare_tzs, q.class, q.from_label, q.to_label, x.stars
        FROM rides r JOIN quotes q ON q.id = r.quote_id LEFT JOIN ratings x ON x.ride_id = r.id AND x.author_id = $1
       WHERE r.rider_id = $1 AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds', r.requested_at), r.id) < ($2, $3::uuid))
       ORDER BY date_trunc('milliseconds', r.requested_at) DESC, r.id DESC LIMIT $4`, [c.session.userId, at, id, c.query.limit + 1]);
    const page = rows.slice(0, c.query.limit);
    const last = rows.length > page.length ? page.at(-1) : undefined;
    return {
      items: page.map((r) => ({ id: r.id, code: r.code, state: r.state, vehicleClass: r.class, fromLabel: r.from_label, toLabel: r.to_label, fareTzs: r.final_fare_tzs, requestedAt: r.requested_at.toISOString(), myRating: r.stars })),
      nextCursor: last ? encodeCursor(last.requested_at, last.id) : null,
    };
  },

  async getRide(c) { return rideView(c.app, c.db, c.params.id, viewer(c.session.app), c.session.userId); },

  async cancelRide(c) {
    const me = c.session.userId;
    const role = viewer(c.session.app);
    const ride = await lockRide(c.db, c.params.id);
    if ((role === 'RIDER' ? ride.rider_id : ride.driver_id) !== me) throw new AppError('NOT_FOUND');
    checkVersion(ride, c.body.expectedVersion);
    const allowed: readonly string[] = role === 'RIDER' ? RIDER_CANCEL_REASONS : DRIVER_CANCEL_REASONS;
    if (!allowed.includes(c.body.reason)) throw new AppError('VALIDATION', { details: { fields: { reason: 'Sababu hii haifai.' } } });
    const actor: Actor = { role, id: me };
    await transition(c.db, ride, 'CANCELLED', actor, { closed_at: new Date(), closed_by: role, close_reason: c.body.reason }, { reason: c.body.reason });
    await closeOffers(c.db, ride.id);
    if (c.body.reason === 'PLATE_MISMATCH' && ride.vehicle_id) {
      await holdVehicle(c.db, ride);
      await openCase(c.db, { rideId: ride.id, reporterId: me, category: 'PLATE_MISMATCH', description: 'Abiria ameghairi kwa sababu namba ya chombo ni tofauti na iliyo kwenye app.' });
    }
    const other = role === 'RIDER' ? ride.driver_id : ride.rider_id;
    if (other) await notify(c.db, other, 'Safari imeghairiwa', CANCEL_REASON_SW[c.body.reason] ?? '');
    return rideView(c.app, c.db, ride.id, role, me);
  },

  async arrive(c) {
    const me = c.session.userId;
    const ride = await lockRide(c.db, c.params.id);
    if (ride.driver_id !== me) throw new AppError('NOT_FOUND');
    checkVersion(ride, c.body.expectedVersion);
    if (ride.state !== 'ACCEPTED') throw invalidTransition(ride);
    const zone = must(await one(c.db, 'SELECT gps_stale_s, arrive_radius_m FROM zones WHERE id = $1', [ride.zone_id]));
    const pos = await latestPosition(c.db, me, zone.gps_stale_s, c.app.config.gps.maxAccuracyM);
    if (!pos) throw new AppError('GPS_UNRELIABLE');
    const q = await quoteOf(c.db, ride);
    const metres = Math.round(distanceToStop(pos.at, q.from_at, q.path[0]));
    if (metres > zone.arrive_radius_m) throw new AppError('NOT_NEAR_PICKUP', { details: { metres, allowedMetres: zone.arrive_radius_m } });
    await transition(c.db, ride, 'ARRIVED', { role: 'DRIVER', id: me }, { arrived_at: new Date() }, { metres });
    await notify(c.db, ride.rider_id, 'Dereva amefika', 'Hakiki namba ya chombo, kisha mpe dereva PIN ya safari.');
    return rideView(c.app, c.db, ride.id, 'DRIVER', me);
  },

  async start(c) {
    const me = c.session.userId;
    const ride = await lockRide(c.db, c.params.id);
    if (ride.driver_id !== me) throw new AppError('NOT_FOUND');
    checkVersion(ride, c.body.expectedVersion);
    if (ride.state !== 'ARRIVED') throw invalidTransition(ride);
    if (ride.pin_locked_at) throw new AppError('PIN_LOCKED');
    const actor: Actor = { role: 'DRIVER', id: me };
    if (!equal(ride.pin_hash, pinHash(c.app.config.secret, ride.id, c.body.pin))) {
      const left = c.app.config.pinMaxAttempts - ride.pin_attempts - 1;
      await c.db.query('UPDATE rides SET pin_attempts = pin_attempts + 1, pin_locked_at = CASE WHEN $2 THEN now() END WHERE id = $1', [ride.id, left <= 0]);
      await addEvent(c.db, ride, left <= 0 ? 'pin.locked' : 'pin.wrong', actor, { attemptsLeft: Math.max(0, left) });
      if (left <= 0) await openCase(c.db, { rideId: ride.id, reporterId: me, category: 'OPERATIONS', description: 'PIN ya safari imekosewa mara nyingi na imefungwa.' });
      throw new AppError(left <= 0 ? 'PIN_LOCKED' : 'PIN_INVALID', { commit: true, details: { attemptsLeft: Math.max(0, left) } });
    }
    await transition(c.db, ride, 'IN_PROGRESS', actor, { started_at: new Date() });
    await notify(c.db, ride.rider_id, 'Safari imeanza', 'Unaweza kumtumia mtu unayemwamini kiungo cha safari.');
    return rideView(c.app, c.db, ride.id, 'DRIVER', me);
  },

  async complete(c) {
    const me = c.session.userId;
    const ride = await lockRide(c.db, c.params.id);
    if (ride.driver_id !== me) throw new AppError('NOT_FOUND');
    checkVersion(ride, c.body.expectedVersion);
    if (ride.state !== 'IN_PROGRESS') throw invalidTransition(ride);
    await completeRide(c.app, c.db, ride, { role: 'DRIVER', id: me }, c.body.endReason);
    return rideView(c.app, c.db, ride.id, 'DRIVER', me);
  },

  async rateRide(c) {
    const me = c.session.userId;
    const role = viewer(c.session.app);
    const ride = await lockRide(c.db, c.params.id);
    if ((role === 'RIDER' ? ride.rider_id : ride.driver_id) !== me) throw new AppError('NOT_FOUND');
    if (ride.state !== 'COMPLETED') throw invalidTransition(ride);
    const added = await c.db.query('INSERT INTO ratings (ride_id, author_id, subject_id, stars, comment) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
      [ride.id, me, role === 'RIDER' ? ride.driver_id : ride.rider_id, c.body.stars, c.body.comment || null]);
    if (!added.rowCount) throw new AppError('ALREADY_RATED');
    await addEvent(c.db, ride, 'ride.rated', { role, id: me }, { stars: c.body.stars });
    return rideView(c.app, c.db, ride.id, role, me);
  },

  async sendMessage(c) {
    const me = c.session.userId;
    const role = viewer(c.session.app);
    const ride = await lockRide(c.db, c.params.id);
    if ((role === 'RIDER' ? ride.rider_id : ride.driver_id) !== me) throw new AppError('NOT_FOUND');
    if (!['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(ride.state)) throw invalidTransition(ride);
    await c.db.query('INSERT INTO ride_messages (ride_id, author_id, body) VALUES ($1, $2, $3)', [ride.id, me, c.body.body]);
    await emit(c.db, 'ride.updated', rideRooms(ride), { rideId: ride.id });
    await notify(c.db, role === 'RIDER' ? ride.driver_id : ride.rider_id, role === 'RIDER' ? 'Ujumbe wa abiria' : 'Ujumbe wa dereva', c.body.body);
    return rideView(c.app, c.db, ride.id, role, me);
  },

  async shareRide(c) {
    const ride = await lockRide(c.db, c.params.id);
    if (ride.rider_id !== c.session.userId) throw new AppError('NOT_FOUND');
    if (!['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(ride.state)) throw invalidTransition(ride);
    const token = randomToken();
    const s = (await one(c.db, 'INSERT INTO trip_shares (ride_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3)) RETURNING expires_at', [ride.id, sha256(token), SHARE_HOURS]))!;
    await addEvent(c.db, ride, 'share.created', { role: 'RIDER', id: c.session.userId });
    return { token, expiresAt: s.expires_at.toISOString() };
  },

  async revokeShare(c) {
    const ride = await lockRide(c.db, c.params.id);
    if (ride.rider_id !== c.session.userId) throw new AppError('NOT_FOUND');
    await c.db.query('UPDATE trip_shares SET revoked_at = now() WHERE ride_id = $1 AND revoked_at IS NULL', [ride.id]);
    return { ok: true };
  },

  async sharedTrip(c) {
    const s = await one(c.db, `
      SELECT s.expires_at, r.state, r.driver_id, q.from_area, q.to_area, u.name, v.plate, v.colour, z.gps_stale_s
        FROM trip_shares s JOIN rides r ON r.id = s.ride_id JOIN quotes q ON q.id = r.quote_id JOIN zones z ON z.id = r.zone_id
        LEFT JOIN users u ON u.id = r.driver_id LEFT JOIN vehicles v ON v.id = r.vehicle_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND (r.closed_at IS NULL OR r.closed_at > now() - interval '30 minutes')`, [sha256(c.params.token)]);
    if (!s) throw new AppError('SHARE_EXPIRED');
    const live = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(s.state);
    const p = live ? await one(c.db, `SELECT ${POINT('point', 'at')}, recorded_at FROM driver_positions WHERE driver_id = $1`, [s.driver_id]) : null;
    return {
      state: s.state, fromLabel: s.from_area, toLabel: s.to_area, driverName: s.name?.split(' ')[0] ?? null, plate: s.plate, colour: s.colour, expiresAt: s.expires_at.toISOString(),
      position: p ? { ...p.at, recordedAt: p.recorded_at.toISOString(), stale: Date.now() - p.recorded_at.getTime() > s.gps_stale_s * 1000 } : null,
    };
  },

  async getReceipt(c) {
    const r = must(await one(c.db, `
      SELECT rc.id AS receipt_id, rc.number, rc.issued_at, r.*, q.metres, q.seconds, q.breakdown, q.amount_tzs, q.class, q.from_label, q.to_label, q.rule_snapshot,
             u.name AS driver_name, v.plate, p.status AS pay_status, p.amount_tzs AS pay_amount, p.review_reason, p.paid_at
        FROM receipts rc JOIN rides r ON r.id = rc.ride_id JOIN quotes q ON q.id = r.quote_id JOIN users u ON u.id = r.driver_id
        JOIN vehicles v ON v.id = r.vehicle_id JOIN payments p ON p.ride_id = r.id
       WHERE rc.id = $1 AND r.rider_id = $2`, [c.params.id, c.session.userId]));
    const adjustments = await all(c.db, `SELECT amount_tzs, reason, decided_at FROM adjustments WHERE ride_id = $1 AND status = 'APPROVED' ORDER BY decided_at`, [r.id]);
    const refunded = adjustments.reduce((s, x) => s + x.amount_tzs, 0);
    return {
      id: r.receipt_id, number: r.number, rideId: r.id, rideCode: r.code, issuedAt: r.issued_at.toISOString(), brandName: c.app.config.brand.name, sample: c.app.config.mode === 'demo',
      vehicleClass: r.class, plate: r.plate, driverName: r.driver_name ?? 'Dereva', fromLabel: r.from_label, toLabel: r.to_label,
      startedAt: r.started_at.toISOString(), completedAt: r.completed_at.toISOString(),
      metres: r.fare_basis === 'MEASURED' ? r.measured_metres : r.metres, seconds: r.fare_basis === 'MEASURED' ? r.measured_seconds : r.seconds,
      breakdown: r.fare_basis === 'MEASURED' ? calculateFare(ratesOf(r.rule_snapshot), r.measured_metres, r.measured_seconds) : r.breakdown, estimatedFareTzs: r.amount_tzs, finalFareTzs: r.final_fare_tzs, fareBasis: r.fare_basis,
      payment: { method: r.payment_method, status: r.pay_status, amountTzs: r.pay_amount, underReview: r.review_reason !== null, paidAt: isoOrNull(r.paid_at) },
      adjustments: adjustments.map((x) => ({ amountTzs: x.amount_tzs, reason: x.reason, at: x.decided_at.toISOString() })),
      netTzs: r.final_fare_tzs === null ? null : r.final_fare_tzs - refunded, ruleVersion: r.rule_snapshot.version,
    };
  },
} satisfies Partial<Handlers>;
