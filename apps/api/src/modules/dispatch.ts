import type { AppContext } from '../core/app-context';
import { all, one, transaction, type Db, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { driverRoom, emit, notify } from '../core/records';
import { driverBlockers, findCandidates } from './eligibility';
import { POINT } from './places';
import { addEvent, lockRide, rideView, transition } from './ride-core';

const SYSTEM = { role: 'SYSTEM', id: null } as const;

export async function closeOffers(db: Db, rideId: string) {
  const closed = await all(db, `UPDATE offers SET status = 'CLOSED', responded_at = now() WHERE ride_id = $1 AND status = 'PENDING' RETURNING driver_id`, [rideId]);
  for (const o of closed) await emit(db, 'offer.closed', [driverRoom(o.driver_id)], { rideId });
}

/** Moves one search forward: expires offers, widens the radius, makes new offers or gives up. */
async function advanceSearch(app: AppContext, rideId: string) {
  await transaction(app.pool, async (db) => {
    const ride = await one(db, `SELECT *, search_expires_at <= clock_timestamp() AS timed_out FROM rides WHERE id = $1 AND state = 'SEARCHING' FOR UPDATE SKIP LOCKED`, [rideId]);
    if (!ride) return;
    const expired = await all(db, `UPDATE offers SET status = 'EXPIRED', responded_at = now() WHERE ride_id = $1 AND status = 'PENDING' AND expires_at <= clock_timestamp() RETURNING driver_id`, [rideId]);
    for (const o of expired) await emit(db, 'offer.closed', [driverRoom(o.driver_id)], { rideId });
    if (ride.timed_out) {
      await closeOffers(db, rideId);
      await transition(db, ride, 'NO_DRIVER', SYSTEM, { closed_at: new Date(), closed_by: 'SYSTEM', close_reason: 'SEARCH_TIMEOUT' });
      await notify(db, ride.rider_id, 'Hatukupata dereva', 'Hujatozwa. Unaweza kujaribu tena.');
      return;
    }
    if (await one(db, `SELECT 1 FROM offers WHERE ride_id = $1 AND status = 'PENDING'`, [rideId])) return;

    const zone = must(await one(db, 'SELECT * FROM zones WHERE id = $1', [ride.zone_id]));
    const q = must(await one(db, `SELECT class, seats, ${POINT('from_point', 'from_at')} FROM quotes WHERE id = $1`, [ride.quote_id]));
    const last = zone.search_radii_m.length - 1;
    let round = Math.min(ride.dispatch_round, last);
    let found: Row[] = [];
    for (; ; round++) {
      found = await findCandidates(db, { zone, vehicleClass: q.class, seats: q.seats, point: q.from_at, radius: zone.search_radii_m[round], limit: 10, excludeRideId: rideId });
      if (found.length || round >= last) break;
    }
    if (!found.length) return;
    const ranked: { row: Row; metres: number; seconds: number }[] = [];
    for (const row of found) {
      const route = await app.providers.routing.route({ zoneId: zone.id, from: row.at, to: q.from_at, vehicleClass: q.class });
      if (route) ranked.push({ row, metres: route.metres, seconds: route.seconds });
    }
    ranked.sort((a, b) => a.seconds - b.seconds || a.row.idle_since - b.row.idle_since);
    const chosen = ranked.slice(0, zone.offer_batch);
    for (const { row, metres, seconds } of chosen) {
      await db.query(`
        INSERT INTO offers (ride_id, driver_id, vehicle_id, round, pickup_metres, pickup_seconds, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6, least(clock_timestamp() + make_interval(secs => $7), $8))`,
      [rideId, row.driver_id, row.vehicle_id, round + 1, metres, seconds, zone.offer_ttl_s, ride.search_expires_at]);
      await emit(db, 'offer.created', [driverRoom(row.driver_id)], { rideId });
      await notify(db, row.driver_id, 'Ombi jipya la safari', 'Fungua app uone nauli na umbali.');
    }
    if (chosen.length) {
      await db.query('UPDATE rides SET dispatch_round = $2 WHERE id = $1', [rideId, round + 1]);
      await addEvent(db, ride, 'offers.sent', SYSTEM, { round: round + 1, drivers: chosen.length, radiusM: zone.search_radii_m[round] });
    }
  });
}

export async function dispatchTick(app: AppContext) {
  for (const r of await all(app.pool, `SELECT id FROM rides WHERE state = 'SEARCHING' ORDER BY requested_at LIMIT 100`)) {
    await advanceSearch(app, r.id).catch((err) => app.log('error', 'dispatch failed', { rideId: r.id, error: String(err) }));
  }
}

export const dispatchHandlers = {
  async acceptOffer(c) {
    const me = c.session.userId;
    const target = must(await one(c.db, 'SELECT ride_id FROM offers WHERE id = $1 AND driver_id = $2', [c.params.id, me]));
    // Everyone locks the ride first, then their own driver row: the second driver waits here and then loses.
    const ride = await lockRide(c.db, target.ride_id);
    await c.db.query('SELECT 1 FROM drivers WHERE user_id = $1 FOR UPDATE', [me]);
    const offer = must(await one(c.db, 'SELECT *, expires_at <= clock_timestamp() AS expired FROM offers WHERE id = $1 FOR UPDATE', [c.params.id]));
    if (ride.driver_id && ride.driver_id !== me) throw new AppError('OFFER_TAKEN');
    if (ride.state !== 'SEARCHING' || offer.status !== 'PENDING' || offer.expired) throw new AppError('OFFER_EXPIRED');
    if (await one(c.db, `SELECT 1 FROM rides WHERE driver_id = $1 AND state IN ('ACCEPTED', 'ARRIVED', 'IN_PROGRESS')`, [me])) throw new AppError('DRIVER_BUSY');
    const shift = await one(c.db, 'SELECT vehicle_id FROM shifts WHERE driver_id = $1 AND offline_at IS NULL', [me]);
    const blockers = await driverBlockers(c.db, me, offer.vehicle_id);
    if (shift?.vehicle_id !== offer.vehicle_id) blockers.push('Uko nje ya hewa au umebadilisha chombo.');
    if (blockers.length) throw new AppError('DRIVER_NOT_ELIGIBLE', { details: { blockers } });

    await c.db.query(`UPDATE offers SET status = 'ACCEPTED', responded_at = now() WHERE id = $1`, [offer.id]);
    await transition(c.db, ride, 'ACCEPTED', { role: 'DRIVER', id: me }, { driver_id: me, vehicle_id: offer.vehicle_id, accepted_at: new Date() });
    await closeOffers(c.db, ride.id);
    await notify(c.db, ride.rider_id, 'Dereva anakuja', 'Hakiki namba ya chombo kabla ya kupanda.');
    return rideView(c.app, c.db, ride.id, 'DRIVER', me);
  },

  async declineOffer(c) {
    const me = c.session.userId;
    const target = must(await one(c.db, 'SELECT ride_id FROM offers WHERE id = $1 AND driver_id = $2', [c.params.id, me]));
    const ride = await lockRide(c.db, target.ride_id);
    const done = await one(c.db, `UPDATE offers SET status = 'DECLINED', responded_at = now(), decline_reason = $2 WHERE id = $1 AND status = 'PENDING' RETURNING id`, [c.params.id, c.body.reason ?? null]);
    if (done) await addEvent(c.db, ride, 'offer.declined', { role: 'DRIVER', id: me });
    return { ok: true };
  },
} satisfies Partial<Handlers>;
