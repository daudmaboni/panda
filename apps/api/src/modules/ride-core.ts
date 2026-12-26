import {
  canTransition, haversineMetres, splitFare, type RideActor, type RideState,
} from '@ride/domain';
import type { Ride } from '@ride/contracts';
import type { AppContext } from '../core/app-context';
import { derivePin } from '../core/crypto';
import { all, one, type Db, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import { ADMIN_ROOM, driverRoom, emit, riderRoom } from '../core/records';
import { POINT } from './places';

export const isoOrNull = (d: Date | null) => (d ? d.toISOString() : null);

/** Every change to a ride starts by locking its row, so changes to one ride happen strictly one at a time. */
export const lockRide = async (db: Db, id: string) => must(await one(db, 'SELECT * FROM rides WHERE id = $1 FOR UPDATE', [id]));

export const rideRooms = (r: Row) => [riderRoom(r.rider_id), ...(r.driver_id ? [driverRoom(r.driver_id)] : []), ADMIN_ROOM];

export interface Actor { role: RideActor; id: string | null }

export async function addEvent(db: Db, ride: Row, type: string, actor: Actor, data: Record<string, unknown> = {}, states?: { from: RideState | null; to: RideState }) {
  const e = (await one(db, `
    INSERT INTO ride_events (ride_id, seq, type, from_state, to_state, actor_id, actor_role, data)
    SELECT $1, coalesce(max(seq), 0) + 1, $2, $3, $4, $5, $6, $7 FROM ride_events WHERE ride_id = $1 RETURNING seq`,
  [ride.id, type, states?.from ?? null, states?.to ?? null, actor.id, actor.role, JSON.stringify(data)]))!;
  await emit(db, 'ride.updated', rideRooms(ride), { rideId: ride.id, seq: e.seq });
  return e.seq as number;
}

/** The only place where a ride changes state. `ride` must already be locked. */
export async function transition(db: Db, ride: Row, to: RideState, actor: Actor, set: Record<string, unknown> = {}, data: Record<string, unknown> = {}): Promise<Row> {
  if (!canTransition(ride.state, to, actor.role)) throw invalidTransition(ride);
  const cols = Object.keys(set);
  const updated = (await one(db, `
    UPDATE rides SET state = $2, version = version + 1${cols.map((k, i) => `, ${k} = $${i + 3}`).join('')} WHERE id = $1 RETURNING *`,
  [ride.id, to, ...cols.map((k) => set[k])]))!;
  // A driver who just withdrew still needs to hear about it, so both versions of the row are used.
  await addEvent(db, { ...updated, driver_id: updated.driver_id ?? ride.driver_id }, `ride.${to.toLowerCase()}`, actor, data, { from: ride.state, to });
  return updated;
}

export const invalidTransition = (ride: Row) => new AppError('INVALID_TRANSITION', { details: { rideId: ride.id, state: ride.state, version: ride.version } });

export function checkVersion(ride: Row, expected?: number) {
  if (expected !== undefined && expected !== ride.version) throw new AppError('VERSION_CONFLICT', { details: { rideId: ride.id, state: ride.state, version: ride.version } });
}

const LIVE = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];

