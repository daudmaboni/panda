import { CLASS_CAPACITY, calculateFare, haversineMetres, type FareRates, type LatLng } from '@ride/domain';
import type { z } from 'zod';
import type { stopInput } from '@ride/contracts';
import { one, type Db, type Row } from '../core/db';
import { AppError, must } from '../core/errors';
import type { Handlers } from '../core/http';
import { findCandidates } from './eligibility';
import { MAKE_POINT, POINT } from './places';

const MIN_TRIP_METRES = 50;

export const ratesOf = (r: Row): FareRates => ({
  minFareTzs: r.min_fare_tzs, baseTzs: r.base_tzs, perKmTzs: r.per_km_tzs, perMinTzs: r.per_min_tzs, shortTripMetres: r.short_trip_m,
});

/** The approved rule with the latest start date that has already passed. */
export const activeFareRule = (db: Db, zoneId: string, vehicleClass: string) => one(db, `
  SELECT * FROM fare_rules WHERE zone_id = $1 AND class = $2 AND status = 'APPROVED' AND valid_from <= now()
   ORDER BY valid_from DESC, version DESC LIMIT 1`, [zoneId, vehicleClass]);

async function resolveStop(db: Db, input: z.output<typeof stopInput>) {
  if ('placeId' in input) {
    const p = must(await one(db, `SELECT name, zone_id, ${POINT('point', 'at')} FROM places WHERE id = $1`, [input.placeId]));
    return { at: p.at as LatLng, label: p.name as string, area: p.name as string };
  }
  const near = await one(db, `
    SELECT p.name, ST_Distance(p.point, ${MAKE_POINT('$1', '$2')}) AS m FROM places p JOIN zones z ON z.id = p.zone_id AND z.is_active
     ORDER BY p.point <-> ${MAKE_POINT('$1', '$2')} LIMIT 1`, [input.lng, input.lat]);
  const area = near ? near.name as string : 'Ramani';
  return { at: { lat: input.lat, lng: input.lng }, label: near && near.m < 80 ? area : `Pini karibu na ${area}`, area };
}

export const quoteHandlers = {
  async createQuote(c) {
    const { vehicleClass, seats } = c.body;
    if (seats > CLASS_CAPACITY[vehicleClass]) throw new AppError('SEATS_EXCEEDED');
    const from = await resolveStop(c.db, c.body.from);
    const to = await resolveStop(c.db, c.body.to);
    if (haversineMetres(from.at, to.at) < MIN_TRIP_METRES) throw new AppError('SAME_PLACE');
    const zone = await one(c.db, `
      SELECT * FROM zones WHERE is_active AND ST_Covers(boundary, ${MAKE_POINT('$1', '$2')}) AND ST_Covers(boundary, ${MAKE_POINT('$3', '$4')})
       ORDER BY ST_Area(boundary) LIMIT 1`, [from.at.lng, from.at.lat, to.at.lng, to.at.lat]);
    if (!zone) throw new AppError('OUTSIDE_ZONE');
    const rule = await activeFareRule(c.db, zone.id, vehicleClass);
    if (!rule) throw new AppError('NO_FARE_RULE');
    const route = await c.app.providers.routing.route({ zoneId: zone.id, from: from.at, to: to.at, vehicleClass });
    if (!route) throw new AppError('NO_ROAD');
    const fare = calculateFare(ratesOf(rule), route.metres, route.seconds);
    const nearest = (await findCandidates(c.db, { zone, vehicleClass, seats, point: from.at, radius: Math.max(...zone.search_radii_m), limit: 1 }))[0];
    const eta = nearest ? await c.app.providers.routing.route({ zoneId: zone.id, from: nearest.at, to: from.at, vehicleClass }) : null;

    const q = (await one(c.db, `
      INSERT INTO quotes (rider_id, zone_id, class, seats, from_point, from_label, from_area, to_point, to_label, to_area, path, metres, seconds,
                          amount_tzs, breakdown, fare_rule_id, rule_snapshot, expires_at)
      VALUES ($1, $2, $3, $4, ${MAKE_POINT('$5', '$6')}, $7, $8, ${MAKE_POINT('$9', '$10')}, $11, $12, $13, $14, $15, $16, $17, $18, $19, now() + make_interval(secs => $20))
      RETURNING id, expires_at`,
    [c.session.userId, zone.id, vehicleClass, seats, from.at.lng, from.at.lat, from.label, from.area, to.at.lng, to.at.lat, to.label, to.area,
      JSON.stringify(route.path), route.metres, route.seconds, fare.totalTzs, JSON.stringify(fare), rule.id, JSON.stringify(rule), c.app.config.quoteTtlS]))!;
    return {
      quoteId: q.id, vehicleClass, seats, from: { ...from.at, label: from.label }, to: { ...to.at, label: to.label }, path: route.path,
      metres: route.metres, seconds: route.seconds, totalTzs: fare.totalTzs, currency: 'TZS' as const, breakdown: fare,
      expiresAt: q.expires_at.toISOString(), ruleVersion: rule.version, pickupEtaSeconds: eta?.seconds ?? null,
    };
  },
} satisfies Partial<Handlers>;