export async function rideView(app: AppContext, db: Db, rideId: string, viewer: 'RIDER' | 'DRIVER', viewerId: string): Promise<Ride> {
  const r = must(await one(db, `
    SELECT r.*, q.seats, q.path, q.metres, q.seconds, q.amount_tzs, q.breakdown, q.class, q.from_label, q.to_label, q.rule_snapshot,
           ${POINT('q.from_point', 'from_at')}, ${POINT('q.to_point', 'to_at')},
           z.support_phone, z.gps_stale_s, rider.name AS rider_name, driver.name AS driver_name,
           v.plate, v.colour, v.model, pay.status AS pay_status, pay.amount_tzs AS pay_amount, pay.review_reason, pay.paid_at, rc.id AS receipt_id,
           (SELECT max(seq) FROM ride_events e WHERE e.ride_id = r.id) AS seq,
           (SELECT stars FROM ratings x WHERE x.ride_id = r.id AND x.author_id = $2) AS my_rating,
           (SELECT coalesce(sum(amount_tzs), 0)::int FROM adjustments a WHERE a.ride_id = r.id AND a.status = 'APPROVED') AS refunded,
           (SELECT round(avg(stars), 1) FROM ratings x WHERE x.subject_id = r.driver_id) AS driver_rating,
           (SELECT count(*)::int FROM ratings x WHERE x.subject_id = r.driver_id) AS driver_rating_count
      FROM rides r JOIN quotes q ON q.id = r.quote_id JOIN zones z ON z.id = r.zone_id JOIN users rider ON rider.id = r.rider_id
      LEFT JOIN users driver ON driver.id = r.driver_id LEFT JOIN vehicles v ON v.id = r.vehicle_id
      LEFT JOIN payments pay ON pay.ride_id = r.id LEFT JOIN receipts rc ON rc.ride_id = r.id
     WHERE r.id = $1`, [rideId, viewerId]));
  const isRider = viewer === 'RIDER';
  if ((isRider ? r.rider_id : r.driver_id) !== viewerId) throw new AppError('NOT_FOUND');
  const live = LIVE.includes(r.state);

  let position = null;
  let etaSeconds: number | null = null;
  if (isRider && live) {
    const p = await one(db, `SELECT ${POINT('point', 'at')}, recorded_at FROM driver_positions WHERE driver_id = $1`, [r.driver_id]);
    if (p) {
      const stale = Date.now() - p.recorded_at.getTime() > r.gps_stale_s * 1000;
      position = { ...p.at, recordedAt: p.recorded_at.toISOString(), stale };
      if (!stale && r.state !== 'ARRIVED') {
        etaSeconds = (await app.providers.routing.route({ zoneId: r.zone_id, from: p.at, to: r.state === 'ACCEPTED' ? r.from_at : r.to_at, vehicleClass: r.class }))?.seconds ?? null;
      }
    }
  }
  const messages = live || r.state === 'COMPLETED'
    ? await all(db, 'SELECT id, author_id, body, sent_at FROM ride_messages WHERE ride_id = $1 ORDER BY sent_at LIMIT 100', [rideId]) : [];
  const fare = r.final_fare_tzs ?? r.amount_tzs;
  const bps = r.rule_snapshot.commission_bps as number;
  const split = splitFare(fare, bps);
  const driverMoney = !isRider && r.fare_status !== 'REVIEW';
  return {
    id: r.id, code: r.code, state: r.state, version: r.version, seq: r.seq, vehicleClass: r.class, seats: r.seats,
    from: { ...r.from_at, label: r.from_label }, to: { ...r.to_at, label: r.to_label }, path: r.path,
    // Once the ride is over the driver has no more need for the rider's meeting details.
    pickupNote: isRider || live ? r.pickup_note : null,
    metres: r.metres, seconds: r.seconds, estimatedFareTzs: r.amount_tzs, breakdown: r.breakdown, finalFareTzs: r.final_fare_tzs, fareStatus: r.fare_status, fareBasis: r.fare_basis,
    measuredMetres: r.measured_metres, measuredSeconds: r.measured_seconds,
    payment: r.pay_status ? { method: r.payment_method, status: r.pay_status, amountTzs: r.pay_amount, underReview: r.review_reason !== null, paidAt: isoOrNull(r.paid_at) } : null,
    paymentMethod: r.payment_method, receiptId: isRider ? r.receipt_id : null, refundedTzs: r.refunded,
    requestedAt: r.requested_at.toISOString(), searchExpiresAt: r.search_expires_at.toISOString(), acceptedAt: isoOrNull(r.accepted_at), arrivedAt: isoOrNull(r.arrived_at),
    startedAt: isoOrNull(r.started_at), completedAt: isoOrNull(r.completed_at), closedAt: isoOrNull(r.closed_at), closedBy: r.closed_by, closeReason: r.close_reason,
    myRating: r.my_rating, messages: messages.map((m) => ({ id: m.id, mine: m.author_id === viewerId, body: m.body, sentAt: m.sent_at.toISOString() })),
    supportPhone: r.support_phone,
    pin: isRider && (r.state === 'ACCEPTED' || r.state === 'ARRIVED') ? derivePin(app.config.secret, r.id) : null,
    driver: isRider && r.driver_id ? {
      name: r.driver_name ?? 'Dereva', rating: r.driver_rating, ratingCount: r.driver_rating_count, plate: r.plate, colour: r.colour, model: r.model, position, etaSeconds,
    } : null,
    rider: isRider ? null : { name: (r.rider_name ?? 'Abiria').split(' ')[0]! },
    driverShareTzs: driverMoney ? split.driverTzs : null, commissionTzs: driverMoney ? split.commissionTzs : null, commissionBps: isRider ? null : bps,
    pinLocked: r.pin_locked_at !== null,
  };
}

/** The meeting point can be off the road, so the road end of the route counts as well. */
export const distanceToStop = (at: { lat: number; lng: number }, stop: { lat: number; lng: number }, roadEnd?: { lat: number; lng: number }) =>
  Math.min(haversineMetres(at, stop), roadEnd ? haversineMetres(at, roadEnd) : Infinity);
